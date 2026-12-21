import { useEffect, useMemo, useRef, useState } from "react";
import { useConfigResult } from "@plugins/config_v2/web";
import {
  postTurnWhileWritingDelivery,
  useSendConversationTurn,
} from "@plugins/conversations/plugins/conversation-view/plugins/pending-turn/web";
import { useSetConversationPromptDraft } from "@plugins/conversations/plugins/conversation-view/plugins/prompt-input/web";
import { useEndpointMutation } from "@plugins/infra/plugins/endpoints/web";
import { draftFromSentTurn } from "@plugins/primitives/plugins/text-editor/plugins/inline-chip/web";
import { clientLog } from "@plugins/primitives/plugins/log-channels/web";
import { useToast } from "@plugins/shell/plugins/notifications/web";
import { pendingQuestions } from "@plugins/conversations/plugins/question-relay/core";
import type { SpeechVoice } from "@plugins/media/plugins/speech/core";
import { writtenPrompt } from "@plugins/primitives/plugins/text-editor/core";
import {
  conversationPartialMessage,
  isTurnRunning,
  stopConversation,
  type PartialMessage,
} from "@plugins/conversations/core";
import { runtimeStreamsReplies } from "@plugins/conversations/plugins/runtime-catalog/core";
import { useLiveConversation } from "@plugins/conversations/web";
import { useLive } from "@plugins/network/plugins/live/web";
import { foldResource } from "@plugins/network/plugins/live/plugins/live-state/web";
import { useLatestRef } from "@plugins/primitives/plugins/latest-ref/web";
import type { Conversation as ConversationRecord } from "@plugins/tasks/plugins/tasks-core/core";
import { spokenIntent, voiceModeConfig, type AgentActivity } from "../../core";
import { renderSpokenTurn } from "../internal/render-spoken-turn";
import {
  dispatchVoiceStart,
  takeFirstTurnEnded,
  takeHandedTurns,
  useHandedTurnsWaiting,
  useVoiceStartEar,
  useVoiceStartHolds,
} from "../internal/voice-start-store";
import {
  useVoiceMode,
  type OpenQuestion,
  type SpokenTurn,
  type VoiceFeed,
} from "../internal/use-voice-mode";
import { useVoiceEffort } from "../internal/use-voice-effort";
import { publishReadAloudPlayer } from "../internal/read-aloud-store";
import {
  useVoiceFailureReport,
  voiceFailureOf,
} from "../internal/use-voice-failure-report";
import {
  registerVoiceBegin,
  useVoiceModeOn,
} from "../internal/voice-mode-store";
import {
  useHeldVoiceSessions,
  usePublishVoiceSession,
} from "../internal/voice-sessions-store";
import { voiceLine, type VoiceBlocked } from "./voice-surface";

/**
 * Voice mode's sessions, above every conversation view (a `Core.Root` per
 * transport scope): one per conversation a takeover views, and one per
 * conversation left while its voice still has something to say — so a switch
 * never cuts the reply being said.
 */
export function VoiceModeSessions() {
  const held = useHeldVoiceSessions();
  return (
    <>
      {held.map((h) => (
        <VoiceModeSession
          key={h.conversation.id}
          conversation={h.conversation}
          viewed={h.viewed}
        />
      ))}
    </>
  );
}

/**
 * Voice mode for one conversation: the voice, the microphone and the reader,
 * whatever pane shows it. Viewed, it is what its takeover draws (published,
 * `useVoiceSessionView`); left, the microphone closes and the voice finishes
 * the reply it was saying, then the host lets it go. Voice mode stays on:
 * coming back opens the voice and the microphone again, with no press.
 */
