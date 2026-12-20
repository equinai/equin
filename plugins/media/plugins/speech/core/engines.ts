/**
 * The speech engines the host can run — a closed list, as plain data. Every
 * engine runs in the host's one Python env (`speech-python`) from its own
 * model folder: the download its `model` dependency installs, which the
 * relay resolves and hands the host on `open`. The host's Python package
 * implements it as `equin_speech.engines.<id>`; `deps/` declares the
 * dependencies with these ids.
 */
interface EngineFields {
  readonly id: string;
  readonly label: string;
  /** The infra/deps id of its model files (a `download` dependency). */
  readonly model: string;
  /** What opting in downloads, once per machine (the Python env included). */
  readonly sizeHint: string;
}

/** Audio in, text out: a `transcribe` session. */
export interface TranscribeEngine extends EngineFields {
  readonly capability: "transcribe";
  /**
   * The voice detector its sessions run: the engine hears only what it calls
   * speech (silence in place of the rest), and the page's `onVoice` is its.
   */
  readonly vad: VadEngine;
}

/**
 * Text in, audio out: a `speak` session, opened for one of its voices
 * (`core/voices.ts`), never for the engine itself.
 */
export interface SpeakEngine extends EngineFields {
  readonly capability: "speak";
  /**
   * The rate of the audio it makes (mono s16le on the wire). Known before
   * the session opens, so the page can build its playback context at that
   * rate inside the user's gesture; the host's `ready` must agree.
   */
  readonly sampleRate: number;
}

/**
 * Audio in, a verdict out: has the speaker finished their turn? Never a
 * session of its own — a transcribe session names it (`open { turn }`) and
 * asks it to `judge` the audio it already holds.
 */
export interface TurnEngine extends EngineFields {
  readonly capability: "turn";
}

/**
 * Audio in, per 32 ms: is it a human voice? Never a session of its own —
 * every transcribe session runs its engine's (`TranscribeEngine.vad`).
 */
export interface VadEngine extends EngineFields {
  readonly capability: "vad";
}

export type SpeechEngine =
  TranscribeEngine | SpeakEngine | TurnEngine | VadEngine;

/** What an engine does: the `open` it serves (`turn`: inside a transcribe session). */
export type SpeechCapability = SpeechEngine["capability"];

export const SPEECH_PYTHON_DEP_ID = "speech-python";
export const PARAKEET_MODEL_DEP_ID = "speech-parakeet-v3";
export const PHONON_EN_MODEL_DEP_ID = "speech-phonon-31m-en";
export const SMART_TURN_MODEL_DEP_ID = "speech-smart-turn-v3";
export const SILERO_VAD_MODEL_DEP_ID = "speech-silero-vad";

/**
 * Silero VAD v5 (MIT): whether 32 ms of audio carries a human voice — the
 * gate voice agents put before speech-to-text (Pipecat, LiveKit,
 * faster-whisper). Rain, keys, a fan or music alone are not speech to it,
 * where a level gate heard them as voice and the recogniser made words up
 * from them. Run in numpy by the host (≈ 1 ms per 32 ms, on a CPU core).
 */
export const SILERO_VAD_ENGINE = {
  id: "silero-vad",
  label: "Silero VAD v5 (on-device)",
  capability: "vad",
  model: SILERO_VAD_MODEL_DEP_ID,
  sizeHint: "≈2 MB",
} as const satisfies VadEngine;

export const PARAKEET_ENGINE = {
  id: "parakeet",
  label: "Parakeet TDT v3 (on-device)",
  capability: "transcribe",
  model: PARAKEET_MODEL_DEP_ID,
  sizeHint: "≈3 GB",
  vad: SILERO_VAD_ENGINE,
} as const satisfies TranscribeEngine;

export const PHONON_EN_ENGINE = {
  id: "phonon",
  label: "Phonon 31M English (on-device)",
  capability: "speak",
  model: PHONON_EN_MODEL_DEP_ID,
  sizeHint: "≈580 MB",
  sampleRate: 24_000,
} as const satisfies SpeakEngine;

/**
 * Pipecat's Smart Turn v3.2 (BSD-2-Clause): whether a turn sounds finished,
 * from its audio — 23 languages, French included. Run on MLX by the host.
 */
export const SMART_TURN_ENGINE = {
  id: "smart-turn",
  label: "Smart Turn v3.2 (on-device)",
  capability: "turn",
  model: SMART_TURN_MODEL_DEP_ID,
  sizeHint: "≈32 MB",
} as const satisfies TurnEngine;

export const SPEECH_ENGINES: readonly SpeechEngine[] = [
  PARAKEET_ENGINE,
  PHONON_EN_ENGINE,
  SMART_TURN_ENGINE,
  SILERO_VAD_ENGINE,
];

export function speechEngine(id: string): SpeechEngine {
  const engine = SPEECH_ENGINES.find((e) => e.id === id);
  if (!engine) throw new Error(`[speech] no engine "${id}"`);
  return engine;
}

/** The engine `id`, which must speak (a voice's engine). */
export function speakEngine(id: string): SpeakEngine {
  const engine = speechEngine(id);
  if (engine.capability !== "speak") {
    throw new Error(
      `[speech] engine "${id}" does ${engine.capability}, not speak`,
    );
  }
  return engine;
}

/** The engine `id`, which must judge turns. */
export function turnEngine(id: string): TurnEngine {
  const engine = speechEngine(id);
  if (engine.capability !== "turn") {
    throw new Error(
      `[speech] engine "${id}" does ${engine.capability}, not turn`,
    );
  }
  return engine;
}

/**
 * Every infra/deps id an engine needs installed, the shared Python env
 * first; a transcribe engine's voice detector after its model.
 */
export function speechEngineDeps(engine: SpeechEngine): readonly string[] {
  return engine.capability === "transcribe"
    ? [SPEECH_PYTHON_DEP_ID, engine.model, engine.vad.model]
    : [SPEECH_PYTHON_DEP_ID, engine.model];
}
