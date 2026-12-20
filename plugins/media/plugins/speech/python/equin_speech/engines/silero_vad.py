"""Silero VAD v5 (snakers4/silero-vad, MIT): is there a human voice in this
32 ms of audio? The gate every transcribe session runs before the recogniser
— a level gate hears rain, keys and a fan as voice, and Parakeet, fed them,
makes up words ("It was", "I could have been": conv-1797771861-qmgdbz).

The standard of voice agents (Pipecat runs Smart Turn after Silero, LiveKit's
VAD runs speech-to-text only while the user speaks, faster-whisper's
`vad_filter` drops non-speech before Whisper):
`research/2026-12-20-conversations-voice-mode-noise.md`.

The network (an STFT as a convolution, four convolutions, one LSTM cell, a
1×1 convolution: 309 k parameters) is run here in numpy, from the MLX
conversion's weights (`mlx-community/silero-vad`, read with safetensors):
mlx-audio's own module costs 1.7–5 ms per 32 ms chunk on MLX (a GPU sync per
step), this 0.8–1 ms on one CPU core, and the GPU stays Parakeet's. Checked
against mlx-audio's `silero_vad.Model.feed` on 1,875 chunks (rain under
speech, music, clean speech): largest difference 0.0006, the same verdict on
every chunk (2026-12-20, `research/2026-12-20-conversations-voice-mode-noise/`).

Not a session engine of its own: every transcribe session runs one stream of
it (`Stream.feed`), on its own thread.
"""

from pathlib import Path
from typing import NamedTuple

import numpy as np

CAPABILITY = "vad"
MODEL_FILE = "model.safetensors"
SAMPLE_RATE = 16_000
#: Samples per judged chunk (32 ms), and the samples of the chunk before it
#: the network also sees.
CHUNK = 512
_CONTEXT = 64
_PAD = 64
_N_FFT = 256
_HOP = 128
_CUTOFF = 129
#: A chunk this likely to be speech starts speech; speech goes on while its
#: chunks stay above NEG_THRESHOLD (Silero's own hysteresis: threshold −0.15).
THRESHOLD = 0.5
NEG_THRESHOLD = 0.35
#: Speech is a run of at least this many chunks over the threshold (160 ms):
#: a shorter run is not speech. Silero's own `get_speech_timestamps` drops
#: runs under `min_speech_duration_ms` (250) the same way. Measured
#: 2026-12-20: loud music and a fan cross the threshold for 1–3 chunks
#: (music alone was sent as "Yeah"), the shortest word said alone ("Oui.",
#: "No.", "Stop.") holds 9–15, a sentence 15 and more.
MIN_SPEECH_CHUNKS = 5


def _conv(x: np.ndarray, w: np.ndarray, b: np.ndarray | None, stride: int, pad: int) -> np.ndarray:
    """1-D convolution, channels last: x (L, C_in), w (C_out, K, C_in) as MLX
    stores it."""
    out_ch, k, _ = w.shape
    if pad:
        x = np.pad(x, ((pad, pad), (0, 0)))
    n = (x.shape[0] - k) // stride + 1
    cols = np.lib.stride_tricks.sliding_window_view(x, k, axis=0)[::stride][:n]  # (n, C_in, K)
    y = np.einsum("nck,okc->no", cols, w, optimize=True)
    return y + b if b is not None else y


def _sigmoid(x: np.ndarray) -> np.ndarray:
    return 1.0 / (1.0 + np.exp(-x))


