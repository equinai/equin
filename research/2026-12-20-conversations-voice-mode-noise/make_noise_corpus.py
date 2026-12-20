"""Noise corpus for voice mode: sounds that are not speech, alone and under
speech, as 16 kHz mono WAVs the e2e harness feeds as the microphone (never
played).

Sources (downloaded by hand into their own folders, passed as arguments):
- ESC-50 (github.com/karolpiczak/ESC-50, CC BY-NC 3.0): rain,
  keyboard_typing, door_wood_knock, door_wood_creaks, vacuum_cleaner — 5 s
  field recordings at 44.1 kHz.
- "The Budding of Consciousness" (opengameart.org, CC0), instrumental: the
  promo-film's music dependency.
- Speech: macOS `say -o` (written to a file, never played), the turn-end
  corpus's finished sentences.

Usage: python -I make_noise_corpus.py <esc50 audio dir> <esc50.csv> <music.wav> <out dir>
Writes noise-<kind>.wav (45 s of the sound alone), speech-<kind>.wav (the
sound throughout, a sentence every 9 s over it) and speech-clean.wav, plus
manifest.json (turn-end-wav.ts's clip format: wav index = position in
`wavs`).
"""
import csv, json, subprocess, sys, wave
from pathlib import Path
import numpy as np
from scipy.signal import resample_poly

ESC, META, MUSIC, OUT = (Path(a) for a in sys.argv[1:5])
OUT.mkdir(parents=True, exist_ok=True)
SR = 16000
rng = np.random.default_rng(7)

def db(x): return 10 ** (x / 20)

def read(path):
    with wave.open(str(path)) as w:
        sr, ch, n = w.getframerate(), w.getnchannels(), w.getnframes()
        x = np.frombuffer(w.readframes(n), dtype="<i2").astype(np.float32) / 32768
    if ch > 1: x = x.reshape(-1, ch).mean(1)
    if sr != SR:
        from math import gcd
        g = gcd(sr, SR); x = resample_poly(x, SR // g, sr // g).astype(np.float32)
    return x

def write(path, x):
    x = np.clip(x, -1, 1)
    with wave.open(str(path), "wb") as w:
        w.setnchannels(1); w.setsampwidth(2); w.setframerate(SR)
        w.writeframes((x * 32767).astype("<i2").tobytes())

def active_rms(x):
    """RMS of the 20 ms frames within 30 dB of the loudest: the sound, not its gaps."""
    n = 320; fr = x[: len(x)//n*n].reshape(-1, n); r = np.sqrt((fr**2).mean(1))
    return float(np.sqrt((r[r > r.max() * db(-30)] ** 2).mean()))

def level(x, dbfs): return x * (db(dbfs) / max(active_rms(x), 1e-9))

def esc(categories, seconds):
    rows = [r for r in csv.DictReader(open(META)) if r["category"] in categories]
    rows.sort(key=lambda r: r["filename"])
    parts, total = [], 0
    while total < seconds * SR:
        for r in rows:
            p = ESC / r["filename"]
            if not p.exists(): continue
            x = read(p); parts.append(x); total += len(x)
            if total >= seconds * SR: break
    return np.concatenate(parts)[: seconds * SR]

SECONDS = 45
# Levels: the sound's active RMS in dBFS. Speech below is at -26 dBFS, so a
# -36 dBFS bed is 10 dB under it (a loud room); keys and knocks are peaks.
beds = {
    "rain": level(esc({"rain"}, SECONDS), -36),
    "keyboard": level(esc({"keyboard_typing"}, SECONDS), -32),
    "fan": level(esc({"vacuum_cleaner"}, SECONDS), -38),
    "door": level(esc({"door_wood_knock", "door_wood_creaks"}, SECONDS), -30),
    "music": level(read(MUSIC)[SR * 20 : SR * (20 + SECONDS)], -34),
}

def say(voice, text, path):
    subprocess.run(["say", "-v", voice, "-o", str(path), "--file-format=WAVE",
                    "--data-format=LEI16@16000", text], check=True)
    return read(path)

SENTENCES = [("Samantha", "Can you check the build status?"),
             ("Daniel", "Run the tests on the voice mode plugin."),
             ("Karen", "Why did the migration fail last night?"),
             ("Thomas", "Tu peux vérifier le build ?"),
             ("Moira", "Open the latest report about the speech host.")]
speech = [(v, t, level(say(v, t, OUT / f"say-{i}.wav"), -26)) for i, (v, t) in enumerate(SENTENCES)]

wavs, manifest = [], []
for kind, bed in beds.items():
    write(OUT / f"noise-{kind}.wav", bed); wavs.append(f"noise-{kind}.wav")
# The same sounds 12 dB louder: a microphone's automatic gain raises a quiet
# room toward speech level between words (Chrome's autoGainControl is on).
for kind, bed in beds.items():
    write(OUT / f"loud-{kind}.wav", bed * db(12)); wavs.append(f"loud-{kind}.wav")
for kind, bed in [*beds.items(), ("clean", np.zeros(SECONDS * SR, dtype=np.float32))]:
    x = bed.copy() + rng.normal(0, db(-70), bed.size).astype(np.float32)
    idx = len(wavs)
    for i, (voice, text, s) in enumerate(speech):
        at = int((4 + 8 * i) * SR)
        x[at : at + len(s)] += s
        manifest.append({"wav": idx, "kind": "fin", "lang": "fr" if voice == "Thomas" else "en",
                         "voice": voice, "text": text, "pause_ms": 0, "noise": kind,
                         "start_s": at / SR, "end_s": (at + len(s)) / SR})
    write(OUT / f"speech-{kind}.wav", x); wavs.append(f"speech-{kind}.wav")
json.dump(manifest, open(OUT / "manifest.json", "w"), indent=1)
json.dump(wavs, open(OUT / "wavs.json", "w"), indent=1)
print("\n".join(f"{i} {w}" for i, w in enumerate(wavs)))
