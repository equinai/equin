"""Barge-in mixes for e2e/barge-in-wav.ts (stage 5), never played: the
scripted exhibit's reply as an echo (macOS `say`, the reply's words, at
-30 dBFS RMS, as stage 5 measured: no canceller), from 6.8 s; and over it
either a user cutting in at 9 s, or keys typed (ESC-50) — which must not cut;
and keys with no echo (the voice playing, nothing else heard).

Usage: python -I make_barge_corpus.py <esc50 audio dir> <esc50.csv> <out dir>"""
import csv, subprocess, sys, wave
from pathlib import Path
import numpy as np
from scipy.signal import resample_poly

ESC, META, OUT = (Path(a) for a in sys.argv[1:4]); OUT.mkdir(parents=True, exist_ok=True)
SR = 16000
def db(x): return 10 ** (x / 20)
def read(p):
    with wave.open(str(p)) as w:
        sr, n = w.getframerate(), w.getnframes()
        x = np.frombuffer(w.readframes(n), dtype="<i2").astype(np.float32) / 32768
    return resample_poly(x, 160, 441).astype(np.float32) if sr == 44100 else x
def say(voice, text, name):
    p = OUT / name
    subprocess.run(["say", "-v", voice, "-o", str(p), "--file-format=WAVE", "--data-format=LEI16@16000", text], check=True)
    return read(p)
def rms(x): return float(np.sqrt((x[np.abs(x) > 1e-3] ** 2).mean()))
def level(x, d): return x * db(d) / rms(x)
def write(name, x):
    with wave.open(str(OUT / name), "wb") as w:
        w.setnchannels(1); w.setsampwidth(2); w.setframerate(SR)
        w.writeframes((np.clip(x, -1, 1) * 32767).astype("<i2").tobytes())

echo = level(say("Samantha", "Sure, I looked at the build. It failed on the type check. The fix is one line. Should I push it?", "reply.wav"), -30)
user = level(say("Daniel", "Wait, actually, look at the report first.", "user.wav"), -26)
rows = [r for r in csv.DictReader(open(META)) if r["category"] == "keyboard_typing"]
keys = np.concatenate([read(ESC / r["filename"]) for r in sorted(rows, key=lambda r: r["filename"])[:3] if (ESC / r["filename"]).exists()])
keys = level(keys, -32)

def mix(parts, seconds):
    x = np.random.default_rng(3).normal(0, db(-70), int(seconds * SR)).astype(np.float32)
    for at, s in parts:
        a = int(at * SR); s = s[: len(x) - a]; x[a : a + len(s)] += s
    return x
# The echo comes back once the page's voice has started (the reply is
# streamed at 6 s; its first sentence is heard ≈ 0.8 s later): an echo
# ahead of the voice is not its echo, and is rightly heard as the user.
E = 6.8
write("barge-echo-only.wav", mix([(E, echo)], 20))
write("barge-cut-over-echo.wav", mix([(E, echo[: int((9.0 - E) * SR)]), (9.0, user)], 15))
write("barge-cut-no-echo.wav", mix([(9.0, user)], 15))
write("barge-keys-over-echo.wav", mix([(E, echo), (7.5, keys[: 8 * SR])], 20))
write("barge-keys-only.wav", mix([(7.5, keys[: 8 * SR])], 20))
print("ok")
