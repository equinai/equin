"""What the recogniser hears: the session's audio where the voice detector
(`engines/silero_vad.py`) heard speech — with a little before it and after
it — and silence everywhere else. Rain, keys, a fan or music alone never
reach Parakeet, so it cannot make words up from them (it did: "It was",
"I could have been", "a little bit more than", "that." sent as four turns
from a quiet room, conv-1797771861-qmgdbz). faster-whisper's `vad_filter`
does the same before Whisper.

Per VAD chunk (32 ms): a chunk is heard as it is when speech was detected
within HANGOVER_CHUNKS before it (the word's tail, which the detector lets
go of first) or within PREFIX_CHUNKS after it (the onset, which it catches a
chunk or two late); otherwise it is heard as silence — of the same length,
so the session's clock (`judge`'s `from`, the engine's frames) is unchanged.

A chunk is released as soon as it is decided: kept the moment speech is
known within its window, dropped once PREFIX_CHUNKS after it are judged
with no speech (a speech chunk then may still make it an onset). So speech
reaches the engine with no added delay; only a chunk with no speech near it
waits, at most PREFIX_CHUNKS — an utterance's prefix is released with its
first speech chunk. `flush` decides the
rest with what is known (no speech follows) — for a `settle` or `finish`.
"""

import numpy as np

CHUNK = 512
#: ≈ 320 ms of audio before detected speech heard as it is (OpenAI's
#: `prefix_padding_ms` is 300, LiveKit's 500). At 7 chunks (224 ms) a
#: sentence's first word was lost 2 times in 6 at a session's start.
PREFIX_CHUNKS = 10
#: ≈ 320 ms after the last speech chunk heard as it is.
HANGOVER_CHUNKS = 10


class SpeechGate:
    """Chunk k is the session's samples [k·CHUNK, (k+1)·CHUNK). Verdicts come
    in chunk order, but may come with later audio (the detector waits for a
    run to be long enough to be speech), and a `flush` releases samples whose
    chunk is not judged yet: so what is held is kept by its sample position,
    never by counting releases."""

    def __init__(self) -> None:
        #: Samples received and not released yet, from sample `_start` on.
        self._held = np.zeros(0, dtype=np.float32)
        self._start = 0
        #: The next chunk to decide (its samples before `_start`, if any,
        #: were released by a `flush`).
        self._next = 0
        #: The detector's verdicts from chunk `_base` on (HANGOVER_CHUNKS
        #: before `_next`, up to the last judged).
        self._verdicts: list[bool] = []
        self._base = 0

    def push(self, pcm: np.ndarray, verdicts: list[bool]) -> np.ndarray:
        """Adds `pcm` and the verdicts the detector decided with it (in chunk
        order); answers the audio now decided, gated."""
        self._held = np.concatenate((self._held, pcm.astype(np.float32)))
        self._verdicts.extend(verdicts)
        judged = self._base + len(self._verdicts)
        out: list[np.ndarray] = []
        while self._next < judged:
            k = self._next
            if self._speech(k - HANGOVER_CHUNKS, k + PREFIX_CHUNKS + 1):
                # Speech within its hangover before it or its prefix after
                # it (judged so far): kept, and released now.
                keep = True
            elif k + PREFIX_CHUNKS < judged:
                keep = False
            else:
                break
            out.append(self._release(keep))
        return np.concatenate(out) if out else np.zeros(0, dtype=np.float32)

    def flush(self) -> np.ndarray:
        """Everything held, decided now: nothing after it is speech. Samples
        whose chunk is not judged yet (a part chunk, or a run the detector
        has not called speech yet) are a word's tail if speech was just
        heard, else silence."""
        out: list[np.ndarray] = []
        judged = self._base + len(self._verdicts)
        while self._next < judged:
            k = self._next
            out.append(self._release(self._speech(k - HANGOVER_CHUNKS, k + PREFIX_CHUNKS + 1)))
        rest = self._held
        self._held = np.zeros(0, dtype=np.float32)
        self._start += rest.size
        k = self._next
        out.append(rest if self._speech(k - HANGOVER_CHUNKS, k) else np.zeros_like(rest))
        return np.concatenate(out)

    def _speech(self, start: int, end: int) -> bool:
        """Speech detected in a chunk of [start, end) (judged ones only)."""
        lo = max(start, self._base) - self._base
        hi = max(0, end - self._base)
        return any(self._verdicts[lo:hi])

    def _release(self, keep: bool) -> np.ndarray:
        """Decides chunk `_next`: its samples still held."""
        n = max(0, min((self._next + 1) * CHUNK - self._start, self._held.size))
        chunk = self._held[:n]
        self._held = self._held[n:]
        self._start += n
        self._next += 1
        drop = self._next - HANGOVER_CHUNKS - self._base
        if drop > 0:
            del self._verdicts[:drop]
            self._base += drop
        return chunk if keep else np.zeros_like(chunk)
