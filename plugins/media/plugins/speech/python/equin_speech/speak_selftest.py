"""End-to-end check of a running host's `speak` capability: says sentences,
times them, checks that `stop` cuts a sentence mid-generation, and can run a
transcribe session beside it.

    python -m equin_speech.speak_selftest --socket <path> --model-dir <phonon dir>
        [--engine-voice default-voice.safetensors] [--out <dir>]
        [--transcribe-model-dir <parakeet dir> --vad-model-dir <silero-vad dir> --wav <16 kHz mono .wav>]

Fails unless:
- every sentence is answered `started`, frames, `spoken`, in order, and each
  frame is whole s16 samples;
- a `stop` sent while a long sentence is being generated is answered by
  `stopped` before that sentence would have ended, the sentence queued behind
  it never starts, and a sentence said after the stop starts right after
  `stopped`;
- with --wav, the transcribe session beside it ends with a non-empty
  transcript.

Prints, per sentence, the time to first audio and the real-time factor, with
the machine's load average beside them. --out writes each sentence as a WAV.
"""

import argparse
import asyncio
import json
import os
import sys
import time
import wave
from dataclasses import dataclass, field
from pathlib import Path

from websockets.asyncio.client import ClientConnection, unix_connect

from .selftest import read_pcm, run as run_transcribe

SENTENCES = [
    "Sure, I'm looking at that now.",
    "The build failed on the type check, in the speech plugin.",
    "I found the cause... the relay closes the socket before the host is ready - so the page reconnects and loses the session.",
]
LONG = (
    "This sentence is long on purpose, so that it is still being generated "
    "when the stop arrives, and every word after that point must never be heard."
)
QUEUED = "This one was queued behind the long one and must never start."
AFTER = "And this one comes after the stop."


class Failed(SystemExit):
    def __init__(self, why: str) -> None:
        super().__init__(f"speak_selftest: FAILED — {why}")


@dataclass
class Utterance:
    id: str
    said_at: float
    started_at: float | None = None
    first_audio_at: float | None = None
    spoken_at: float | None = None
    pcm: bytearray = field(default_factory=bytearray)


class Session:
    def __init__(self, ws: ClientConnection, sample_rate: int) -> None:
        self.ws = ws
        self.sample_rate = sample_rate
        self.by_id: dict[str, Utterance] = {}
        self.current: Utterance | None = None
        self.n = 0

    async def say(self, text: str) -> Utterance:
        self.n += 1
        u = Utterance(f"u{self.n}", time.monotonic())
        self.by_id[u.id] = u
        await self.ws.send(json.dumps({"t": "say", "id": u.id, "text": text}))
        return u

    async def next_event(self) -> str:
        """Reads one message; returns its kind (`audio` for a frame)."""
        raw = await self.ws.recv()
        now = time.monotonic()
        if isinstance(raw, bytes):
            if self.current is None:
                raise Failed("audio outside a started sentence")
            if len(raw) % 2:
                raise Failed(f"a frame of {len(raw)} bytes is not whole samples")
            if self.current.first_audio_at is None:
                self.current.first_audio_at = now
            self.current.pcm.extend(raw)
            return "audio"
        msg = json.loads(raw)
        match msg["t"]:
            case "started":
                if self.current is not None:
                    raise Failed(f"`started` {msg['id']} before `spoken` {self.current.id}")
                self.current = self.by_id[msg["id"]]
                self.current.started_at = now
            case "spoken":
                if self.current is None or self.current.id != msg["id"]:
                    raise Failed(f"`spoken` {msg['id']} for a sentence not started")
                self.current.spoken_at = now
                self.current = None
            case "stopped":
                self.current = None
            case "error":
                raise Failed(f"host error: {msg}")
        return msg["t"]

    def seconds(self, u: Utterance) -> float:
        return len(u.pcm) / 2 / self.sample_rate

    def write(self, out: Path, u: Utterance) -> None:
        with wave.open(str(out / f"{u.id}.wav"), "wb") as w:
            w.setnchannels(1)
            w.setsampwidth(2)
            w.setframerate(self.sample_rate)
            w.writeframes(bytes(u.pcm))


def load1() -> float:
    return os.getloadavg()[0]