function VoiceModeSession({
  conversation,
  viewed,
}: {
  conversation: ConversationRecord;
  viewed: boolean;
}) {
  const id = conversation.id;
  const on = useVoiceModeOn(id);
  const live = useLiveConversation(conversation);
  const partial = useLive(
    conversationPartialMessage,
    // Read only while on: every open conversation mounts this.
    on ? { id } : null,
  );
  const feed = foldResource(partial, {
    loading: (): VoiceFeed => ({ kind: "loading" }),
    error: (error, stale): VoiceFeed =>
      stale !== undefined
        ? { kind: "ready", value: stale }
        : {
            kind: "error",
            message: error instanceof Error ? error.message : String(error),
          },
    ready: (value): VoiceFeed => ({ kind: "ready", value }),
    unavailable: (): VoiceFeed => ({ kind: "unavailable" }),
  });
  // The questions the agent holds open (the same read as the question card's).
  const held = useLive(pendingQuestions, { where: { conversationId: id } });
  const questions = useMemo(
    (): readonly OpenQuestion[] | null =>
      foldResource(held, {
        loading: () => null,
        // The question card beside it says why it failed.
        error: () => null,
        ready: (rows) =>
          rows.map((q) => ({ toolUseId: q.toolUseId, questions: q.questions })),
      }),
    [held],
  );

  // Each spoken turn carries the note (Settings → Config → Voice mode),
  // filled for the voice that will answer.
  const config = useConfigResult(voiceModeConfig);
  const template = foldResource(config, {
    loading: () => null,
    error: () => null,
    ready: (c) => c.instructions,
  });
  const sendConversationTurn = useSendConversationTurn();
  const setPromptDraft = useSetConversationPromptDraft();
  const toast = useToast();
  // "stop", said: the agent's turn stopped as by the Stop button — what it
  // takes back goes to the prompt's draft.
  const stop = useEndpointMutation(stopConversation, {
    onSuccess: (data) => {
      if (data.rewindText)
        setPromptDraft(id, draftFromSentTurn(data.rewindText));
      if (data.relaunchFailure !== null)
        toast({
          type: "conversation-stop-relaunch-failed",
          title: "Stopped, but the agent couldn't restart",
          description: data.relaunchFailure,
          category: "conversations",
          variant: "error",
        });
    },
    onError: (err) =>
      toast({
        type: "conversation-stop-failed",
        title: "Couldn't stop the agent",
        description: err instanceof Error ? err.message : String(err),
        category: "conversations",
        variant: "error",
      }),
  });
  const value = feed.kind === "ready" ? feed.value : null;
  const agent = agentActivity(value, isTurnRunning(live));
  // A turn heard before the settings are read waits for them, never goes
  // out without its note.
  const waitingRef = useRef<{ turn: SpokenTurn; voice: SpeechVoice }[]>([]);
  const send = (turn: SpokenTurn, voice: SpeechVoice): void => {
    const intent = spokenIntent(turn.text, agent);
    if (intent.kind === "stop") {
      clientLog("voice-mode", `${id} "stop" said: stopping the agent's turn`);
      // Voice mode reads replies only with a computer behind the page.
      if (stop.kind !== "available") throw new Error(stop.message);
      stop.mutate({ params: { id } });
      return;
    }
    if (intent.kind === "silence") {
      clientLog("voice-mode", `${id} "stop" said with no turn running`);
      return;
    }
    if (template === null) {
      waitingRef.current.push({ turn, voice });
      return;
    }
    sendConversationTurn(id, {
      text: writtenPrompt(
        renderSpokenTurn(turn.text, { template, voice, cut: turn.cut }),
      ),
      // Said over a reply being written: it runs now — if the agent is
      // still writing that message when it lands (checked on the computer).
      // While a tool runs it waits for it, as a typed turn does: a side
      // remark never kills a build.
      ...(intent.now && value !== null
        ? { delivery: postTurnWhileWritingDelivery(value.messageId) }
        : {}),
    });
  };
  const sendRef = useLatestRef(send);
  useEffect(() => {
    if (template === null) return;
    for (const waiting of waitingRef.current.splice(0))
      sendRef.current(waiting.turn, waiting.voice);
  }, [template, sendRef]);

  // Started by voice (Home's wave): the start's ear still hears the user
  // until this one is open and the user is quiet — then the turns said
  // meanwhile are sent from here, in order.
  const deferred = useVoiceStartHolds(id);
  const mode = useVoiceMode({
    conversationId: id,
    on,
    viewed,
    deferred,
    feed,
    questions,
    onTurn: (turn, voice) => sendRef.current(turn, voice),
  });
  useVoiceEffort(id, on, conversation.status);
  useVoiceFailureReport(id, on, voiceFailureOf(mode, feed));

  const earKind = mode.listening.session.kind;
  useEffect(() => {
    // Open — or failed to open (its surface says so, with Restart): either
    // way the start hands over, so the turns it holds are never stuck.
    if (deferred && (earKind === "listening" || earKind === "error"))
      dispatchVoiceStart({ kind: "ready", conversationId: id });
  }, [deferred, earKind, id]);
  const handedWaiting = useHandedTurnsWaiting(id);
  const voiceRef = useLatestRef(mode.voice);
  useEffect(() => {
    if (!handedWaiting) return;
    for (const text of takeHandedTurns(id))
      sendRef.current(
        { text, voiceEndedAt: performance.now(), cut: null },
        voiceRef.current,
      );
  }, [handedWaiting, id, sendRef, voiceRef]);
  // A conversation started by voice: its first spoken word, timed from the
  // end of the turn that started it.
  const speaking = mode.session.kind === "ready" && mode.session.now !== null;
  useEffect(() => {
    if (!speaking) return;
    const endedAt = takeFirstTurnEnded(id);
    if (endedAt === null) return;
    clientLog(
      "voice-mode",
      `${id} voice start: first spoken word of the reply ${Math.round(performance.now() - endedAt)} ms after the end of speech`,
    );
  }, [speaking, id]);
  const startEar = useVoiceStartEar();

  const beginRef = useLatestRef(mode.begin);
  useEffect(
    () => registerVoiceBegin(id, () => beginRef.current()),
    [id, beginRef],
  );

  // The transcript's Read aloud reads through this voice (one per
  // conversation, so a message played and a reply never talk over each
  // other). Published when what it shows changes; the press calls through.
  const playRef = useLatestRef(mode.play);
  const stopPlayingRef = useLatestRef(mode.stopPlaying);
  const playerSetup =
    mode.session.kind === "unavailable"
      ? { kind: "unavailable" as const }
      : mode.setups.voice;
  const playerSetupKey = JSON.stringify(playerSetup);
  const playingId = mode.playing?.messageId ?? null;
  const playingText = mode.playing?.text ?? "";
  const playingWaiting = mode.playing?.waiting ?? false;
  const [owner] = useState(() => Symbol(id));
  useEffect(() => {
    publishReadAloudPlayer(id, owner, {
      setup: JSON.parse(playerSetupKey) as typeof playerSetup,
      playing:
        playingId === null
          ? null
          : {
              messageId: playingId,
              text: playingText,
              waiting: playingWaiting,
            },
      play: (message) => playRef.current(message),
      stop: () => stopPlayingRef.current(),
    });
  }, [
    id,
    owner,
    playerSetupKey,
    playingId,
    playingText,
    playingWaiting,
    playRef,
    stopPlayingRef,
  ]);
  useEffect(() => () => publishReadAloudPlayer(id, owner, null), [id, owner]);

  const blocked: VoiceBlocked = !runtimeStreamsReplies(conversation.runtime)
    ? "no-stream"
    : feed.kind === "unavailable"
      ? "no-machine"
      : null;
  const line = voiceLine(
    // The start's ear still hears the user: its words are the turn shown.
    deferred
      ? {
          ...mode,
          listening: {
            ...mode.listening,
            phase: startEar.phase,
            heard: startEar.heard,
          },
        }
      : mode,
    {
      working: isTurnRunning(live),
      activity: activityOf(feed.kind === "ready" ? feed.value : null),
      blocked,
      feedError:
        feed.kind === "error"
          ? feed.message
          : config.status === "error"
            ? `Voice mode's settings could not be read: ${String(config.error)}`
            : null,
    },
  );
  usePublishVoiceSession(id, { mode, line }, mode.busy);
  // Each leave logged, with whether the voice goes on.
  const busyRef = useLatestRef(mode.busy);
  useEffect(() => {
    if (viewed) return;
    clientLog(
      "voice-mode",
      `${id} left: microphone closed${busyRef.current ? ", the voice finishes the reply it is saying" : ", nothing left to say"}`,
    );
  }, [viewed, id, busyRef]);
  return null;
}

/** What the agent is doing, for what a spoken turn does (`spokenIntent`). */
function agentActivity(
  value: PartialMessage | null,
  running: boolean,
): AgentActivity {
  if (!running) return "idle";
  const last = value?.blocks.at(-1);
  if (
    last &&
    !last.closed &&
    (last.kind === "text" || last.kind === "thinking")
  )
    return "writing";
  return "tool";
}

/** What the agent is doing in the message it writes, in a few words. */
function activityOf(value: PartialMessage | null): string | null {
  const last = value?.blocks.at(-1);
  if (!last || last.closed) return null;
  if (last.kind === "tool_use") return `Running ${last.name}`;
  if (last.kind === "thinking") return "Thinking";
  return null;
}
