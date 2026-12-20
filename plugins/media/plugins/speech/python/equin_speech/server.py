"""The speech host: one WebSocket per session over a Unix socket, speaking
`core/protocol.ts` (SPEECH_PROTOCOL 5).

    python -m equin_speech.server --socket <path> [--idle-exit-s 600]

Serves every engine in `engines.ENGINES`: a session's `open` names the engine
and the folder its model is installed in, and the engine is loaded by the
first session naming that folder — so an engine installed after the host
started is served without a restart. A session's `capability` picks its loop:
`transcribe` (audio in, text out) or `speak` (sentences in, audio out). A
transcribe session may also name a `turn` engine: it then answers `judge`
(is the turn in the audio so far finished?) from the audio it already holds.

Runs at the interactive scheduling tier (`priority.py`): someone is waiting
on every frame. MLX's buffer cache is capped (`memory.py`): uncapped, it kept
every freed buffer and grew the host to 10 GB.

Prints `equin-speech: listening` to stderr once the socket accepts
connections; every other line on stderr is a diagnostic. Exits 0 once no
session has been open for --idle-exit-s seconds, or on SIGTERM / SIGINT,
removing its socket.
"""

import argparse
import asyncio
import json
import os
import signal
import sys
import traceback
from concurrent.futures import ThreadPoolExecutor
from dataclasses import dataclass
from pathlib import Path
from types import ModuleType
from typing import Any

# Before any engine's heavy import: a model is read from its directory, never
# fetched.
os.environ["HF_HUB_OFFLINE"] = "1"
os.environ["HF_HUB_DISABLE_TELEMETRY"] = "1"

import numpy as np
from websockets.asyncio.server import ServerConnection, unix_serve
from websockets.exceptions import ConnectionClosed

from . import memory, priority
from .engines import ENGINES, Update
from .speech_gate import SpeechGate

PROTOCOL = 5
SAMPLE_RATE = 16_000
#: Audio gathered before a step runs: at most one partial per this much.
STEP_SAMPLES = SAMPLE_RATE * 3 // 10
#: The voice detector's chunk (`engines/silero_vad.py`).
VAD_CHUNK = 512
READY_LINE = "equin-speech: listening"


def log(message: str) -> None:
    print(f"equin-speech: {message}", file=sys.stderr, flush=True)


class SessionError(Exception):
    """A session the client got wrong: its message is sent back as is."""


class EngineSlot:
    """One engine, loaded at most once per process and shared by every
    session. Its own single thread runs the load and every inference, so
    inference never blocks the loop and is serialized per model (MLX state is
    also per thread, so one thread is the safe owner)."""

    def __init__(self, engine_id: str, module: ModuleType, model_dir: Path) -> None:
        self.engine_id = engine_id
        self._module = module
        self.model_dir = model_dir
        self._executor = ThreadPoolExecutor(
            max_workers=1,
            thread_name_prefix=f"engine-{engine_id}",
            initializer=priority.boost_thread,
        )
        self._load_lock = asyncio.Lock()
        self._model: Any = None

    @property
    def loaded(self) -> bool:
        return self._model is not None

    async def run(self, fn: Any, *args: Any) -> Any:
        return await asyncio.get_running_loop().run_in_executor(
            self._executor, fn, *args
        )

    async def model(self) -> Any:
        async with self._load_lock:
            if self._model is None:
                log(f"loading {self.engine_id} from {self.model_dir}")
                t0 = asyncio.get_running_loop().time()
                self._model = await self.run(self._module.load, self.model_dir)
                elapsed = asyncio.get_running_loop().time() - t0
                log(f"loaded {self.engine_id} in {elapsed:.1f}s")
            return self._model


#: Audio a transcribe session keeps for `judge`: the turn model's window.
JUDGE_WINDOW_SAMPLES = SAMPLE_RATE * 8

class AudioTail:
    """The last `size` samples a session received, in a ring, and how many it
    received in all."""

    def __init__(self, size: int) -> None:
        self._ring = np.zeros(size, dtype=np.float32)
        self.received = 0

    def add(self, pcm: np.ndarray) -> None:
        size = self._ring.size
        # Only the last `size` samples are kept: the ones before are counted.
        self.received += max(0, pcm.size - size)
        pcm = pcm[-size:]
        at = self.received % size
        first = min(pcm.size, size - at)
        self._ring[at : at + first] = pcm[:first]
        self._ring[: pcm.size - first] = pcm[first:]
        self.received += pcm.size

    def since(self, start: int) -> np.ndarray:
        """The samples from `start` (a count since the first) to the last
        received, at most `size` of them."""
        n = min(self.received - start, self.received, self._ring.size)
        end = self.received % self._ring.size
        if n <= end:
            return self._ring[end - n : end].copy()
        return np.concatenate((self._ring[self._ring.size - (n - end) :], self._ring[:end]))