async def speak_run(
    socket: Path, model_dir: Path, engine_voice: str, out: Path | None
) -> None:
    async with unix_connect(str(socket), "ws://localhost/", compression=None) as ws:
        t0 = time.monotonic()
        await ws.send(
            json.dumps(
                {
                    "t": "open",
                    "protocol": 5,
                    "capability": "speak",
                    "voice": "selftest",
                    "engine": "phonon",
                    "engineVoice": engine_voice,
                    "modelDir": str(model_dir),
                }
            )
        )
        while True:
            msg = json.loads(await ws.recv())
            if msg["t"] == "error":
                raise Failed(f"host error: {msg}")
            if msg["t"] == "ready":
                break
        s = Session(ws, int(msg["sampleRate"]))
        print(f"ready in {time.monotonic() - t0:.2f}s at {s.sample_rate} Hz", flush=True)

        # 1. Sentences in a row, all said at once (as a chunker would).
        said = [await s.say(text) for text in SENTENCES]
        while said[-1].spoken_at is None:
            await s.next_event()
        for u, text in zip(said, SENTENCES):
            assert u.started_at and u.first_audio_at and u.spoken_at
            gen = u.spoken_at - u.started_at
            print(
                json.dumps(
                    {
                        "id": u.id,
                        "load1": round(load1(), 1),
                        "first_audio_ms": round((u.first_audio_at - u.started_at) * 1000),
                        "audio_s": round(s.seconds(u), 2),
                        "rtf": round(gen / s.seconds(u), 3),
                        "text": text[:40],
                    }
                ),
                flush=True,
            )
            if out:
                s.write(out, u)

        # 2. A stop while a long sentence is being generated.
        long = await s.say(LONG)
        queued = await s.say(QUEUED)
        while long.first_audio_at is None:
            await s.next_event()
        await asyncio.sleep(0.1)
        stop_at = time.monotonic()
        await ws.send(json.dumps({"t": "stop"}))
        after = await s.say(AFTER)
        while (kind := await s.next_event()) != "stopped":
            if kind == "spoken" and long.spoken_at is not None:
                raise Failed("the long sentence was spoken in full: the stop came too late to test")
        stopped_ms = (time.monotonic() - stop_at) * 1000
        heard = s.seconds(long)
        if long.spoken_at is not None:
            raise Failed("`spoken` for a sentence that was stopped")
        kind = await s.next_event()
        if kind != "started" or s.current is not after:
            raise Failed(f"after `stopped`, expected `started` {after.id}, got {kind}")
        while after.spoken_at is None:
            await s.next_event()
        if queued.started_at is not None:
            raise Failed("the sentence queued before the stop started")
        assert after.started_at and after.first_audio_at
        print(
            json.dumps(
                {
                    "stop": "ok",
                    "stopped_after_ms": round(stopped_ms),
                    "long_audio_before_stop_s": round(heard, 2),
                    "after_stop_first_audio_ms": round(
                        (after.first_audio_at - stop_at) * 1000
                    ),
                    "load1": round(load1(), 1),
                }
            ),
            flush=True,
        )
        if out:
            s.write(out, long)
            s.write(out, after)

        await ws.send(json.dumps({"t": "finish"}))
        while (await s.next_event()) != "done":
            pass


async def main_async(args: argparse.Namespace) -> None:
    speak = speak_run(args.socket, args.model_dir, args.engine_voice, args.out)
    if args.wav is None:
        await speak
        return
    pcm = read_pcm(args.wav)
    _, transcript = await asyncio.gather(
        speak,
        run_transcribe(
            args.socket, pcm, "parakeet", args.transcribe_model_dir, args.vad_model_dir, 1.0, []
        ),
    )
    print(f"transcript: {transcript!r}", flush=True)
    if not transcript.strip():
        raise Failed("the transcribe session beside it returned nothing")


def main() -> None:
    parser = argparse.ArgumentParser(prog="equin_speech.speak_selftest")
    parser.add_argument("--socket", required=True, type=Path)
    parser.add_argument("--model-dir", required=True, type=Path)
    parser.add_argument("--engine-voice", default="default-voice.safetensors")
    parser.add_argument("--out", type=Path)
    parser.add_argument("--transcribe-model-dir", type=Path)
    parser.add_argument("--vad-model-dir", type=Path)
    parser.add_argument("--wav", type=Path)
    args = parser.parse_args()
    if not (args.wav is None) == (args.transcribe_model_dir is None) == (args.vad_model_dir is None):
        parser.error("--wav, --transcribe-model-dir and --vad-model-dir go together")
    if args.out:
        args.out.mkdir(parents=True, exist_ok=True)
    asyncio.run(main_async(args))
    print("speak_selftest: ok", file=sys.stderr)


if __name__ == "__main__":
    main()
