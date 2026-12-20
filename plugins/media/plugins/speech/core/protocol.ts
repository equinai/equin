import { z } from "zod";

/**
 * The wire of one speech session: the page ⇄ the backend relay
 * (`machine/internal/relay.ts`) ⇄ the speech host (`python/equin_speech`).
 * The relay passes messages through untouched but one: it answers the page's
 * `open` (`SpeechOpen`) by sending the host `SpeechHostOpen` (the same, plus
 * what only the relay can resolve: the engine and its model folder). The
 * relay itself only ever sends an `error`.
 *
 * One socket per session, one-shot: a close before `done` or `error` is a
 * lost session, never a reconnect. The first client message is `open`; its
 * `capability` decides the rest. Text messages are JSON.
 *
 * - `transcribe`: binary client messages are audio — 16 kHz mono signed
 *   16-bit little-endian PCM — and `settle` at any point, until `finish`,
 *   after which the host sends its last `final` and `done`. A session that
 *   names a `turn` engine may also send `judge`, answered by `judged`.
 * - `speak`: the client sends `say` (one sentence each), `stop` and `finish`;
 *   binary host messages are the audio of the sentence between its `started`
 *   and its `spoken` — mono s16le at `ready`'s `sampleRate`.
 */
export const SPEECH_WS_PATH = "/ws/media/speech";

/** Bump on any change below; the relay and host must speak the same one. */
export const SPEECH_PROTOCOL = 5;

/** The sample rate every transcribed audio frame is sent at. */
export const SPEECH_SAMPLE_RATE = 16_000;

const TranscribeOpen = z.object({
  t: z.literal("open"),
  protocol: z.literal(SPEECH_PROTOCOL),
  capability: z.literal("transcribe"),
  engine: z.string().min(1),
  /** A turn engine (`core/engines.ts`) that answers this session's `judge`. */
  turn: z.string().min(1).optional(),
});

/** A speak session names a voice (`core/voices.ts`); the relay finds its engine. */
const SpeakOpen = z.object({
  t: z.literal("open"),
  protocol: z.literal(SPEECH_PROTOCOL),
  capability: z.literal("speak"),
  voice: z.string().min(1),
});

/** The page's first message. */
export const SpeechOpenSchema = z.discriminatedUnion("capability", [
  TranscribeOpen,
  SpeakOpen,
]);
export type SpeechOpen = z.infer<typeof SpeechOpenSchema>;

/**
 * What the relay sends the host in place of the page's `open`: the engine's
 * model folder, resolved from its installed dependency, and for `speak` the
 * voice's engine and the engine's name for it. The host loads an engine on
 * the first session that names it, so an engine installed after the host
 * started is served without a restart.
 */
export const SpeechHostOpenSchema = z.discriminatedUnion("capability", [
  TranscribeOpen.extend({
    modelDir: z.string().min(1),
    /** The turn engine's model folder, when the page named one. */
    turnModelDir: z.string().min(1).optional(),
    /** The engine's voice detector's model folder (`TranscribeEngine.vad`). */
    vadModelDir: z.string().min(1),
  }),
  SpeakOpen.extend({
    engine: z.string().min(1),
    engineVoice: z.string().min(1),
    modelDir: z.string().min(1),
  }),
]);
export type SpeechHostOpen = z.infer<typeof SpeechHostOpenSchema>;

/** Why a session could not run, as a closed set the page can act on. */
export const SpeechErrorKindSchema = z.enum([
  /** The engine's dependencies are not installed: the user must opt in. */
  "needs-setup",
  /** This machine cannot run the host (not macOS on Apple Silicon). */
  "unsupported",
  /** The host failed: its message says why. */
  "failed",
]);
export type SpeechErrorKind = z.infer<typeof SpeechErrorKindSchema>;

const ErrorMessage = z.object({
  t: z.literal("error"),
  kind: SpeechErrorKindSchema,
  message: z.string(),
});
/** The engine is loading its model (the first session after a start). */
const Warming = z.object({ t: z.literal("warming") });
/** Answer to `finish`: the session's last message. */
const Done = z.object({ t: z.literal("done") });

