"""The engines the host can run, by id — the same closed list as
`core/engines.ts`. Every engine module is imported here, at startup: its
imports are cheap (heavy ones live inside its `load`), and a checkout deleted
after the host started can then never break a later lazy import.

Every engine module names its `CAPABILITY` (the `open` it serves) and exposes
`load(model_dir: Path) -> Model`, run once per process on the engine's own
worker thread. Every call on a model, its streams and its iterators happens
on that one thread, so a model needs no lock of its own.

- `transcribe`: `Model.open_stream() -> Stream`; `Stream.feed(pcm) -> Update`,
  `Stream.settle() -> Update` and `Stream.finish() -> Update`, where `pcm` is
  float32 mono at 16 kHz. `settle` makes everything heard so far final (its
  `partial` is empty) and leaves the stream open: audio fed after it
  continues what was heard. `finish` ends the stream the same way, and is its
  last call.
- `speak`: `Model.sample_rate`; `Model.voice(engine_voice) -> voice` (refuses
  a voice it does not have); `Model.speak(voice, text) -> Iterator[float32
  frames]`, one frame per `next()`, so a stop lands between two frames.
- `turn`: `Model.complete(pcm) -> float`, the chance (0–1) that the turn in
  `pcm` (float32 mono at 16 kHz, ending now) is finished. Never a session of
  its own: a transcribe session names it and asks it to `judge`.
- `vad`: `Model.open_stream() -> Stream`; `Stream.feed(pcm) -> [Verdict(index,
  speech, prob)]`, one per 512-sample chunk, in order, once decided (a
  chunk's verdict may come with later audio). Never a session of its
  own: every transcribe session runs one, and the recogniser hears only what
  it calls speech (`speech_gate.py`).
"""

from dataclasses import dataclass
from types import ModuleType

from . import parakeet, phonon, silero_vad, smart_turn


@dataclass(frozen=True)
class Update:
    """What one step of a transcribe stream settled and what it still guesses."""

    #: Text settled by this step, never revised (may be empty).
    final: str
    #: The whole unsettled tail after every final so far (may be empty).
    partial: str


ENGINES: dict[str, ModuleType] = {
    "parakeet": parakeet,
    "phonon": phonon,
    "smart-turn": smart_turn,
    "silero-vad": silero_vad,
}
