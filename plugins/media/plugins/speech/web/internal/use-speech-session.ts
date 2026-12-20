import { useEffect, useRef, useState } from "react";
import { useLatestRef } from "@plugins/primitives/plugins/latest-ref/web";
import { useOneShotWebSocket } from "@plugins/primitives/plugins/networking/web";
import {
  openAudioContext,
  type OwnedAudioContext,
} from "@plugins/primitives/plugins/dom/plugins/audio-context/web";
import {
  SPEECH_PROTOCOL,
  SPEECH_SAMPLE_RATE,
  SPEECH_WS_PATH,
  TranscribeHostMessageSchema,
  type SpeechErrorKind,
  type SpeechOpen,
  type TranscribeClientMessage,
  NEW_VOICE_GATE,
  frameRms,
  gateFrame,
  type VoiceGate,
} from "../../core";
import { CAPTURE_PROCESSOR, captureWorkletUrl } from "./capture-worklet";
import { PcmEncoder } from "./pcm";

/** Where one speech session is. */
export type SpeechSessionState =
  | { kind: "idle" }
  /** Asking for the microphone and opening the session. */
  | { kind: "starting" }
  /** The host is loading its model; what is said is buffered meanwhile. */
  | { kind: "warming" }
  | {
      kind: "listening";
      partial: string;
      /**
       * The link to the host dropped (a backend restart) and a new session is
       * opening on the same microphone: what is said meanwhile is held and
       * sent once it opens. The draft shown at the loss was handed to
       * `onFinal`; the words the engine had not drafted yet are lost.
       */
      reconnecting: boolean;
    }
  /** The microphone is off; the host is settling the last words. */
  | { kind: "finishing"; partial: string }
  | {
      kind: "error";
      error: SpeechErrorKind | "microphone";
      message: string;
    }
  /**
   * No speech host behind this subtree (an in-browser server: the demo).
   * `start()` does nothing.
   */
  | { kind: "unavailable" };

/** One object, so a consumer comparing states by identity sees no change. */
const UNAVAILABLE = { kind: "unavailable" } as const;

/** The handle of a socket this subtree cannot open: never one. */
const NO_SOCKET = { current: null } as const;

const ACTIVE = new Set<SpeechSessionState["kind"]>([
  "starting",
  "warming",
  "listening",
  "finishing",
]);

interface Capture {
  /** Null until the microphone is granted. */
  stream: MediaStream | null;
  audio: OwnedAudioContext;
}

function release(capture: Capture | null): void {
  if (!capture) return;
  for (const track of capture.stream?.getTracks() ?? []) track.stop();
  capture.audio.close();
}

function micMessage(err: unknown): string {
  if (err instanceof DOMException) {
    if (err.name === "NotAllowedError") return "Microphone access denied";
    if (err.name === "NotFoundError") return "No microphone found";
    if (err.name === "NotSupportedError" || err.name === "NotReadableError") {
      return `The microphone could not be opened (${err.name})`;
    }
  }
  return err instanceof Error ? err.message : String(err);
}

/** A `settle()` waiting for its `settled`. */
interface PendingSettle {
  /** Its wire message, asked again on a new session after a lost link. */
  message: TranscribeClientMessage;
  resolve: () => void;
  reject: (err: Error) => void;
}

/** A `judge()` waiting for its `judged`. */
interface PendingJudge {
  /** The sample it judges from, in the page's count (`sentRef`). */
  from: number;
  resolve: (complete: number) => void;
  reject: (err: Error) => void;
}

/** Thrown to a `settle()` or `judge()` whose session ended before it was answered. */
export class SpeechSettleAbandonedError extends Error {}

/**
 * One speech-to-text session against the local speech host: `start()` opens
 * the microphone and the session, every settled piece of text is handed to
 * `onFinal`, `stop()` closes the microphone and waits for the last words.
 * `settle()` makes everything said so far final while the session goes on:
 * it resolves once those finals were handed to `onFinal` (rejects with
 * `SpeechSettleAbandonedError` if the session ends first). With a `turn`
 * engine, `judge(from)` asks whether the turn since sample `from` sounds
 * finished (see `onVoice`'s `at`). Nothing is loaded
 * or connected until `start()`.
 *
 * A session lost before it was listening is an error. A listening session
 * whose link dropped with no word from the host (a backend restart: the
 * relay and the host go with it) opens ONE new session on the same
 * microphone, in the open (`listening.reconnecting`): the draft shown is
 * handed to `onFinal` (its words were heard), audio captured meanwhile is
 * held and sent once the new session opens, behind the settles and judges
 * still owed, asked again there in their order (so each answer still goes
 * to its own ask; a judge then hears what the new session has — little or
 * nothing, so its verdict only bounds the wait: the turn is sent either
 * way). A new session lost before it is ready is an
 * error. A link lost while finishing hands the draft to `onFinal` and ends
 * the session.
 */