// ── transcribe ──────────────────────────────────────────────────────────────

/** A transcribe session's client messages after `open` (audio is binary). */
export const TranscribeClientMessageSchema = z.discriminatedUnion("t", [
  /**
   * Everything heard so far becomes `final` now, and the stream stays open:
   * the host flushes (the engine's tail heard against silence), sends the
   * finals and then `settled`. For a caller that decides a pause ends a
   * turn and must not wait for, or lose, the last words.
   */
  z.object({ t: z.literal("settle") }),
  /**
   * Does the turn sound finished? The turn is the audio from sample `from`
   * (counted from the session's first sample sent) to the last sent before
   * this message — at most its last 8 s. Answered by `judged`, in order.
   * Only in a session whose `open` named a `turn` engine.
   */
  z.object({ t: z.literal("judge"), from: z.number().int().nonnegative() }),
  /** No more audio: flush, send the last `final`, then `done`. */
  z.object({ t: z.literal("finish") }),
]);
export type TranscribeClientMessage = z.infer<
  typeof TranscribeClientMessageSchema
>;

export const TranscribeHostMessageSchema = z.discriminatedUnion("t", [
  Warming,
  /** The engine is loaded; audio sent from now on is transcribed. */
  z.object({ t: z.literal("ready") }),
  /** The not-yet-final tail of what is being said: replaced by the next. */
  z.object({ t: z.literal("partial"), text: z.string() }),
  /**
   * The voice detector heard speech in the 32 ms chunk starting at sample
   * `at` (counted from the session's first sample sent) — sent as each
   * chunk is judged, ahead of the words. Only speech reaches the engine:
   * every other chunk is heard as silence.
   */
  z.object({ t: z.literal("voice"), at: z.number().int().nonnegative() }),
  /** Settled text, never revised: append it. */
  z.object({ t: z.literal("final"), text: z.string() }),
  /** Answer to `settle`, in order: every `final` it settled has been sent. */
  z.object({ t: z.literal("settled") }),
  /** Answer to `judge`, in order: the chance (0–1) the turn is finished. */
  z.object({ t: z.literal("judged"), complete: z.number().min(0).max(1) }),
  /** Answer to `finish`: every `final` has been sent. */
  Done,
  ErrorMessage,
]);
export type TranscribeHostMessage = z.infer<typeof TranscribeHostMessageSchema>;

// ── speak ───────────────────────────────────────────────────────────────────

export const SpeakClientMessageSchema = z.discriminatedUnion("t", [
  /**
   * One sentence to say, queued behind the ones before it. `id` is the
   * caller's, echoed by `started` / `spoken`.
   */
  z.object({
    t: z.literal("say"),
    id: z.string().min(1),
    text: z.string().trim().min(1),
  }),
  /**
   * Silence now: the sentence being generated is cut at its next frame (no
   * `spoken` for it) and every `say` sent before this one is dropped. Says
   * sent after it are spoken as usual. Answered by `stopped`.
   */
  z.object({ t: z.literal("stop") }),
  /** Say what is queued, then `done`. */
  z.object({ t: z.literal("finish") }),
]);
export type SpeakClientMessage = z.infer<typeof SpeakClientMessageSchema>;

export const SpeakHostMessageSchema = z.discriminatedUnion("t", [
  Warming,
  /** The voice is loaded: its audio comes at this rate. */
  z.object({ t: z.literal("ready"), sampleRate: z.number().int().positive() }),
  /** The binary frames from here to `spoken` are this sentence's audio. */
  z.object({ t: z.literal("started"), id: z.string() }),
  /** The sentence's audio is complete. */
  z.object({ t: z.literal("spoken"), id: z.string() }),
  /**
   * Answer to `stop`, in order: nothing said before it makes another frame,
   * `started` or `spoken`.
   */
  z.object({ t: z.literal("stopped") }),
  /** Answer to `finish`: every sentence said was spoken. */
  Done,
  ErrorMessage,
]);
export type SpeakHostMessage = z.infer<typeof SpeakHostMessageSchema>;
