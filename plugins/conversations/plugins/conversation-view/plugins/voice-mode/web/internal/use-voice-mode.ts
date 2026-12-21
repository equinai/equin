import { useEffect, useMemo, useRef, useState } from "react";
import type { PartialMessage } from "@plugins/conversations/core";
import {
  setReadAloud,
  type ReadAloudMark,
  type ReadAloudSeek,
} from "@plugins/conversations/plugins/conversation-view/plugins/jsonl-viewer/plugins/assistant-text/web";
import {
  PHONON_EN_DEFAULT_VOICE,
  speakableSentences,
  type SpeechPace,
  type SpeechVoice,
} from "@plugins/media/plugins/speech/core";
import {
  usePreferredPace,
  usePreferredVoice,
  useSpeakSession,
  useSpeechSetup,
  type SpeakSessionState,
  type SpeechSetup,
} from "@plugins/media/plugins/speech/web";
import { clientLog } from "@plugins/primitives/plugins/log-channels/web";
import {
  useEventCallback,
  useLatestRef,
} from "@plugins/primitives/plugins/latest-ref/web";
import {
  passReading,
  questionSentences,
  readStep,
  spokenPart,
  startReading,
  type SpokenQuestion,
  type LostTail,
  type ReaderState,
  type ReadingMessage,
  type Utterance,
} from "../../core";
import {
  useVoiceListening,
  type CutIn,
  type HeardTurn,
  type VoiceListening,
} from "./use-voice-listening";
import { saidQuestionsOf } from "./voice-mode-store";
import {
  releaseVoiceFloor,
  takeVoiceFloor,
  useFloorTakenFrom,
} from "./voice-floor";

/**
 * The streamed reply as voice mode sees it: not known yet, a value (null when
 * no message is being written), or no computer behind the page to stream it.
 */
export type VoiceFeed =
  | { kind: "loading" }
  | { kind: "ready"; value: PartialMessage | null }
  /** The stream of the reply failed: nothing more is read until it is back. */
  | { kind: "error"; message: string }
  | { kind: "unavailable" };

/** A sentence handed to the voice, and what became of it. */
interface SaidSentence extends Utterance {
  /** The speak session's id for it. */
  id: string;
  /**
   * `skipped`: passed over by a jump in the reply — never played, but the
   * voice is past it (drawn as heard, counted in how far it was heard).
   */
  fate: "queued" | "heard" | "dropped" | "skipped";
}

/** Before it: what the voice is past in a reply (played, or jumped over). */
function isPast(s: SaidSentence): boolean {
  return s.fate === "heard" || s.fate === "skipped";
}

/** An open AskUserQuestion call, to be said once. */
export interface OpenQuestion {
  toolUseId: string;
  questions: readonly SpokenQuestion[];
}

/** A reply the user cut in on: where, per text block, the voice was. */
interface Interrupted {
  messageId: string;
  /** The text block the voice was in, and the words of it heard. */
  block: number;
  heard: string;
  /** The reply's text blocks as the reader had them. */
  blocks: readonly { index: number; text: string }[];
}

/** A spoken turn as voice mode hands it to be sent. */
export interface SpokenTurn extends HeardTurn {
  /**
   * The words heard of the reply the user cut in on before this turn
   * (`heardUpTo`, core), or null when nothing was cut.
   */
  cut: { heard: string } | null;
}

/** What voice mode is doing, for its surface. */
export interface VoiceMode {
  voice: SpeechVoice;
  pickVoice: (id: string) => void;
  /** The pace replies are played at (the setting; 1 until it is known). */
  pace: SpeechPace;
  /** Makes `pace` the setting: heard from the next sentence on. */
  pickPace: (pace: SpeechPace) => void;
  /** Both engines' setup: the voice's, then the ear's (the first not ready). */
  setup: SpeechSetup;
  /** The voice's own setup and the ear's, for the setup rows. */
  setups: { voice: SpeechSetup; ear: SpeechSetup };
  install: () => void;
  session: SpeakSessionState;
  /** The microphone: the user's turns, heard and sent. */
  listening: VoiceListening;
  /** Start the voice and the microphone — inside a press. */
  begin: () => void;
  /** A reply's rest was lost since the voice last spoke: it stays on screen unread. */
  lostSinceSpoken: boolean;
  /**
   * Read one agent message aloud from its start, whether voice mode is on or
   * not (the microphone is not opened for it) — call it in the press. Before
   * the voice is set up, the press sets it up and the message is read once
   * it is.
   */
  play: (message: { messageId: string; text: string }) => void;
  /** Silence the message read on demand. */
  stopPlaying: () => void;
  /**
   * The text read on demand (one text block of `messageId`), or waiting for
   * the voice to be set up.
   */
  playing: { messageId: string; text: string; waiting: boolean } | null;
  /**
   * Something is still to be heard: a sentence plays or waits, the reply
   * read still streams, or a message waits to be read. A session the user
   * left lives while this holds (`VoiceModeSessions`).
   */
  busy: boolean;
  /** Silence the voice and drop what it had left to say (the away voice's Stop). */
  silence: () => void;
}