# Sentinels the reader hands the processor.
SETTLE = object()
FINISH = object()
CLOSED = object()


@dataclass(frozen=True)
class Heard:
    """Audio as it landed, and the voice detector's verdicts it decided, in
    chunk order (a chunk's verdict can come with later audio: the detector
    waits for a run to be long enough to be speech)."""

    pcm: np.ndarray
    verdicts: list[bool]


@dataclass(frozen=True)
class Judge:
    """A `judge`: the turn from sample `start` of the session's audio to the
    last sample sent before it."""

    start: int


@dataclass(frozen=True)
class Say:
    """One sentence to speak, and the stop generation it was asked in."""

    id: str
    text: str
    generation: int


@dataclass(frozen=True)
class Stop:
    """A `stop`: every `say` before it is dropped; answered by `stopped`."""


class SpeakControl:
    """A speak session's stop generation, bumped by the reader the moment a
    `stop` lands — not when the processor reaches it in the queue — so the
    sentence being generated is cut at its next frame and the sentences
    queued behind it are skipped."""

    def __init__(self) -> None:
        self.generation = 0

    def stopped(self, say: Say) -> bool:
        return say.generation < self.generation


@dataclass(frozen=True)
class Opened:
    capability: str
    slot: "EngineSlot"
    #: speak: the engine's name for the session's voice.
    engine_voice: str | None
    #: transcribe: the turn engine that answers `judge`, if one was named.
    turn: "EngineSlot | None" = None
    #: transcribe: the voice detector every session runs (`vadModelDir`).
    vad: "EngineSlot | None" = None


