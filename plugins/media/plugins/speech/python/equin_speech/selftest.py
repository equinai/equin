"""End-to-end check of a running host: streams a WAV file through one session
and fails unless the finals make a non-empty transcript.

    python -m equin_speech.selftest --socket <path> --model-dir <dir> --vad-model-dir <dir>
        --wav <16 kHz mono s16 .wav> [--engine parakeet] [--speed 1.0]
        [--settle-at <seconds> ...]
        [--turn-model-dir <dir> --judge-at <seconds> ...]

--speed paces the audio: 1.0 is real time, 0 sends it all at once.
--settle-at sends `settle` once that much audio is sent (repeatable): each
must be answered by `settled`, in order, with nothing left as a partial, and
the session goes on after it. The file is then also run without settles
first: a settle must not change the transcript (put them in pauses: a settle
mid-word may split it differently).
--judge-at (with --turn-model-dir, the `smart-turn` engine's folder) sends
`judge` once that much audio is sent (repeatable), for the turn from the
file's start: each must be answered by `judged`, in order, with a chance in
[0, 1], printed.
"""

import argparse
import asyncio
import json
import sys
import time
import wave
from pathlib import Path

from websockets.asyncio.client import unix_connect

FRAME_MS = 100


def read_pcm(path: Path) -> bytes:
    with wave.open(str(path), "rb") as w:
        shape = (w.getframerate(), w.getnchannels(), w.getsampwidth())
        if shape != (16_000, 1, 2):
            raise SystemExit(f"selftest: {path} is {shape}, want (16000, 1, 2)")
        return w.readframes(w.getnframes())


async def run(
    socket: Path,
    pcm: bytes,
    engine: str,
    model_dir: Path,
    vad_model_dir: Path,
    speed: float,
    settle_at: list[float],
    turn_model_dir: Path | None = None,
    judge_at: list[float] | None = None,
) -> str:
    finals: list[str] = []
    partial = ""
    settles_sent = 0
    settled = 0
    judges_sent = 0
    judged = 0
    voiced = 0
    t0 = time.monotonic()

    def at() -> str:
        return f"{time.monotonic() - t0:6.2f}s"

    async with unix_connect(str(socket), "ws://localhost/", compression=None) as ws:
        await ws.send(
            json.dumps(
                {
                    "t": "open",
                    "protocol": 5,
                    "capability": "transcribe",
                    "engine": engine,
                    "modelDir": str(model_dir),
                    "vadModelDir": str(vad_model_dir),
                    **(
                        {"turn": "smart-turn", "turnModelDir": str(turn_model_dir)}
                        if turn_model_dir is not None
                        else {}
                    ),
                }
            )
        )
        frame = 16_000 * 2 * FRAME_MS // 1000
        sent_until: list[float] = [0.0]

        settle_left = sorted(settle_at)
        judge_left = sorted(judge_at or [])

        async def send() -> None:
            nonlocal settles_sent, judges_sent
            for i in range(0, len(pcm), frame):
                await ws.send(pcm[i : i + frame])
                sent_until[0] = (i + frame) / 32_000
                while settle_left and settle_left[0] <= sent_until[0]:
                    settle_left.pop(0)
                    settles_sent += 1
                    print(f"[{at()}] settle", flush=True)
                    await ws.send(json.dumps({"t": "settle"}))
                while judge_left and judge_left[0] <= sent_until[0]:
                    judge_left.pop(0)
                    judges_sent += 1
                    print(f"[{at()}] judge", flush=True)
                    await ws.send(json.dumps({"t": "judge", "from": 0}))
                if speed:
                    await asyncio.sleep(FRAME_MS / 1000 / speed)
            print(f"[{at()}] finish", flush=True)
            await ws.send(json.dumps({"t": "finish"}))

        sender = asyncio.create_task(send())
        async for raw in ws:
            msg = json.loads(raw)
            audio = f"audio sent {sent_until[0]:5.2f}s"
            match msg["t"]:
                case "final":
                    finals.append(msg["text"])
                    print(f"[{at()}] ({audio}) final   {msg['text']!r}", flush=True)
                case "partial":
                    partial = msg["text"]
                    print(f"[{at()}] ({audio}) partial {msg['text']!r}", flush=True)
                case "settled":
                    settled += 1
                    print(f"[{at()}] ({audio}) settled", flush=True)
                    if settled > settles_sent:
                        raise SystemExit("selftest: `settled` with no `settle` sent")
                    if partial:
                        raise SystemExit(
                            f"selftest: `settled` left a partial: {partial!r}"
                        )
                case "judged":
                    judged += 1
                    print(f"[{at()}] ({audio}) judged {msg['complete']:.3f}", flush=True)
                    if judged > judges_sent:
                        raise SystemExit("selftest: `judged` with no `judge` sent")
                    if not 0 <= msg["complete"] <= 1:
                        raise SystemExit(f"selftest: `judged` out of [0, 1]: {msg}")
                case "error":
                    raise SystemExit(f"selftest: host error: {msg}")
                case "voice":
                    voiced += 1
                case "done":
                    print(f"[{at()}] done ({voiced * 32} ms heard as speech)", flush=True)
                    break
                case _:
                    print(f"[{at()}] {msg['t']}", flush=True)
        await sender
    if settled != settles_sent:
        raise SystemExit(f"selftest: {settles_sent} settle(s) sent, {settled} settled")
    if judged != judges_sent:
        raise SystemExit(f"selftest: {judges_sent} judge(s) sent, {judged} judged")
    return "".join(finals)


def main() -> None:
    parser = argparse.ArgumentParser(prog="equin_speech.selftest")
    parser.add_argument("--socket", required=True, type=Path)
    parser.add_argument("--wav", required=True, type=Path)
    parser.add_argument("--engine", default="parakeet")
    parser.add_argument("--model-dir", required=True, type=Path)
    parser.add_argument("--vad-model-dir", required=True, type=Path)
    parser.add_argument("--settle-at", type=float, action="append", default=[])
    parser.add_argument("--speed", type=float, default=1.0)
    parser.add_argument("--turn-model-dir", type=Path)
    parser.add_argument("--judge-at", type=float, action="append", default=[])
    args = parser.parse_args()
    if args.judge_at and args.turn_model_dir is None:
        parser.error("--judge-at needs --turn-model-dir")
    pcm = read_pcm(args.wav)
    reference = None
    if args.settle_at:
        reference = asyncio.run(
            run(args.socket, pcm, args.engine, args.model_dir, args.vad_model_dir, args.speed, [])
        )
        print(f"reference:  {reference!r}", flush=True)
    transcript = asyncio.run(
        run(
            args.socket,
            pcm,
            args.engine,
            args.model_dir,
            args.vad_model_dir,
            args.speed,
            args.settle_at,
            args.turn_model_dir,
            args.judge_at,
        )
    )
    print(f"transcript: {transcript!r}", flush=True)
    if not transcript.strip():
        print("selftest: FAILED — the finals are empty", file=sys.stderr)
        sys.exit(1)
    if reference is not None and transcript != reference:
        print("selftest: FAILED — settling changed the transcript", file=sys.stderr)
        sys.exit(1)


if __name__ == "__main__":
    main()