/** Log channel for voice mode's timings (`~/.equin/worktrees/<wt>/logs/voice-mode.jsonl`). */
const LOG = "voice-mode";

/** The language replies are read in (the only one the catalogue speaks today). */
export const REPLY_LANGUAGE = "en";

const OPEN = new Set<SpeakSessionState["kind"]>([
  "starting",
  "warming",
  "ready",
]);

/**
 * Voice mode for one conversation: while `on`, every reply the main agent
 * writes from now on is said sentence by sentence as it streams (`readStep`),
 * and the transcript is told how far each was heard (`setReadAloud`: the words
 * not said yet faint, a lost tail marked "Not read aloud").
 *
 * The reader runs while the voice is open: turning on (or restarting after
 * an error) takes the value on screen at that moment as already read.
 */
export function useVoiceMode({
  conversationId,
  on,
  viewed = true,
  deferred = false,
  feed,
  questions,
  onTurn,
}: {
  conversationId: string;
  on: boolean;
  /**
   * The user sees the conversation. Left (false): the microphone is closed,
   * the voice finishes the reply it is saying — sentences not written yet
   * included — and says nothing else (`readStep`'s `newMessages: false`); a
   * message read on demand is finished too. It never takes the voice from
   * another conversation (`voice-floor.ts`).
   */
  viewed?: boolean;
  /** Another ear still hears the user (a conversation started by voice): see `useVoiceListening`. */
  deferred?: boolean;
  feed: VoiceFeed;
  /** The agent's open questions (null: not known yet). Each is said once. */
  questions: readonly OpenQuestion[] | null;
  /** A turn the user spoke is over: send it (with the voice it will be answered in). */
  onTurn: (turn: SpokenTurn, voice: SpeechVoice) => void;
}): VoiceMode {
  // The user's voice (a setting, so it holds across reloads and tabs). Not
  // known yet → its setup is loading, so no session opens: the default stands
  // in only for the engine and language the setup panel reads.
  const preferred = usePreferredVoice(REPLY_LANGUAGE);
  const voice =
    preferred.kind === "ready" ? preferred.voice : PHONON_EN_DEFAULT_VOICE;
  const voiceId = voice.id;
  const speechSetup = useSpeechSetup(voice.engine);
  // The pace: a setting too. Not known yet → no session opens (as for the
  // voice), so the stand-in 1 is never heard.
  const preferredPace = usePreferredPace();
  const pace = preferredPace.kind === "ready" ? preferredPace.pace : 1;
  const voiceSetup: { setup: SpeechSetup; install: () => void } = {
    setup:
      preferred.kind === "ready" && preferredPace.kind === "ready"
        ? speechSetup.setup
        : { kind: "loading" },
    install: speechSetup.install,
  };
  const [said, setSaid] = useState<readonly SaidSentence[]>([]);
  /**
   * The message last read — kept after its stream ends, while the voice
   * still says what it was handed of it. `cut`: its tail never came.
   */
  const [reading, setReading] = useState<ReadingMessage | null>(null);
  const [cut, setCut] = useState<LostTail | null>(null);
  /** Older cut messages, drawn whole with their note. */
  const [lost, setLost] = useState<readonly LostTail[]>([]);
  const [lostSinceSpoken, setLostSinceSpoken] = useState(false);
  /** The reply the user last cut in on, marked "heard to here". */
  const [interrupted, setInterrupted] = useState<Interrupted | null>(null);
  /** When each sentence was handed to the voice, for its latency. */
  const saidAtRef = useRef(new Map<string, number>());
  /**
   * The message read on demand (`play`), from the press until nothing of it
   * is left to hear. Voice mode's reader leaves it alone; a new reply it
   * starts reading takes the voice from it.
   */
  const [onDemandAsked, setOnDemand] = useState<string | null>(null);
  /** A press made before the voice was set up: played once it is. */
  const [pendingPlay, setPendingPlay] = useState<{
    messageId: string;
    text: string;
  } | null>(null);
  /** The first sentence of a play or a jump, and when it was asked: its latency is logged. */
  const askedRef = useRef(new Map<string, { what: string; at: number }>());
  /** Ids for the sentences a jump passes over (never handed to the voice). */
  const skipIdRef = useRef(0);

  const speak = useSpeakSession({
    voice: voiceId,
    pace,
    onStarted(sentence, inMs) {
      setLostSinceSpoken(false);
      const asked = askedRef.current.get(sentence.id);
      if (asked) {
        askedRef.current.delete(sentence.id);
        clientLog(
          LOG,
          `${conversationId} ${asked.what}: heard ${Math.round(performance.now() + inMs - asked.at)} ms after the press`,
        );
      }
      const at = saidAtRef.current.get(sentence.id);
      if (at !== undefined) {
        const ms = Math.round(performance.now() + inMs - at);
        clientLog(
          LOG,
          `${conversationId} sentence ${sentence.id} heard ${ms} ms after it was handed to the voice (its queue included): ${JSON.stringify(sentence.text.slice(0, 60))}`,
        );
      }
    },
    onPlayed(sentence) {
      saidAtRef.current.delete(sentence.id);
      setSaid((all) =>
        all.map((s) => (s.id === sentence.id ? { ...s, fate: "heard" } : s)),
      );
    },
  });
  const speakRef = useLatestRef(speak);
  const open = OPEN.has(speak.state.kind);
  // Read on demand until nothing of it is left to hear (played, dropped, or
  // the session closed under it).
  const onDemand =
    onDemandAsked !== null &&
    open &&
    said.some((x) => x.messageId === onDemandAsked && x.fate === "queued")
      ? onDemandAsked
      : null;
  const onDemandRef = useLatestRef(onDemand);

  // ── The ear ────────────────────────────────────────────────────────────
  // The microphone stays open while the voice plays: words heard over it are
  // judged (`bargeIn`), and the user's cut in. The voice counts as playing
  // while a sentence plays or waits, and while the reply read still streams
  // (the gap before its next sentence is not the end of it).
  const readingOpen =
    reading !== null &&
    interrupted?.messageId !== reading.messageId &&
    cut?.messageId !== reading.messageId &&
    reading.blocks.some((b) => !b.closed);
  const audible =
    (speak.state.kind === "ready" || speak.state.kind === "ending") &&
    (speak.state.now !== null || speak.state.waiting.length > 0);
  const voicing = audible || (open && readingOpen);
  const sentAtRef = useRef<number | null>(null);
  const firstTokenLoggedRef = useRef(false);
  /** The reply last cut in on, for the next turn's note. */
  const cutForTurnRef = useRef<{ heard: string } | null>(null);
  const saidRef = useLatestRef(said);
  const listening = useVoiceListening({
    on,
    away: !viewed,
    deferred,
    voicing,
    audible,
    spoken: () => {
      const s = speakRef.current.state;
      const playing =
        s.kind === "ready" || s.kind === "ending"
          ? [...(s.now ? [s.now.text] : []), ...s.waiting.map((w) => w.text)]
          : [];
      // The echo arrives late: the last sentences heard count too.
      const heard = saidRef.current
        .filter((x) => x.fate === "heard")
        .slice(-3)
        .map((x) => x.text);
      return [...heard, ...playing];
    },
    onTurn(turn) {
      const now = performance.now();
      sentAtRef.current = now;
      firstTokenLoggedRef.current = false;
      clientLog(
        LOG,
        `${conversationId} turn sent ${Math.round(now - turn.voiceEndedAt)} ms after the voice was last heard (${turn.text.length} chars)`,
      );
      const cutBefore = cutForTurnRef.current;
      cutForTurnRef.current = null;
      onTurn({ ...turn, cut: cutBefore }, voice);
    },
    // A turn dropped (echo, no voice): the cut it followed is not carried
    // into a later, unrelated turn.
    onDropped: () => {
      cutForTurnRef.current = null;
    },
    onCut: (cutIn) => cutInRef.current(cutIn),
    onDuck: (down) => speakRef.current.duck(down),
  });
  const setup = combineSetup(voiceSetup.setup, listening.setup);
  const install = (): void => {
    if (voiceSetup.setup.kind !== "ready") voiceSetup.install();
    if (listening.setup.kind !== "ready") listening.install();
  };
  const ready = setup.kind === "ready";

  const begin = (): void => {
    if (!ready) return;
    speak.start();
    listening.begin();
  };

  // Ready once the voice is set up (or again after a voice switch): the press
  // that turned voice mode on may have come before the download finished.
  // Sticky activation lets the page play by then. A voice just picked here
  // introduces itself, so the pick is heard at once.
  const introRef = useRef<string | null>(null);
  useEffect(() => {
    if (!(on && viewed && ready && speak.state.kind === "idle")) return;
    speakRef.current.start();
    if (introRef.current === voice.id) {
      introRef.current = null;
      speakRef.current.say(`Hi, I'm ${voice.label}.`);
    }
  }, [on, viewed, ready, speak.state.kind, speakRef, voice]);

  // Off: silence at once, then close the session.
  useEffect(() => {
    if (on) return;
    const s = speakRef.current;
    if (!OPEN.has(s.state.kind)) return;
    s.stop();
    s.end();
  }, [on, speakRef]);

  /** Silence what plays and drop what waits: none of it will be heard. */
  const dropQueued = (): void => {
    const stopped = speak.stop();
    const gone = new Set([
      ...(stopped.cut ? [stopped.cut.id] : []),
      ...stopped.dropped.map((s) => s.id),
    ]);
    setSaid((all) =>
      all.map((s) => (gone.has(s.id) ? { ...s, fate: "dropped" } : s)),
    );
  };

  const dropQueuedRef = useLatestRef(dropQueued);

  // A dropped link (the backend restarted) reopens the voice and the
  // microphone on their own (`media/speech`): logged with how long each took
  // to be usable again, so a restart is measured, never silent.
  const voiceReconnecting =
    (speak.state.kind === "ready" || speak.state.kind === "ending") &&
    speak.state.reconnecting;
  const earReconnecting =
    listening.session.kind === "listening" && listening.session.reconnecting;
  useReconnectLog(
    conversationId,
    "voice",
    voiceReconnecting,
    speak.state.kind === "ready" || speak.state.kind === "ending"
      ? "usable"
      : speak.state.kind === "error"
        ? "failed"
        : "ended",
  );
  useReconnectLog(
    conversationId,
    "microphone",
    earReconnecting,
    listening.session.kind === "listening"
      ? "usable"
      : listening.session.kind === "error"
        ? "failed"
        : "ended",
  );

  // ── The reader ─────────────────────────────────────────────────────────
  const value = feed.kind === "ready" ? feed.value : undefined;
  const readerRef = useRef<ReaderState | null>(null);
  const readingIdRef = useLatestRef(reading?.messageId ?? null);
  const cutRef = useLatestRef(cut);
  const reads = on && open;
  const viewedRef = useLatestRef(viewed);

  /**
   * Another conversation took the voice (`voice-floor.ts`), or this one,
   * left, may not take it: silenced, and nothing more of what it was saying
   * is said — the reply read and a message read on demand alike.
   */
  const yieldFloor = (why: string): void => {
    dropQueued();
    if (readerRef.current) readerRef.current = passReading(readerRef.current);
    setSaid([]);
    setReading(null);
    setCut(null);
    setOnDemand(null);
    setPendingPlay(null);
    clientLog(LOG, `${conversationId} voice silenced: ${why}`);
  };
  const yieldFloorRef = useLatestRef(() =>
    yieldFloor("another conversation is speaking (this one was left)"),
  );
  useEffect(() => {
    if (!reads) {
      readerRef.current = null;
      return;
    }
    // Not known yet: the reply on screen cannot be told from a new one.
    if (value === undefined) return;
    if (readerRef.current === null) {
      readerRef.current = startReading(value);
      // A message read on demand keeps the voice (and its marks).
      if (onDemandRef.current === null) setReading(null);
      return;
    }
    const step = readStep(readerRef.current, value, {
      newMessages: viewedRef.current,
    });
    readerRef.current = step.state;
    const sentAt = sentAtRef.current;
    if (
      sentAt !== null &&
      !firstTokenLoggedRef.current &&
      step.state.reading !== null &&
      step.state.reading.messageId !== readingIdRef.current
    ) {
      firstTokenLoggedRef.current = true;
      clientLog(
        LOG,
        `${conversationId} first token of the reply ${Math.round(performance.now() - sentAt)} ms after the turn was sent`,
      );
    }
    const nextReading = step.state.reading;
    if (
      nextReading !== null &&
      nextReading.messageId !== readingIdRef.current
    ) {
      // A new reply takes the voice from a message read on demand.
      if (onDemandRef.current !== null) {
        dropQueuedRef.current();
        setOnDemand(null);
        clientLog(
          LOG,
          `${conversationId} a new reply took the voice from ${onDemandRef.current}`,
        );
      }
      // Another message is read: the ones cut before it keep their note.
      const gone = [cutRef.current, step.lost].filter(
        (t): t is LostTail => t !== null,
      );
      if (gone.length > 0) setLost((all) => [...all, ...gone]);
      setCut(null);
    } else if (step.lost) {
      // Kept as the message read while the voice says what it was handed.
      setCut(step.lost);
    }
    if (nextReading !== null) setReading(nextReading);
    if (step.lost) {
      setLostSinceSpoken(true);
      clientLog(
        LOG,
        `${conversationId} lost the tail of ${step.lost.messageId}`,
      );
    }
    if (step.say.length === 0) return;
    if (!takeVoiceFloor(conversationId, { away: !viewedRef.current })) {
      yieldFloorRef.current();
      return;
    }
    const next: SaidSentence[] = [];
    for (const u of step.say) {
      const id = speakRef.current.say(u.text);
      saidAtRef.current.set(id, performance.now());
      next.push({ ...u, id, fate: "queued" });
    }
    const messageId = step.state.reading?.messageId;
    // Only the message being read is kept: the transcript marks are its.
    setSaid((all) => [
      ...all.filter((s) => s.messageId === messageId),
      ...next,
    ]);
  }, [
    reads,
    value,
    conversationId,
    speakRef,
    readingIdRef,
    cutRef,
    onDemandRef,
    dropQueuedRef,
    viewedRef,
    yieldFloorRef,
  ]);

  // ── The agent's questions ──────────────────────────────────────────────
  // Each open question said once while the voice reads: the question, then
  // its options. A spoken answer is a turn like any other.
  // Page state per conversation: a session let go and mounted again (the
  // user came back) never says a question twice.
  const saidQuestionsRef = useRef(saidQuestionsOf(conversationId));
  useEffect(() => {
    // Left: not said now (said on coming back if it is still open).
    if (!reads || !viewed || questions === null) return;
    for (const q of questions) {
      if (saidQuestionsRef.current.has(q.toolUseId)) continue;
      saidQuestionsRef.current.add(q.toolUseId);
      for (const sentence of questionSentences(q.questions)) {
        const id = speakRef.current.say(sentence);
        saidAtRef.current.set(id, performance.now());
      }
      clientLog(LOG, `${conversationId} said the question ${q.toolUseId}`);
    }
  }, [reads, viewed, questions, conversationId, speakRef]);

  // Leaving voice mode forgets what was read (adjusted while rendering, the
  // render that sees `on` turn false).
  const [wasOn, setWasOn] = useState(on);
  if (wasOn !== on) {
    setWasOn(on);
    if (!on) {
      setSaid([]);
      setReading(null);
      setCut(null);
      setLost([]);
      setLostSinceSpoken(false);
      setInterrupted(null);
      setOnDemand(null);
      setPendingPlay(null);
    }
  }

  // The voice changed (picked here, in Settings or in another tab): a new
  // session in the new voice — the start effect opens it once this one has
  // closed, and its reader starts afresh.
  const sessionVoiceRef = useRef(voiceId);
  useEffect(() => {
    if (sessionVoiceRef.current === voiceId) return;
    sessionVoiceRef.current = voiceId;
    const s = speakRef.current;
    if (!OPEN.has(s.state.kind)) return;
    dropQueuedRef.current();
    s.end();
  }, [voiceId, speakRef, dropQueuedRef]);

  /**
   * The user talked over the voice: silence it, never say the rest of that
   * reply, and remember how far it was heard — for the transcript's mark
   * and the next turn's note.
   */
  const cutIn = (event: CutIn): void => {
    // The sentence playing, as its length and pace stood: what was heard of
    // it is the share of it played.
    const playing =
      speak.state.kind === "ready" || speak.state.kind === "ending"
        ? speak.state.now
        : null;
    const stopped = speak.stop();
    const silencedAt = performance.now();
    clientLog(
      LOG,
      `${conversationId} cut in${event.stop ? " (stop)" : ""}: voice silenced ${Math.round(silencedAt - event.voiceAt)} ms after the user's first voiced frame — ${JSON.stringify(event.text.slice(0, 60))}`,
    );
    const gone = new Set([
      ...(stopped.cut ? [stopped.cut.id] : []),
      ...stopped.dropped.map((x) => x.id),
    ]);
    setSaid((all) =>
      all.map((x) => (gone.has(x.id) ? { ...x, fate: "dropped" } : x)),
    );
    if (readerRef.current) readerRef.current = passReading(readerRef.current);
    const message = reading;
    if (!message) {
      cutForTurnRef.current = null;
      return;
    }
    // What was heard of it: the sentences played whole, then the share of
    // the one cut.
    const mine = said.filter((x) => x.messageId === message.messageId);
    const cutSentence = stopped.cut
      ? mine.find((x) => x.id === stopped.cut!.id)
      : undefined;
    // A sentence of the reply's — a question said is not part of it.
    const partOfCut =
      stopped.cut && cutSentence
        ? spokenPart({
            text: stopped.cut.text,
            playedMs: stopped.cut.playedMs,
            durationMs:
              playing?.id === stopped.cut.id ? playing.durationMs : null,
            pace: playing?.id === stopped.cut.id ? playing.pace : 1,
          })
        : "";
    const lastHeard = [...mine].reverse().find(isPast);
    const block =
      cutSentence?.block ?? lastHeard?.block ?? message.blocks[0]?.index ?? 0;
    const heardInBlock = [
      ...mine.filter((x) => x.block === block && isPast(x)).map((x) => x.text),
      ...(partOfCut ? [partOfCut] : []),
    ].join(" ");
    const heardWhole = [
      ...mine.filter(isPast).map((x) => x.text),
      ...(partOfCut ? [partOfCut] : []),
    ].join(" ");
    cutForTurnRef.current = { heard: heardWhole };
    setInterrupted({
      messageId: message.messageId,
      block,
      heard: heardInBlock,
      blocks: message.blocks.map((b) => ({ index: b.index, text: b.text })),
    });
  };
  const cutInRef = useLatestRef(cutIn);

  // ── Reading a message on demand ────────────────────────────────────────
  /**
   * Read `message` from its start: whatever the voice says now is dropped,
   * and voice mode's reader never takes up again the reply it was reading
   * (the user chose this one). The voice opens here when it is closed —
   * inside the press, with no microphone.
   */
  const startPlaying = (message: { messageId: string; text: string }): void => {
    const { messageId, text } = message;
    setPendingPlay(null);
    const sentences = speakableSentences(text, { closed: true });
    if (sentences.length === 0)
      throw new Error(`voice mode: ${messageId} has nothing to read aloud`);
    if (speak.state.kind === "unavailable")
      throw new Error("voice mode: no speech host behind this page");
    if (OPEN.has(speak.state.kind)) dropQueued();
    else speak.start();
    if (readerRef.current) readerRef.current = passReading(readerRef.current);
    if (interrupted?.messageId === messageId) setInterrupted(null);
    // The message read before keeps its note if its tail was lost.
    if (cut && cut.messageId !== messageId) setLost((all) => [...all, cut]);
    setCut(null);
    setLost((all) => all.filter((t) => t.messageId !== messageId));
    const at = performance.now();
    const next = sentences.map((sentence): SaidSentence => {
      const id = speak.say(sentence);
      saidAtRef.current.set(id, at);
      return { messageId, block: 0, text: sentence, id, fate: "queued" };
    });
    askedRef.current.set(next[0]!.id, { what: `play ${messageId}`, at });
    // One text block, matched to its transcript row by its text.
    setReading({
      messageId,
      blocks: [{ index: 0, text, said: sentences.length, closed: true }],
    });
    setSaid(next);
    setOnDemand(messageId);
  };
  const startPlayingRef = useLatestRef(startPlaying);

  const play = (message: { messageId: string; text: string }): void => {
    if (voiceSetup.setup.kind === "ready" && speak.state.kind !== "ending") {
      startPlaying(message);
      return;
    }
    // Set up first (the press is the opt-in), or the voice is still closing.
    setPendingPlay(message);
    if (voiceSetup.setup.kind === "absent") voiceSetup.install();
  };

  // A press made while the voice was being set up (or closing): read now —
  // the page's sticky activation lets it play.
  const setupKind = voiceSetup.setup.kind;
  useEffect(() => {
    if (pendingPlay === null || setupKind !== "ready") return;
    if (speak.state.kind === "ending") return;
    startPlayingRef.current(pendingPlay);
  }, [pendingPlay, setupKind, speak.state.kind, startPlayingRef]);

  const stopPlaying = (): void => {
    setPendingPlay(null);
    setOnDemand(null);
    if (onDemand === null) return;
    dropQueued();
    // Dropped even where the session could not say so (an error closed it).
    setSaid((all) =>
      all.map((x) => (x.fate === "queued" ? { ...x, fate: "dropped" } : x)),
    );
  };

  const sessionOpen = open;

  // Voice mode off: the voice opened only to read a message closes after it.
  useEffect(() => {
    if (on || onDemand !== null || pendingPlay !== null) return;
    if (speak.state.kind !== "ready") return;
    speakRef.current.end();
  }, [on, onDemand, pendingPlay, speak.state.kind, speakRef]);

  /**
   * A click in the message being read: the voice goes on from sentence
   * `index` of text block `block` — earlier or later. The sentences before
   * the point count as passed (drawn heard), the rest are said again in
   * order; a reply still streaming keeps adding its new sentences after them.
   */
  const seek = (messageId: string, block: number, index: number): void => {
    if (!sessionOpen) return;
    const message = reading;
    if (!message || message.messageId !== messageId) return;
    const at = performance.now();
    const stopped = speak.stop();
    const next: SaidSentence[] = [];
    let first: string | null = null;
    for (const b of message.blocks) {
      const sentences = speakableSentences(b.text, { closed: b.closed }).slice(
        0,
        b.said,
      );
      sentences.forEach((text, i) => {
        if (b.index < block || (b.index === block && i < index)) {
          const id = `skip-${++skipIdRef.current}`;
          next.push({ messageId, block: b.index, text, id, fate: "skipped" });
          return;
        }
        const id = speak.say(text);
        saidAtRef.current.set(id, at);
        first = first ?? id;
        next.push({ messageId, block: b.index, text, id, fate: "queued" });
      });
    }
    // What else the voice held (an open question's sentences, said after the
    // reply) is not the message's: said again after it, never lost to a jump.
    const ofMessage = new Set(said.map((s) => s.id));
    for (const other of [
      ...(stopped.cut ? [stopped.cut] : []),
      ...stopped.dropped,
    ]) {
      if (ofMessage.has(other.id)) continue;
      saidAtRef.current.set(speak.say(other.text), at);
    }
    if (first !== null)
      askedRef.current.set(first, {
        what: `jump in ${messageId} to sentence ${index} of block ${block}`,
        at,
      });
    // `said` holds only the message being read: this is all of it.
    setSaid(next);
  };
  const seekTo = useEventCallback(seek);

  const pickVoice = (id: string): void => {
    if (id === voiceId || preferred.kind !== "ready") return;
    introRef.current = id;
    preferred.pick(id);
  };

  // ── The transcript's marks ─────────────────────────────────────────────
  const now = speak.state.kind === "ready" ? speak.state.now : null;
  const interruptedId = interrupted?.messageId ?? null;
  const marks = useMemo(
    () =>
      // A reply cut in on keeps its own marks (below).
      reading !== null && reading.messageId === interruptedId
        ? null
        : readingMarks(reading, cut, said, now, sessionOpen ? seekTo : null),
    [reading, cut, said, now, interruptedId, sessionOpen, seekTo],
  );
  useEffect(() => {
    if (marks) setReadAloud(conversationId, marks.messageId, marks.marks);
  }, [conversationId, marks]);
  // Cleared when the message read moves on or is heard whole — not between
  // two marks of the same message, which would draw it whole for a frame.
  const markedId = marks?.messageId ?? null;
  useEffect(() => {
    if (markedId === null) return;
    return () => setReadAloud(conversationId, markedId, null);
  }, [conversationId, markedId]);
  // The reply cut in on: "heard to here", kept while voice mode is on.
  useEffect(() => {
    if (!interrupted) return;
    const { messageId, marks: cutMarks } = interruptedMarks(interrupted);
    setReadAloud(conversationId, messageId, cutMarks);
    return () => setReadAloud(conversationId, messageId, null);
  }, [conversationId, interrupted]);
  useEffect(() => {
    const ids = [...new Set(lost.map((t) => t.messageId))];
    for (const id of ids) {
      setReadAloud(
        conversationId,
        id,
        lost
          .filter((t) => t.messageId === id)
          .flatMap((t) =>
            t.blocks.map((b): ReadAloudMark => ({
              text: b.text,
              heard: "",
              state: "unread",
            })),
          ),
      );
    }
    return () => {
      for (const id of ids) setReadAloud(conversationId, id, null);
    };
  }, [conversationId, lost]);

  // ── One voice in the page ──────────────────────────────────────────────
  // Something is still to be heard — only while the voice can say it: a
  // session that failed (or a reply stream that did) is not busy forever.
  const busy =
    audible ||
    (open && said.some((x) => x.fate === "queued")) ||
    (open && readingOpen && feed.kind === "ready") ||
    (pendingPlay !== null &&
      voiceSetup.setup.kind !== "failed" &&
      voiceSetup.setup.kind !== "unavailable");
  // Busy: hold the floor (viewed: always; left: only a free one). Quiet:
  // let it go.
  useEffect(() => {
    if (!busy) releaseVoiceFloor(conversationId);
    else takeVoiceFloor(conversationId, { away: !viewed });
  }, [busy, viewed, conversationId]);
  const floorTaken = useFloorTakenFrom(conversationId, { away: !viewed });
  const yieldRef = useLatestRef(yieldFloor);
  useEffect(() => {
    if (floorTaken && busy)
      yieldRef.current("another conversation's voice took the floor");
  }, [floorTaken, busy, yieldRef]);
  useEffect(() => () => releaseVoiceFloor(conversationId), [conversationId]);

  return {
    voice,
    pickVoice,
    pace,
    pickPace: (next) => {
      if (preferredPace.kind === "ready" && next !== pace) {
        preferredPace.pick(next);
      }
    },
    setup,
    setups: { voice: voiceSetup.setup, ear: listening.setup },
    install,
    session: speak.state,
    listening,
    begin,
    lostSinceSpoken,
    play,
    stopPlaying,
    playing:
      pendingPlay !== null
        ? { ...pendingPlay, waiting: true }
        : onDemand !== null && reading?.messageId === onDemand
          ? {
              messageId: onDemand,
              text: reading.blocks[0]?.text ?? "",
              waiting: false,
            }
          : null,
    busy,
    silence: () => yieldFloor("stopped by the user"),
  };
}