class Host:
    def __init__(self, idle_exit_s: float) -> None:
        #: The loaded engine per id. A session naming another model folder
        #: for an id (its model was upgraded) replaces the slot; sessions
        #: still on the old one keep it alive until they end.
        self._engines: dict[str, EngineSlot] = {}
        self._idle_exit_s = idle_exit_s
        self._open = 0
        self._idle_timer: asyncio.TimerHandle | None = None
        self.stopped = asyncio.Event()

    def arm_idle(self) -> None:
        self._idle_timer = asyncio.get_running_loop().call_later(
            self._idle_exit_s, self._idle_exit
        )

    def _idle_exit(self) -> None:
        log(f"no session for {self._idle_exit_s:g}s: exiting")
        self.stopped.set()

    async def handle(self, ws: ServerConnection) -> None:
        self._open += 1
        if self._idle_timer is not None:
            self._idle_timer.cancel()
            self._idle_timer = None
        try:
            await self._session(ws)
        finally:
            self._open -= 1
            if self._open == 0:
                self.arm_idle()

    async def _session(self, ws: ServerConnection) -> None:
        try:
            opened = self._open_session(await ws.recv())
        except SessionError as err:
            log(f"session refused: {err}")
            await self._fail(ws, str(err))
            return
        except ConnectionClosed:
            return

        queue: asyncio.Queue[Any] = asyncio.Queue()
        if opened.capability == "speak":
            control = SpeakControl()
            reader = asyncio.create_task(self._read_speak(ws, queue, control))
            loop = self._speak(ws, opened, queue, control)
        else:
            reader = asyncio.create_task(self._read(ws, queue, opened))
            loop = self._process(ws, opened, queue)
        try:
            await loop
        except ConnectionClosed:
            log("session: the client went away")
        except SessionError as err:
            log(f"session: {err}")
            await self._fail(ws, str(err))
        except Exception as err:
            log("session failed:\n" + traceback.format_exc().rstrip())
            await self._fail(ws, f"{type(err).__name__}: {err}")
        finally:
            reader.cancel()

    def _open_session(self, first: str | bytes) -> Opened:
        if not isinstance(first, str):
            raise SessionError("the first message must be `open`, got audio")
        try:
            msg = json.loads(first)
        except json.JSONDecodeError as err:
            raise SessionError(f"the first message is not JSON: {err}") from err
        if not isinstance(msg, dict) or msg.get("t") != "open":
            raise SessionError(f"the first message must be `open`, got {first[:200]}")
        if msg.get("protocol") != PROTOCOL:
            raise SessionError(
                f"protocol {msg.get('protocol')!r} is not this host's ({PROTOCOL})"
            )
        capability = msg.get("capability")
        if capability not in ("transcribe", "speak"):
            raise SessionError(f"unknown capability {capability!r}")
        engine_id = msg.get("engine")
        module = ENGINES.get(engine_id) if isinstance(engine_id, str) else None
        if module is None:
            raise SessionError(
                f"no engine {engine_id!r} (known: {', '.join(ENGINES)})"
            )
        if module.CAPABILITY != capability:
            raise SessionError(
                f"engine {engine_id!r} does {module.CAPABILITY}, not {capability}"
            )
        engine_voice = msg.get("engineVoice") if capability == "speak" else None
        if capability == "speak" and (
            not isinstance(engine_voice, str) or not engine_voice
        ):
            raise SessionError("a speak `open` names no `engineVoice`")
        model_dir = msg.get("modelDir")
        if not isinstance(model_dir, str) or not model_dir:
            raise SessionError("`open` names no `modelDir`")
        slot = self._slot(engine_id, module, model_dir)
        turn = None
        turn_id = msg.get("turn") if capability == "transcribe" else None
        if turn_id is not None:
            turn_module = ENGINES.get(turn_id) if isinstance(turn_id, str) else None
            if turn_module is None or turn_module.CAPABILITY != "turn":
                raise SessionError(f"no turn engine {turn_id!r}")
            turn_dir = msg.get("turnModelDir")
            if not isinstance(turn_dir, str) or not turn_dir:
                raise SessionError("`open` names a `turn` engine but no `turnModelDir`")
            turn = self._slot(turn_id, turn_module, turn_dir)
        vad = None
        if capability == "transcribe":
            vad_dir = msg.get("vadModelDir")
            if not isinstance(vad_dir, str) or not vad_dir:
                raise SessionError("a transcribe `open` names no `vadModelDir`")
            vad = self._slot("silero-vad", ENGINES["silero-vad"], vad_dir)
        return Opened(capability, slot, engine_voice, turn, vad)

    def _slot(self, engine_id: str, module: ModuleType, model_dir: str) -> EngineSlot:
        slot = self._engines.get(engine_id)
        if slot is None or slot.model_dir != Path(model_dir):
            slot = EngineSlot(engine_id, module, Path(model_dir))
            self._engines[engine_id] = slot
        return slot

    async def _read(
        self, ws: ServerConnection, queue: asyncio.Queue[Any], opened: Opened
    ) -> None:
        """Hands every client message to the processor as soon as it lands,
        so audio sent while the engine warms or a step runs is kept. Audio is
        judged by the voice detector first, here (≈ 1 ms per 32 ms, on its
        own thread): each chunk heard as speech is told to the page at once
        (`voice`), whatever the recogniser is busy with, and the processor
        gets the audio with its verdicts (`Heard`)."""
        vad_slot = opened.vad
        if vad_slot is None:
            queue.put_nowait(SessionError("a transcribe session without a voice detector"))
            return
        try:
            vad = await vad_slot.run((await vad_slot.model()).open_stream)
            async for message in ws:
                if isinstance(message, bytes):
                    if len(message) % 2:
                        queue.put_nowait(
                            SessionError(
                                "audio must be 16-bit PCM: a frame of "
                                f"{len(message)} bytes is not whole samples"
                            )
                        )
                        return
                    pcm = np.frombuffer(message, dtype="<i2").astype(np.float32) / 32768.0
                    verdicts = await vad_slot.run(vad.feed, pcm)
                    for v in verdicts:
                        if v.speech:
                            await self._send(ws, {"t": "voice", "at": v.index * VAD_CHUNK})
                    queue.put_nowait(Heard(pcm, [v.speech for v in verdicts]))
                    continue
                try:
                    msg = json.loads(message)
                except json.JSONDecodeError:
                    msg = None
                if isinstance(msg, dict) and msg.get("t") == "settle":
                    queue.put_nowait(SETTLE)
                    continue
                if isinstance(msg, dict) and msg.get("t") == "judge":
                    start = msg.get("from")
                    if not isinstance(start, int) or isinstance(start, bool) or start < 0:
                        queue.put_nowait(SessionError(f"a `judge` needs a sample `from`, got {start!r}"))
                        return
                    queue.put_nowait(Judge(start))
                    continue
                if isinstance(msg, dict) and msg.get("t") == "finish":
                    queue.put_nowait(FINISH)
                    return
                queue.put_nowait(SessionError(f"unexpected message {message[:200]}"))
                return
        except ConnectionClosed:
            pass
        except Exception as err:
            # The processor fails the session with it (a reader task's own
            # exception would go nowhere).
            queue.put_nowait(err)
            return
        queue.put_nowait(CLOSED)

    async def _process(
        self, ws: ServerConnection, opened: Opened, queue: asyncio.Queue[Any]
    ) -> None:
        slot, turn_slot, vad_slot = opened.slot, opened.turn, opened.vad
        if (
            not slot.loaded
            or (turn_slot is not None and not turn_slot.loaded)
            or (vad_slot is not None and not vad_slot.loaded)
        ):
            await self._send(ws, {"t": "warming"})
        model = await slot.model()
        turn_model = await turn_slot.model() if turn_slot is not None else None
        if vad_slot is not None:
            await vad_slot.model()
        await self._send(ws, {"t": "ready"})
        stream = await slot.run(model.open_stream)

        # What the recogniser hears: speech, and silence in place of the rest.
        gate = SpeechGate()
        pending: list[np.ndarray] = []
        pending_samples = 0
        partial = ""
        # The audio a `judge` looks at: its `from` counts from the session's
        # first sample.
        tail = AudioTail(JUDGE_WINDOW_SAMPLES)

        async def judge(item: Judge) -> None:
            if turn_slot is None or turn_model is None:
                raise SessionError("`judge` in a session that named no `turn` engine")
            if item.start > tail.received:
                raise SessionError(
                    f"`judge` from sample {item.start}, past the {tail.received} received"
                )
            audio = tail.since(item.start)
            complete = await turn_slot.run(turn_model.complete, audio)
            await self._send(ws, {"t": "judged", "complete": complete})

        def hold(pcm: np.ndarray) -> None:
            nonlocal pending_samples
            if pcm.size:
                pending.append(pcm)
                pending_samples += pcm.size

        async def feed() -> None:
            nonlocal pending_samples, partial
            if not pending_samples:
                return
            pcm = np.concatenate(pending)
            pending.clear()
            pending_samples = 0
            partial = await self._emit(ws, await slot.run(stream.feed, pcm), partial)

        while True:
            items = [await queue.get()]
            while not queue.empty():
                items.append(queue.get_nowait())
            # In order: audio sent after a `settle` is not part of it.
            for item in items:
                if item is SETTLE or item is FINISH:
                    hold(gate.flush())
                    await feed()
                    last = stream.finish if item is FINISH else stream.settle
                    partial = await self._emit(ws, await slot.run(last), partial)
                    if item is FINISH:
                        await self._send(ws, {"t": "done"})
                        return
                    await self._send(ws, {"t": "settled"})
                elif item is CLOSED:
                    log("session: closed before `finish`")
                    return
                elif isinstance(item, Judge):
                    await judge(item)
                elif isinstance(item, Exception):
                    raise item
                elif isinstance(item, Heard):
                    # The turn model judges the audio as it was.
                    tail.add(item.pcm)
                    hold(gate.push(item.pcm, item.verdicts))
                else:
                    raise TypeError(f"transcribe: unexpected item {item!r}")
            if pending_samples >= STEP_SAMPLES:
                await feed()

    async def _read_speak(
        self,
        ws: ServerConnection,
        queue: asyncio.Queue[Any],
        control: SpeakControl,
    ) -> None:
        """A speak session's messages, in order. A `stop` takes effect here,
        at once (`control`); the processor answers it when it reaches it."""
        try:
            async for message in ws:
                msg: Any = None
                if isinstance(message, str):
                    try:
                        msg = json.loads(message)
                    except json.JSONDecodeError:
                        pass
                t = msg.get("t") if isinstance(msg, dict) else None
                if t == "say":
                    say_id, text = msg.get("id"), msg.get("text")
                    if not isinstance(say_id, str) or not say_id:
                        queue.put_nowait(SessionError("a `say` names no `id`"))
                        return
                    if not isinstance(text, str) or not text.strip():
                        queue.put_nowait(SessionError(f"`say` {say_id!r} has no text"))
                        return
                    queue.put_nowait(Say(say_id, text, control.generation))
                elif t == "stop":
                    control.generation += 1
                    queue.put_nowait(Stop())
                elif t == "finish":
                    queue.put_nowait(FINISH)
                    return
                else:
                    queue.put_nowait(
                        SessionError(f"unexpected message {str(message)[:200]}")
                    )
                    return
        except ConnectionClosed:
            pass
        queue.put_nowait(CLOSED)

    async def _speak(
        self,
        ws: ServerConnection,
        opened: Opened,
        queue: asyncio.Queue[Any],
        control: SpeakControl,
    ) -> None:
        """Speaks each `say` in turn: `started`, its audio frame by frame
        (binary s16le at the model's rate), `spoken`. A `stop` cuts the
        sentence being generated at its next frame (no `spoken` for it) and
        drops the ones queued before it; `stopped` answers it."""
        slot = opened.slot
        if not slot.loaded:
            await self._send(ws, {"t": "warming"})
        model = await slot.model()
        try:
            voice = await slot.run(model.voice, opened.engine_voice)
        except ValueError as err:
            raise SessionError(str(err)) from err
        await self._send(ws, {"t": "ready", "sampleRate": model.sample_rate})
        while True:
            item = await queue.get()
            if isinstance(item, Say):
                if control.stopped(item):
                    continue
                await self._say(ws, slot, model, voice, item, control)
            elif isinstance(item, Stop):
                await self._send(ws, {"t": "stopped"})
            elif item is FINISH:
                await self._send(ws, {"t": "done"})
                return
            elif item is CLOSED:
                log("speak session: closed before `finish`")
                return
            elif isinstance(item, SessionError):
                raise item

    async def _say(
        self,
        ws: ServerConnection,
        slot: EngineSlot,
        model: Any,
        voice: Any,
        say: Say,
        control: SpeakControl,
    ) -> None:
        await self._send(ws, {"t": "started", "id": say.id})
        frames = await slot.run(model.speak, voice, say.text)
        try:
            while not control.stopped(say):
                frame = await slot.run(next, frames, None)
                if frame is None:
                    await self._send(ws, {"t": "spoken", "id": say.id})
                    return
                pcm = np.clip(frame, -1.0, 1.0) * 32767.0
                await ws.send(pcm.astype("<i2").tobytes())
        finally:
            # On the engine's thread, like every other call on the model.
            await slot.run(frames.close)

    async def _emit(self, ws: ServerConnection, update: Update, partial: str) -> str:
        if update.final:
            await self._send(ws, {"t": "final", "text": update.final})
        if update.partial != partial:
            await self._send(ws, {"t": "partial", "text": update.partial})
        return update.partial

    async def _send(self, ws: ServerConnection, msg: dict[str, Any]) -> None:
        await ws.send(json.dumps(msg))

    async def _fail(self, ws: ServerConnection, message: str) -> None:
        try:
            await self._send(ws, {"t": "error", "kind": "failed", "message": message})
            await ws.close()
        except ConnectionClosed:
            pass


async def main(argv: list[str] | None = None) -> None:
    parser = argparse.ArgumentParser(prog="equin_speech.server")
    parser.add_argument("--socket", required=True, type=Path)
    parser.add_argument("--idle-exit-s", type=float, default=600.0)
    args = parser.parse_args(argv)
    log(
        f"scheduling: process {priority.leave_darwin_background()}, "
        f"loop thread {priority.boost_thread()}"
    )
    log(memory.bound_buffer_cache())
    host = Host(args.idle_exit_s)
    loop = asyncio.get_running_loop()
    for sig in (signal.SIGTERM, signal.SIGINT):
        loop.add_signal_handler(sig, host.stopped.set)

    socket_path: Path = args.socket
    # A socket file left by a host that died is stale: nothing listens on it.
    socket_path.unlink(missing_ok=True)
    async with unix_serve(
        host.handle, str(socket_path), compression=None, max_size=1 << 20
    ):
        try:
            host.arm_idle()
            print(READY_LINE, file=sys.stderr, flush=True)
            await host.stopped.wait()
        finally:
            socket_path.unlink(missing_ok=True)


if __name__ == "__main__":
    asyncio.run(main())
