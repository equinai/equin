"""Parakeet TDT 0.6B v3 on MLX (parakeet-mlx), streamed.

The model is read from a local directory only — `config.json` and
`model.safetensors` from `mlx-community/parakeet-tdt-0.6b-v3`, downloaded
and pinned by the `speech-parakeet-v3` dependency. Nothing here reaches the
network: parakeet-mlx is handed a directory, never a hub id.

Streaming re-encodes a sliding window each step, with the model's own full
attention: the window is LEFT_CONTEXT settled frames plus everything not yet
settled. Its frames older than RIGHT_CONTEXT from the window's end are
decoded once, from the decoder state the previous step stopped at, and
settled (a `final`); the newest RIGHT_CONTEXT frames are decoded as the draft
(the `partial`) until more audio or a `settle` settles them. Encoding a 12 s window takes ≈ 45 ms on an M-series GPU.

Not parakeet-mlx's StreamingParakeet: at the small steps live dictation takes
(300 ms) its transcript falls apart (measured: most words of a 24 s clip
wrong; fine at 2 s steps). Each chunk's log-mel is padded at both edges and
normalized on its own, its rotating cache keeps the conformer convolution's
context from the wrong frames, a TDT jump past a chunk's end is decoded
again, and its local-attention KV cache matches a full pass only in its first
layer — fixing the first three was not enough.

Settling is per whole word, and the decoder resumes right after the last
settled token (not where its TDT jump landed) or a few frames before the next
word: the next window, heard with more right context, may place that word
earlier, and resuming past it drops it.
"""

import re
from dataclasses import dataclass
from pathlib import Path
from typing import TYPE_CHECKING, Any

import numpy as np

if TYPE_CHECKING:
    from . import Update

#: Encoder frames (80 ms each) of settled audio a window starts with (≈ 10 s).
LEFT_CONTEXT = 125
#: Encoder frames a word stays a draft for (≈ 2 s): the right context a
#: settled frame was heard with.
RIGHT_CONTEXT = 25
#: Encoder frames before the next word the decoder resumes at.
BLANK_MARGIN = 6
#: Encoder frames (≈ 4 s) after the last settled word past which the stream
#: is between utterances: the next words are decoded as a new one, as a
#: session's first are — the window keeps at most this much quiet, and the
#: decoder starts afresh. Before, nothing was heard after a pause longer
#: than the window's LEFT_CONTEXT (measured: a sentence after a 12 s or 40 s
#: pause lost, after 8 s kept — voice mode waits that long while the agent
#: works). Both halves are needed: a fresh decoder over 10 s of silence, or
#: a short window with the old decoder state, still heard nothing.
QUIET_CONTEXT = 50
#: Silence a settle or finish decodes the draft against, so the last frames
#: reach the encoder.
SETTLE_PAD_SAMPLES = 16_000 // 2
#: Encoder frames either side of a word that must hold some sound for the
#: word to be kept (≈ 320 ms: a token is emitted near, not on, its sound).
HEARD_MARGIN = 4
MODEL_FILES = ("config.json", "model.safetensors")
_WORDY = re.compile(r"[^\W_]")
CAPABILITY = "transcribe"


class Model:
    def __init__(self, model: Any) -> None:
        self._model = model

    def open_stream(self) -> "Stream":
        return Stream(self._model)