/**
 * The marks of the message being read: per text block, the words heard so
 * far (sentences played, plus the share of the one playing). Null once there
 * is nothing left to hear of it — every block closed and every sentence
 * heard or dropped: it is then drawn whole.
 */
function readingMarks(
  reading: ReadingMessage | null,
  cut: LostTail | null,
  said: readonly SaidSentence[],
  now: {
    id: string;
    text: string;
    playedMs: number;
    durationMs: number | null;
    pace: number;
  } | null,
  /** Move the voice in the message (null: it cannot move now). */
  seekTo: ((messageId: string, block: number, index: number) => void) | null,
): { messageId: string; marks: readonly ReadAloudMark[] } | null {
  if (!reading) return null;
  const mine = said.filter((s) => s.messageId === reading.messageId);
  const pending = mine.some((s) => s.fate === "queued");
  const tail = cut?.messageId === reading.messageId ? cut : null;
  // Cut, and nothing of it left to hear: its rest is told, not drawn faint.
  if (tail && !pending) {
    return {
      messageId: reading.messageId,
      marks: tail.blocks.map((b): ReadAloudMark => ({
        text: b.text,
        heard: "",
        state: "unread",
      })),
    };
  }
  const open = !tail && reading.blocks.some((b) => !b.closed);
  if (!pending && !open) return null;
  const marks = reading.blocks.map((block): ReadAloudMark => {
    const words: string[] = [];
    for (const s of mine) {
      if (s.block !== block.index) continue;
      if (isPast(s)) words.push(s.text);
      else if (now && s.id === now.id) words.push(spokenPart(now));
    }
    const seek: ReadAloudSeek | undefined = seekTo
      ? {
          sentences: speakableSentences(block.text, {
            closed: block.closed,
          }).slice(0, block.said),
          to: (index) => seekTo(reading.messageId, block.index, index),
        }
      : undefined;
    return {
      text: block.text,
      heard: words.join(" "),
      state: "reading",
      ...(seek ? { seek } : {}),
    };
  });
  return { messageId: reading.messageId, marks };
}