export function useSpeechSession(opts: {
  engine: string;
  onFinal: (text: string) => void;
  /** A turn engine (`core/engines.ts`): the session can then `judge`. Read at `start()`. */
  turn?: string;
  /**
   * While true, the microphone reaches the host as silence: the session, its
   * clock and its pending words go on (silence settles them), but nothing
   * said meanwhile is heard — a muted mic, or a voice playing that the mic
   * must not take for the user. Read per audio frame.
   */
  muted?: boolean;
  /**
   * Called for each 32 ms of audio the host's voice detector (Silero VAD)
   * heard as speech — a human voice, not rain, keys or music — never while
   * `muted` (the host hears silence then). For a caller that decides a
   * pause ends a turn: the engine's draft trails the voice by a second or
   * two, so a pause in the TEXT is no pause in the speech. `at` is where the
   * chunk starts in the session's audio, in samples — what `judge` takes.
   */
  onVoice?: (at: number) => void;
  /**
   * Called for each captured frame well above the room's floor
   * (`core/voice-gate.ts`), speech or not, never while `muted`: something
   * was heard. A caller tells sound that is not speech from the user's
   * voice by `onVoice` not following it — never sent to the engine as
   * words (only speech reaches it).
   */
  onSound?: (at: number) => void;
  /**
   * Called with each new draft (`partial`), in order with `onFinal` and
   * with what `settle` / `judge` resolve — for a caller whose decision reads
   * the draft (the state's `partial` reaches it a render later, after a
   * `settled` that came behind it).
   */
  onPartial?: (text: string) => void;
}): {
  state: SpeechSessionState;
  start: () => void;
  settle: () => Promise<void>;
  /**
   * The turn engine's verdict on the audio from sample `from` to now: the
   * chance (0–1) the speaker has finished. Only with `turn`.
   */
  judge: (from: number) => Promise<number>;
  stop: () => void;
} {
  const [state, setState] = useState<SpeechSessionState>({ kind: "idle" });
  const optsRef = useLatestRef(opts);
  const captureRef = useRef<Capture | null>(null);
  // Bumped by every start/stop: a microphone granted after its session ended
  // is released at once.
  const generationRef = useRef(0);
  const settlesRef = useRef<PendingSettle[]>([]);
  const judgesRef = useRef<PendingJudge[]>([]);
  // Samples sent this session: the position `onVoice` and `judge` count in,
  // the same count as the host's.
  const sentRef = useRef(0);
  // Where the current host session's first sample is in `sentRef`'s count:
  // the host counts from its own first sample.
  const baseRef = useRef(0);
  // The draft shown, kept in step with the host's messages (the state's
  // reaches a render later).
  const partialRef = useRef("");
  // The current session reached `ready`: a link lost after it reopens.
  const readyRef = useRef(false);
  // A new session is opening: frames and requests wait in `heldRef`.
  const reconnectingRef = useRef(false);
  const heldRef = useRef<(string | ArrayBuffer)[]>([]);
  // Bumped by a reopen: the one-shot socket opens for the new session.
  const [session, setSession] = useState(0);

  /** Sent on the socket, or held while a new session opens. */
  function send(data: string | ArrayBuffer): void {
    const socket = ws.current;
    if (reconnectingRef.current || !socket) {
      heldRef.current.push(data);
      return;
    }
    socket.send(data);
  }

  function judgeMessage(from: number): string {
    const message: TranscribeClientMessage = {
      t: "judge",
      from: Math.max(0, from - baseRef.current),
    };
    return JSON.stringify(message);
  }

  /** The words drafted so far are final: they were heard. */
  function keepDraft(): void {
    const draft = partialRef.current;
    partialRef.current = "";
    if (draft !== "") optsRef.current.onFinal(draft);
  }

  function resetLink(): void {
    readyRef.current = false;
    reconnectingRef.current = false;
    heldRef.current = [];
    partialRef.current = "";
  }

  /** The link dropped while listening: a new session on the same microphone. */
  function reopen(): void {
    keepDraft();
    readyRef.current = false;
    reconnectingRef.current = true;
    baseRef.current = sentRef.current;
    // Asked again ahead of the audio held meanwhile, in their order, so
    // each answer reaches its own ask.
    heldRef.current = [
      ...settlesRef.current.map((s) => JSON.stringify(s.message)),
      ...judgesRef.current.map((j) => judgeMessage(j.from)),
    ];
    setSession((n) => n + 1);
    setState((s) =>
      s.kind === "listening" ? { ...s, partial: "", reconnecting: true } : s,
    );
  }

  function abandonSettles(why: string): void {
    for (const s of settlesRef.current.splice(0)) {
      s.reject(new SpeechSettleAbandonedError(why));
    }
    for (const j of judgesRef.current.splice(0)) {
      j.reject(new SpeechSettleAbandonedError(why));
    }
  }

  /** The session is over on an error: the microphone off, the socket shut. */
  function failSession(error: SpeechErrorKind, message: string): void {
    generationRef.current++;
    release(captureRef.current);
    captureRef.current = null;
    ws.current?.close();
    resetLink();
    abandonSettles(message);
    setState({ kind: "error", error, message });
  }

  const socket = useOneShotWebSocket({
    path: SPEECH_WS_PATH,
    binaryType: "arraybuffer",
    enabled: ACTIVE.has(state.kind),
    session,
    onLost(lost) {
      if (lost.opened && readyRef.current) {
        if (state.kind === "listening") {
          reopen();
          return;
        }
        if (state.kind === "finishing") {
          // The microphone is off: what was drafted is all there is.
          keepDraft();
          resetLink();
          abandonSettles("The speech session's link dropped while finishing.");
          setState({ kind: "idle" });
          return;
        }
      }
      failSession(
        "failed",
        lost.opened
          ? `The speech session ended unexpectedly (close ${lost.code}${lost.reason ? `: ${lost.reason}` : ""}); what was said since the last words shown is lost.`
          : `The speech service could not be reached (close ${lost.code}).`,
      );
    },
    onOpen(socket) {
      const { engine, turn } = optsRef.current;
      const open: SpeechOpen = {
        t: "open",
        protocol: SPEECH_PROTOCOL,
        capability: "transcribe",
        engine,
        ...(turn === undefined ? {} : { turn }),
      };
      socket.send(JSON.stringify(open));
      if (reconnectingRef.current) {
        // A new session: what waited is sent behind its `open`.
        reconnectingRef.current = false;
        for (const data of heldRef.current.splice(0)) socket.send(data);
      }
    },
    onMessage(ev) {
      if (typeof ev.data !== "string") {
        throw new Error("useSpeechSession: the host sent a binary message");
      }
      const msg = TranscribeHostMessageSchema.parse(JSON.parse(ev.data));
      switch (msg.t) {
        case "warming":
          setState((s) => (s.kind === "starting" ? { kind: "warming" } : s));
          break;
        case "ready":
          readyRef.current = true;
          setState((s) =>
            s.kind === "starting" || s.kind === "warming"
              ? { kind: "listening", partial: "", reconnecting: false }
              : s.kind === "listening" && s.reconnecting
                ? { ...s, reconnecting: false }
                : s,
          );
          break;
        case "voice":
          // The host counts from its own first sample.
          optsRef.current.onVoice?.(baseRef.current + msg.at);
          break;
        case "partial":
          partialRef.current = msg.text;
          optsRef.current.onPartial?.(msg.text);
          setState((s) =>
            s.kind === "listening" || s.kind === "finishing"
              ? { ...s, partial: msg.text }
              : s,
          );
          break;
        case "final":
          partialRef.current = "";
          if (msg.text !== "") optsRef.current.onFinal(msg.text);
          setState((s) =>
            s.kind === "listening" || s.kind === "finishing"
              ? { ...s, partial: "" }
              : s,
          );
          break;
        case "settled": {
          const settle = settlesRef.current.shift();
          if (!settle) {
            throw new Error("useSpeechSession: `settled` with no settle asked");
          }
          settle.resolve();
          break;
        }
        case "judged": {
          const judge = judgesRef.current.shift();
          if (!judge) {
            throw new Error("useSpeechSession: `judged` with no judge asked");
          }
          judge.resolve(msg.complete);
          break;
        }
        case "done":
          // The session's last message: the host's close after it is not a
          // loss.
          ws.current?.close();
          resetLink();
          abandonSettles("The session finished before it settled.");
          setState({ kind: "idle" });
          break;
        case "error":
          failSession(msg.kind, msg.message);
          break;
      }
    },
  });
  const ws = socket.kind === "available" ? socket.handle : NO_SOCKET;

  useEffect(
    () => () => {
      generationRef.current++;
      release(captureRef.current);
      captureRef.current = null;
      abandonSettles("The session was unmounted.");
    },
    [],
  );

  async function openMicrophone(
    generation: number,
    capture: Capture,
  ): Promise<void> {
    const stream = await navigator.mediaDevices.getUserMedia({
      audio: {
        channelCount: 1,
        echoCancellation: true,
        noiseSuppression: true,
      },
    });
    if (generation !== generationRef.current) {
      for (const track of stream.getTracks()) track.stop();
      return;
    }
    capture.stream = stream;
    const context = capture.audio.ctx;
    await context.audioWorklet.addModule(captureWorkletUrl());
    if (generation !== generationRef.current) return;
    const encoder = new PcmEncoder(context.sampleRate, SPEECH_SAMPLE_RATE);
    const node = new AudioWorkletNode(context, CAPTURE_PROCESSOR);
    // The room's floor, followed for this capture (the browser's processing
    // moves it within seconds of opening).
    let gate: VoiceGate = NEW_VOICE_GATE;
    node.port.onmessage = (e: MessageEvent<Float32Array>) => {
      if (generation !== generationRef.current) return;
      const pcm = encoder.encode(e.data);
      const step = gateFrame(
        gate,
        frameRms(e.data),
        (e.data.length / context.sampleRate) * 1000,
      );
      gate = step.gate;
      // Silence of the same length, so the host's clock runs on.
      if (optsRef.current.muted) pcm.fill(0);
      else if (step.voice) optsRef.current.onSound?.(sentRef.current);
      if (!reconnectingRef.current && !ws.current) return;
      send(pcm.buffer as ArrayBuffer);
      sentRef.current += pcm.length;
    };
    context.createMediaStreamSource(stream).connect(node);
    // Pulled by the destination so it runs; it writes no output (silence).
    node.connect(context.destination);
  }

  function start(): void {
    if (socket.kind === "unavailable" || ACTIVE.has(state.kind)) return;
    const generation = ++generationRef.current;
    sentRef.current = 0;
    baseRef.current = 0;
    resetLink();
    setState({ kind: "starting" });
    // Built and resumed inside the click: a context made after the
    // microphone prompt would have lost the gesture and stay suspended.
    const capture: Capture = { stream: null, audio: openAudioContext() };
    captureRef.current = capture;
    void capture.audio.requestResume();
    openMicrophone(generation, capture).catch((err: unknown) => {
      if (generation !== generationRef.current) return;
      generationRef.current++;
      release(captureRef.current);
      captureRef.current = null;
      setState({
        kind: "error",
        error: "microphone",
        message: micMessage(err),
      });
    });
  }

  function stop(): void {
    if (!ACTIVE.has(state.kind)) return;
    generationRef.current++;
    release(captureRef.current);
    captureRef.current = null;
    if (state.kind === "starting") {
      // No audio was sent yet: drop the session.
      abandonSettles("The session was stopped before it started.");
      resetLink();
      setState({ kind: "idle" });
      return;
    }
    // While warming, what was said is buffered by the host: still settle it.
    const finish: TranscribeClientMessage = { t: "finish" };
    send(JSON.stringify(finish));
    setState((s) =>
      s.kind === "listening" || s.kind === "warming"
        ? {
            kind: "finishing",
            partial: s.kind === "listening" ? s.partial : "",
          }
        : s,
    );
  }

  function settle(): Promise<void> {
    if (!ACTIVE.has(state.kind) || state.kind === "finishing") {
      return Promise.reject(
        new SpeechSettleAbandonedError(`No session to settle (${state.kind}).`),
      );
    }
    if (!ws.current && !reconnectingRef.current)
      throw new Error("useSpeechSession: an active session has no socket");
    const message: TranscribeClientMessage = { t: "settle" };
    send(JSON.stringify(message));
    return new Promise((resolve, reject) => {
      settlesRef.current.push({ message, resolve, reject });
    });
  }

  function judge(from: number): Promise<number> {
    if (optsRef.current.turn === undefined)
      throw new Error("useSpeechSession: `judge` needs a `turn` engine");
    if (!ACTIVE.has(state.kind) || state.kind === "finishing") {
      return Promise.reject(
        new SpeechSettleAbandonedError(`No session to judge (${state.kind}).`),
      );
    }
    if (!ws.current && !reconnectingRef.current)
      throw new Error("useSpeechSession: an active session has no socket");
    const start = Math.round(from);
    if (start < 0 || start > sentRef.current)
      throw new Error(
        `useSpeechSession: judge from sample ${start}, outside the ${sentRef.current} sent`,
      );
    send(judgeMessage(start));
    return new Promise((resolve, reject) => {
      judgesRef.current.push({ from: start, resolve, reject });
    });
  }

  return {
    state: socket.kind === "unavailable" ? UNAVAILABLE : state,
    start,
    settle,
    judge,
    stop,
  };
}