class Model:
    def __init__(self, w: dict[str, np.ndarray]) -> None:
        p = "vad_16k."
        self._w = {k.removeprefix(p): v.astype(np.float32) for k, v in w.items() if k.startswith(p)}
        expected = {"stft_conv.weight", "conv1.weight", "conv2.weight", "conv3.weight",
                    "conv4.weight", "lstm.Wx", "lstm.Wh", "lstm.bias", "final_conv.weight"}
        missing = expected - self._w.keys()
        if missing:
            raise ValueError(f"silero-vad: weights lack {', '.join(sorted(missing))}")

    def open_stream(self) -> "Stream":
        return Stream(self)

    def probability(
        self, window: np.ndarray, h: np.ndarray, c: np.ndarray
    ) -> tuple[float, np.ndarray, np.ndarray]:
        """The chance `window` (CONTEXT + CHUNK samples) is speech, and the
        LSTM's state after it."""
        w = self._w
        x = np.concatenate((window, window[-2 : -_PAD - 2 : -1]))  # reflect, right
        frames = np.lib.stride_tricks.sliding_window_view(x, _N_FFT)[::_HOP]  # (4, 256)
        spec = frames @ w["stft_conv.weight"][:, :, 0].T  # (4, 258)
        x = np.sqrt(spec[:, :_CUTOFF] ** 2 + spec[:, _CUTOFF:] ** 2)
        x = np.maximum(_conv(x, w["conv1.weight"], w["conv1.bias"], 1, 1), 0)
        x = np.maximum(_conv(x, w["conv2.weight"], w["conv2.bias"], 2, 1), 0)
        x = np.maximum(_conv(x, w["conv3.weight"], w["conv3.bias"], 2, 1), 0)
        x = np.maximum(_conv(x, w["conv4.weight"], w["conv4.bias"], 1, 1), 0)
        out = []
        for step in x:  # one step at 16 kHz
            ifgo = step @ w["lstm.Wx"].T + w["lstm.bias"] + h @ w["lstm.Wh"].T
            i, f, g, o = np.split(ifgo, 4)
            c = _sigmoid(f) * c + _sigmoid(i) * np.tanh(g)
            h = _sigmoid(o) * np.tanh(c)
            out.append(h)
        hs = np.maximum(np.stack(out), 0)
        y = _sigmoid(hs @ w["final_conv.weight"][0, 0] + w["final_conv.bias"][0])
        return float(y.mean()), h, c


class Verdict(NamedTuple):
    """Chunk `index` (counted from the stream's first sample, CHUNK samples
    each) is speech or not; `prob` is the network's own output for it."""

    index: int
    speech: bool
    prob: float


class Stream:
    """One session's audio, judged CHUNK by CHUNK as it comes: `feed` answers
    whether each chunk is speech — Silero's hysteresis, and a run counts
    only once it holds MIN_SPEECH_CHUNKS. So a verdict can come later than
    its chunk: the chunks of a run not long enough yet wait (at most
    MIN_SPEECH_CHUNKS − 1, ≈ 130 ms, at a run's start only); inside speech
    each chunk is answered as it completes."""

    def __init__(self, model: Model) -> None:
        self._model = model
        self._h = np.zeros(128, dtype=np.float32)
        self._c = np.zeros(128, dtype=np.float32)
        self._context = np.zeros(_CONTEXT, dtype=np.float32)
        self._rest = np.zeros(0, dtype=np.float32)
        self._above = False
        self._judged = 0
        #: The current run's chunks while it is shorter than MIN_SPEECH_CHUNKS.
        self._pending: list[Verdict] = []
        #: The current run reached MIN_SPEECH_CHUNKS.
        self._confirmed = False

    def feed(self, pcm: np.ndarray) -> list[Verdict]:
        """The verdicts `pcm` decided, in chunk order; the samples past the
        last whole chunk wait for the next feed."""
        audio = np.concatenate((self._rest, pcm.astype(np.float32)))
        n = len(audio) // CHUNK
        out: list[Verdict] = []
        for k in range(n):
            chunk = audio[k * CHUNK : (k + 1) * CHUNK]
            p, self._h, self._c = self._model.probability(
                np.concatenate((self._context, chunk)), self._h, self._c
            )
            self._context = chunk[-_CONTEXT:]
            self._above = p >= (NEG_THRESHOLD if self._above else THRESHOLD)
            index = self._judged
            self._judged += 1
            if not self._above:
                # A run too short to be speech ends: none of it was.
                out.extend(v._replace(speech=False) for v in self._pending)
                self._pending = []
                self._confirmed = False
                out.append(Verdict(index, False, p))
            elif self._confirmed:
                out.append(Verdict(index, True, p))
            else:
                self._pending.append(Verdict(index, True, p))
                if len(self._pending) >= MIN_SPEECH_CHUNKS:
                    out.extend(self._pending)
                    self._pending = []
                    self._confirmed = True
        self._rest = audio[n * CHUNK :]
        return out


def load(model_dir: Path) -> Model:
    from safetensors.numpy import load_file

    path = model_dir / MODEL_FILE
    if not path.is_file():
        raise FileNotFoundError(f"silero-vad: model dir {model_dir} lacks {MODEL_FILE}")
    return Model(load_file(str(path)))
