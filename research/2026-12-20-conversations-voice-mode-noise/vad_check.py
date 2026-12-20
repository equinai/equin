import sys, time, json, wave
from pathlib import Path
import numpy as np, mlx.core as mx
sys.path.insert(0, str(__import__("pathlib").Path(__file__).resolve().parents[2] / "plugins/media/plugins/speech/python"))
from equin_speech.engines import silero_vad
from mlx_audio.vad.models.silero_vad import Model as SModel
from mlx_audio.vad.models.silero_vad.config import ModelConfig
vdir = Path(sys.argv[1])
def read(p):
    with wave.open(str(p)) as w:
        return np.frombuffer(w.readframes(w.getnframes()), dtype="<i2").astype(np.float32) / 32768
ref = SModel(ModelConfig(**json.load(open(vdir / "config.json")))); ref.load_weights(str(vdir / "model.safetensors"))
mine = silero_vad.load(vdir)
for f in sys.argv[2:]:
    x = read(f)[:16000*20]
    st = ref.initial_state(sample_rate=16000); r = []
    for i in range(0, len(x) - 511, 512):
        p, st = ref.feed(x[i:i+512], st); mx.eval(p); r.append(float(np.array(p).reshape(-1)[0]))
    s = mine.open_stream(); t0 = time.perf_counter(); m = []
    for i in range(0, len(x), 800): m += [v.prob for v in s.feed(x[i:i+800])]
    dt = (time.perf_counter()-t0)/len(m)*1000
    n = min(len(r), len(m)); d = np.abs(np.array(r[:n]) - np.array(m[:n]))
    print(Path(f).name, f"max diff {d.max():.5f}, verdicts differ {np.sum((np.array(r[:n])>.5)!=(np.array(m[:n])>.5))}/{n}, {dt:.3f} ms/chunk")