/**
 * The marks of a reply the user cut in on: its blocks before the cut drawn
 * whole (heard), the cut block bright up to "heard to here", the rest faint.
 */
function interruptedMarks(cutIn: Interrupted): {
  messageId: string;
  marks: readonly ReadAloudMark[];
} {
  const marks = cutIn.blocks.flatMap((b): ReadAloudMark[] => {
    if (b.index < cutIn.block) return [];
    if (b.index === cutIn.block)
      return [{ text: b.text, heard: cutIn.heard, state: "cut" }];
    return [{ text: b.text, heard: "", state: "unheard" }];
  });
  return { messageId: cutIn.messageId, marks };
}

/** The setup voice mode waits on: the first of the two engines not ready. */
export function combineSetup(
  voice: SpeechSetup,
  ear: SpeechSetup,
): SpeechSetup {
  const order: SpeechSetup["kind"][] = [
    "failed",
    "unavailable",
    "installing",
    "absent",
    "loading",
  ];
  for (const kind of order) {
    if (voice.kind === kind) return voice;
    if (ear.kind === kind) return ear;
  }
  return voice;
}

/**
 * Logs a part's reconnect: when its link dropped, and how long until it was
 * usable again (or that it never was — the part's own error then says why).
 */
function useReconnectLog(
  conversationId: string,
  part: "voice" | "microphone",
  reconnecting: boolean,
  /** Where the part is once it no longer reconnects. */
  outcome: "usable" | "failed" | "ended",
): void {
  const sinceRef = useRef<number | null>(null);
  useEffect(() => {
    if (reconnecting) {
      sinceRef.current = performance.now();
      clientLog(
        LOG,
        `${conversationId} ${part} link dropped: opening a new session`,
      );
      return;
    }
    const since = sinceRef.current;
    if (since === null) return;
    sinceRef.current = null;
    const ms = Math.round(performance.now() - since);
    clientLog(
      LOG,
      outcome === "usable"
        ? `${conversationId} ${part} reconnected: usable again ${ms} ms after its link dropped`
        : outcome === "failed"
          ? `${conversationId} ${part} could not reconnect (${ms} ms after its link dropped)`
          : `${conversationId} ${part} ended while reconnecting (${ms} ms after its link dropped)`,
    );
  }, [conversationId, part, reconnecting, outcome]);
}