class _LogMel:
    """parakeet-mlx's get_logmel (the features the model was converted
    with), computed frame by frame across pushes: pre-emphasis carries the
    previous sample, the STFT the previous window's samples, and only the
    stream's very start is padded (with zeros, not a reflection).
    Unnormalized: the caller normalizes each window."""

    def __init__(self, args: Any) -> None:
        if args.window not in ("hann", "hanning"):
            raise ValueError(f"parakeet: unsupported window {args.window!r}")
        self._preemph = args.preemph
        self._n_fft = args.n_fft
        self._hop = args.hop_length
        window = np.hanning(args.win_length + 1)[:-1].astype(np.float32)
        self._window = np.pad(window, (0, self._n_fft - args.win_length))
        self._filterbank = np.array(args._filterbanks, dtype=np.float32)
        self._mag_power = args.mag_power
        self.last = 0.0
        # The STFT is centred: the first window starts n_fft / 2 before the
        # first sample.
        self.buf = np.zeros(self._n_fft // 2, dtype=np.float32)

    def push(self, audio: np.ndarray) -> np.ndarray:
        """The (frames, features) log-mel the new audio completes."""
        if self._preemph is not None and len(audio):
            prev = np.concatenate(([self.last], audio[:-1])).astype(np.float32)
            self.last = float(audio[-1])
            audio = audio - self._preemph * prev
        self.buf = np.concatenate((self.buf, audio.astype(np.float32)))
        if len(self.buf) < self._n_fft:
            return np.zeros((0, len(self._filterbank)), dtype=np.float32)
        n = (len(self.buf) - self._n_fft) // self._hop + 1
        frames = np.lib.stride_tricks.sliding_window_view(self.buf, self._n_fft)[
            : n * self._hop : self._hop
        ]
        spec = np.fft.rfft(frames * self._window, axis=-1)
        # As get_logmel: |re| + |im|, not the modulus.
        mag = (np.abs(spec.real) + np.abs(spec.imag)).astype(np.float32)
        if self._mag_power != 1.0:
            mag = mag**self._mag_power
        mel = np.log(mag @ self._filterbank.T + 1e-5)
        self.buf = self.buf[n * self._hop :]
        return mel.astype(np.float32)


@dataclass(frozen=True)
class _Token:
    text: str
    #: The encoder frame it was emitted at, and the one decoding resumes at.
    frame: int
    after: int
    #: The decoder input and state once it is emitted.
    token: int
    hidden: Any


def _decode(
    model: Any,
    features: Any,
    step: int,
    length: int,
    last_token: int | None,
    hidden: Any,
) -> list[_Token]:
    """Greedy TDT decoding of features[step:length] — ParakeetTDT.decode_greedy
    (parakeet-mlx 0.8.0) without the per-token confidence, answering where
    each token was emitted and the decoder state after it, so a caller can
    resume after any of them. Until the next token the decoder's output is
    fixed, so the joint runs over every remaining frame at once (one GPU
    call per token, not per frame)."""
    import mlx.core as mx
    from parakeet_mlx import tokenizer

    vocab = len(model.vocabulary)
    durations = model.durations
    tokens: list[_Token] = []
    new_symbols = 0
    while step < length:
        out, (h, c) = model.decoder(
            mx.array([[last_token]]) if last_token is not None else None, hidden
        )
        joint = model.joint(features[:, step:length], out.astype(features.dtype))
        token_at = mx.argmax(joint[0, :, 0, : vocab + 1], axis=-1)
        duration_at = mx.argmax(joint[0, :, 0, vocab + 1 :], axis=-1)
        mx.eval(token_at, duration_at)
        token_np = np.array(token_at)
        duration_np = np.array(duration_at)
        base = step
        while step < length:
            token = int(token_np[step - base])
            duration = durations[int(duration_np[step - base])]
            frame = step
            step += duration
            new_symbols += 1
            if duration != 0:
                new_symbols = 0
            elif model.max_symbols is not None and model.max_symbols <= new_symbols:
                step += 1
                new_symbols = 0
            if token != vocab:
                last_token = token
                hidden = (h.astype(features.dtype), c.astype(features.dtype))
                text = tokenizer.decode([token], model.vocabulary)
                tokens.append(_Token(text, frame, step, token, hidden))
                break
    return tokens


class Stream:
    def __init__(self, model: Any) -> None:
        from parakeet_mlx import ParakeetTDT

        if not isinstance(model, ParakeetTDT):
            raise TypeError(f"parakeet: cannot stream a {type(model).__name__}")
        args = model.preprocessor_config
        if args.normalize != "per_feature":
            raise ValueError(f"parakeet: unsupported normalize {args.normalize!r}")
        self._model = model
        self._sub = model.encoder_config.subsampling_factor
        self._mel = _LogMel(args)
        #: Log-mel frames from mel frame `_start` on: the window's audio.
        self._frames = np.zeros((0, args.features), dtype=np.float32)
        self._start = 0
        #: The encoder frame the decoder resumes at: everything before it is
        #: settled.
        self._settled = 0
        #: The encoder frame just after the last settled token.
        self._after_last = 0
        self._last_token: int | None = None
        self._hidden: Any = None
        self._finalized: list[str] = []
        self._draft: list[str] = []
        self._emitted = 0
        self._started = False
        #: Per encoder frame since the stream's start: whether any of its
        #: audio is not digital silence. Silence is what the host feeds in
        #: place of everything that is not speech (`speech_gate.py`) and a
        #: muted microphone sends, and Parakeet makes words up from it
        #: ("Yeah.", "Mm-hmm.", "No, no." — measured on zeros and on
        #: −70 / −90 dBFS noise, 2026-12-20): a word with no sound under it
        #: is never kept.
        self._sounding = bytearray()
        self._pending_frame = np.zeros(0, dtype=np.float32)

    def _hear(self, pcm: np.ndarray) -> None:
        samples = self._sub * self._mel._hop
        audio = np.concatenate((self._pending_frame, pcm))
        n = len(audio) // samples
        if n:
            frames = audio[: n * samples].reshape(n, samples)
            self._sounding.extend(np.any(frames != 0, axis=1).astype(np.uint8).tobytes())
        self._pending_frame = audio[n * samples :]

    def _heard(self, frame: int) -> bool:
        """Sound within HEARD_MARGIN encoder frames of `frame` (a frame not
        complete yet counts as sound: its samples wait in `_pending_frame`)."""
        lo = max(0, frame - HEARD_MARGIN)
        hi = frame + HEARD_MARGIN + 1
        if hi > len(self._sounding) and np.any(self._pending_frame != 0):
            return True
        return any(self._sounding[lo:hi])

    def _kept(self, first: int, token: _Token) -> bool:
        """A token is kept unless it is a word over silence. Punctuation is
        always kept: the "?" ending a sentence comes a few frames after its
        sound, and alone it starts no turn."""
        return not _WORDY.search(token.text) or self._heard(first + token.frame)

    def feed(self, pcm: np.ndarray) -> "Update":
        self._hear(pcm)
        self._step(pcm, final=False)
        return self._take(final_draft=False)

    def finish(self) -> "Update":
        """The end of the stream: the draft decoded against
        SETTLE_PAD_SAMPLES of silence, settled whole — the tokens the pad
        guesses (the closing ".") included, as nothing follows."""
        self._step(np.zeros(SETTLE_PAD_SAMPLES, dtype=np.float32), final=True)
        return self._take(final_draft=True)

    def settle(self) -> "Update":
        """Everything heard so far, final, while the stream goes on: the
        draft is decoded against SETTLE_PAD_SAMPLES of silence and settled
        whole — every token emitted in the real audio; a token emitted over
        the pad is a guess from silence (the "." a pause after "tree," reads
        as, the end of a word cut in two) and is dropped. The silence is
        heard by that decode only, so what follows continues the real audio:

        - the stream's audio is restored to before the pad;
        - the decoder resumes from the last real token: resumed after a
          pad-made ".", it heard the rest of the sentence as nothing until
          the next one began (measured), and a kept guess was decoded again
          from the real audio ("o." then "ld oak");
        - it resumes BLANK_MARGIN frames before the real audio's end (never
          before that token): the next word may start right there, and
          resuming at its onset drops it.

        A settle mid-word leaves the rest of that word to the audio after it."""
        mel = (self._mel.last, self._mel.buf)
        frames, start = self._frames, self._start
        before = (self._last_token, self._hidden, self._after_last)
        real_end = (start + len(frames)) // self._sub
        first, settled = self._step(
            np.zeros(SETTLE_PAD_SAMPLES, dtype=np.float32), final=True
        )
        self._mel.last, self._mel.buf = mel
        self._frames, self._start = frames, start
        real = [t for t in settled if first + t.frame < real_end]
        guessed = sum(
            1 for t in settled if first + t.frame >= real_end and self._kept(first, t)
        )
        if guessed:
            del self._finalized[-guessed:]
        if real:
            last = real[-1]
            self._last_token, self._hidden = last.token, last.hidden
            self._after_last = first + min(last.after, last.frame + 1)
        else:
            self._last_token, self._hidden, self._after_last = before
        self._settled = min(
            max(self._after_last, real_end - BLANK_MARGIN), real_end
        )
        self._trim()
        return self._take(final_draft=True)

    def _step(
        self, pcm: np.ndarray, *, final: bool
    ) -> tuple[int, list[_Token]]:
        """Encode the window with `pcm` added and settle what it can: the
        window's first encoder frame and the tokens settled (their frames
        relative to it)."""
        import mlx.core as mx

        if self._between_utterances():
            self._last_token, self._hidden = None, None
        mel = self._mel.push(pcm)
        self._frames = np.concatenate((self._frames, mel))
        sub = self._sub
        usable = len(self._frames) // sub * sub
        if usable == 0:
            return self._start // sub, []
        window = self._frames[:usable]
        # Normalized per window, as the model normalizes a whole utterance.
        window = (window - window.mean(axis=0)) / (window.std(axis=0) + 1e-5)
        features, lengths = self._model.encoder(mx.array(window[None]))
        mx.eval(features, lengths)
        first = self._start // sub  # the window's first encoder frame
        end = first + int(lengths[0])

        tokens = _decode(
            self._model,
            features,
            self._settled - first,
            end - first,
            self._last_token,
            self._hidden,
        )
        limit = end - first if final else end - first - RIGHT_CONTEXT
        n = 0
        while n < len(tokens) and tokens[n].frame < limit:
            n += 1
        # Settle whole words only: a word split at the settle point would be
        # decoded on from the new frames with half of it already final. A
        # word longer than the draft settles split rather than hold it back.
        if not final:
            while 0 < n < len(tokens) and not tokens[n].text.startswith(" "):
                n -= 1
            if n == 0 and tokens and tokens[0].frame < limit - RIGHT_CONTEXT:
                n = sum(1 for t in tokens if t.frame < limit)
        settled = tokens[:n]
        if settled:
            self._last_token = settled[-1].token
            self._hidden = settled[-1].hidden
            resume = min(settled[-1].after, settled[-1].frame + 1)
            self._after_last = first + resume
        else:
            resume = self._settled - first
        self._finalized.extend(t.text for t in settled if self._kept(first, t))
        self._draft = [t.text for t in tokens[n:] if self._kept(first, t)]
        # Up to the next token (or the settle limit) the decoder only saw
        # blanks, so it can resume nearer to it — not right at it: the next
        # window, heard with more right context, may start that word earlier.
        upcoming = tokens[n].frame if n < len(tokens) else end - first
        self._settled = first + max(resume, min(upcoming, limit) - BLANK_MARGIN)

        self._trim()
        return first, settled

    def _between_utterances(self) -> bool:
        """The last settled word lies more than QUIET_CONTEXT back, and no
        word waits as a draft (a sentence's closing "." can stay one for
        seconds: decoded afresh, it was lost)."""
        return not self._draft and self._after_last < self._settled - QUIET_CONTEXT

    def _trim(self) -> None:
        """Drop the frames older than LEFT_CONTEXT before the settle point —
        QUIET_CONTEXT between utterances. Never back: dropped frames do not
        return when a word settles again."""
        keep = QUIET_CONTEXT if self._between_utterances() else LEFT_CONTEXT
        start = max(self._start, max(0, self._settled - keep) * self._sub)
        self._frames = self._frames[start - self._start :]
        self._start = start

    def _take(self, *, final_draft: bool) -> "Update":
        from . import Update

        settled = self._finalized[self._emitted :]
        self._emitted = len(self._finalized)
        draft = [] if final_draft else self._draft
        final = self._text(settled)
        if final:
            self._started = True
        return Update(final=final, partial=self._text(draft))

    def _text(self, tokens: list[str]) -> str:
        text = "".join(tokens)
        # Each token carries its own leading space; the transcript's first
        # word has none.
        return text if self._started else text.lstrip()


def load(model_dir: Path) -> Model:
    missing = [f for f in MODEL_FILES if not (model_dir / f).is_file()]
    if missing:
        raise FileNotFoundError(
            f"parakeet: model dir {model_dir} lacks {', '.join(missing)}"
        )
    from parakeet_mlx import from_pretrained

    model = Model(from_pretrained(str(model_dir)))
    # Compile the kernels now, so the first session's first words are as
    # fast as every later one's.
    warm = model.open_stream()
    warm.feed(np.zeros(16_000, dtype=np.float32))
    warm.finish()
    return model
