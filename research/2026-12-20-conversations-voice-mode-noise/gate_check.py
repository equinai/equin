"""Pure check of speech_gate.SpeechGate: a speech run keeps PREFIX before and HANGOVER after, nothing else; the tail after speech is kept on flush.
Usage: python -I gate_check.py (speech-python env)"""
import sys; sys.path.insert(0, str(__import__("pathlib").Path(__file__).resolve().parents[2] / "plugins/media/plugins/speech/python"))
import numpy as np
from equin_speech.speech_gate import SpeechGate, CHUNK, PREFIX_CHUNKS as P, HANGOVER_CHUNKS as H
v = [False]*30 + [True]*5 + [False]*40
x = np.ones(len(v)*CHUNK + 100, dtype=np.float32)
g = SpeechGate(); out=[]
for k in range(len(v)):
    out.append(g.push(x[k*CHUNK:(k+1)*CHUNK], [v[k]]))
out.append(g.push(x[len(v)*CHUNK:], [])); out.append(g.flush())
y = np.concatenate(out); assert len(y) == len(x), (len(y), len(x))
kept = [bool(y[k*CHUNK]) for k in range(len(v))]
exp = [30-P <= k < 35+H for k in range(len(v))]
assert kept == exp, [k for k in range(len(v)) if kept[k]!=exp[k]]
assert not y[len(v)*CHUNK:].any()
# speech at the very end: tail kept on flush
g = SpeechGate(); a = g.push(np.ones(3*CHUNK+10, dtype=np.float32), [False, False, True]); b = g.flush()
z = np.concatenate((a,b)); assert len(z)==3*CHUNK+10 and z.all(), z
print("ok")
# late verdicts and a flush between: every sample released once, in place
g = SpeechGate(); x = np.arange(1, 12*CHUNK+1, dtype=np.float32); out = []
out.append(g.push(x[:3*CHUNK], [False, False]))          # chunk 2 not judged yet
out.append(g.flush())                                     # chunk 2 released as silence
out.append(g.push(x[3*CHUNK:12*CHUNK], [False]*10))       # chunks 2..11 judged late
out.append(g.flush())
y = np.concatenate(out); assert len(y) == len(x), (len(y), len(x)); assert not y.any()
g = SpeechGate(); out = []
out.append(g.push(x[:2*CHUNK+7], [False, False]))
out.append(g.flush())                                     # 7 samples of chunk 2 released
out.append(g.push(x[2*CHUNK+7:6*CHUNK], [True]*4))        # chunk 2 speech: only its rest left
out.append(g.flush())
y = np.concatenate(out); assert len(y) == len(x[:6*CHUNK])
assert (y[2*CHUNK+7:] == x[2*CHUNK+7:6*CHUNK]).all()
print("ok late")
