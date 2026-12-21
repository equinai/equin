import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import type { PartialMessage } from "@plugins/conversations/core";
import { Button } from "@plugins/primitives/plugins/css/plugins/ui-kit/web";
import { Stack } from "@plugins/primitives/plugins/css/plugins/spacing/web";
import { Part } from "@plugins/primitives/plugins/css/plugins/surface-parts/web";
import { Text } from "@plugins/primitives/plugins/css/plugins/text/web";
import { useVoiceMode } from "../../web/internal/use-voice-mode";
import { VoiceSessions } from "../../web/internal/voice-sessions-store";
import type { Conversation as ConversationRecord } from "@plugins/tasks/plugins/tasks-core/core";

/** A's reply: written slowly, so the user leaves while it is still being written. */
const SWITCH_REPLY = `I looked at the failing build this morning. The type check stopped on the new import in the reader. The barrel did not export it yet, so I added the export. Then I ran every check again, and they all passed. The push is ready whenever you want it.`;
/** Characters A's reply grows by, every `REPLY_EVERY_MS`. */
const REPLY_STEP = 12;
const REPLY_EVERY_MS = 400;
/** B's message, read on demand: it takes the voice from A. */
const B_MESSAGE = `This is the other conversation. Its message is read on demand.`;
/** B's reply (voice mode on in B too): starting while A, left, still speaks. */
const B_REPLY = `Here is the answer for the other conversation. The deploy finished an hour ago. Nothing else is waiting.`;

type ConvId = "A" | "B";
const REPLIES: Record<ConvId, string> = { A: SWITCH_REPLY, B: B_REPLY };
/** Stand-ins for the records the takeovers register (only the id is read). */
const RECORDS = {
  A: { id: "exhibit-switch-A", title: "A" },
  B: { id: "exhibit-switch-B", title: "B" },
} as unknown as Record<ConvId, ConversationRecord>;

/** A sentence as the voice played it, in the page's clock (heard time). */
interface Heard {
  id: string;
  text: string;
  startAt: number;
  /** The last frame it was seen playing. */
  lastAt: number;
}

/**
 * Leaving a conversation while its reply is said: two scripted conversations
 * in one page, as `VoiceModeSessions` holds them — the one shown is viewed,
 * the other is mounted only while it still has something to say (`busy`).
 * A has voice mode (its reply streams slowly); B reads a message on demand.
 * Each conversation's sentences heard, with when, and the turns its
 * microphone sent, are listed for `e2e/switch-away.ts`.
 */
export default function SwitchExhibit() {
  // The real hold rule (`VoiceSessions`): the shown conversation is viewed,
  // the other held only while busy.
  const [sessions] = useState(() => new VoiceSessions());
  const held = useSyncExternalStore(
    sessions.subscribe,
    sessions.held,
    sessions.held,
  );
  const [shown, setShown] = useState<ConvId>("A");
  useEffect(() => {
    return sessions.view(Symbol(shown), RECORDS[shown]);
  }, [sessions, shown]);
  const [on, setOn] = useState<Record<ConvId, boolean>>({ A: false, B: false });
  const [values, setValues] = useState<Record<ConvId, PartialMessage | null>>({
    A: null,
    B: null,
  });
  const [sent, setSent] = useState<readonly string[]>([]);
  // Kept here: a conversation left is unmounted once quiet.
  const [heard, setHeard] = useState<Record<ConvId, readonly Heard[]>>({
    A: [],
    B: [],
  });
  const begins = useRef<Partial<Record<ConvId, () => void>>>({});
  const plays = useRef<Partial<Record<ConvId, () => void>>>({});
  const mutes = useRef<Partial<Record<ConvId, () => void>>>({});
  const timers = useRef<
    Partial<Record<ConvId, ReturnType<typeof setInterval>>>
  >({});
  const replies = useRef(0);

  function stream(id: ConvId): void {
    const was = timers.current[id];
    if (was !== undefined) clearInterval(was);
    replies.current += 1;
    const messageId = `msg-${id}-${replies.current}`;
    const text = REPLIES[id];
    let shownChars = 0;
    const timer = setInterval(() => {
      shownChars = Math.min(text.length, shownChars + REPLY_STEP);
      const done = shownChars === text.length;
      setValues((all) => ({
        ...all,
        [id]: {
          messageId,
          blocks: [
            {
              kind: "text",
              index: 0,
              text: text.slice(0, shownChars),
              ...(done ? { closed: true as const } : {}),
            },
          ],
        },
      }));
      if (done) {
        clearInterval(timer);
        delete timers.current[id];
      }
    }, REPLY_EVERY_MS);
    timers.current[id] = timer;
  }
  useEffect(
    () => () => {
      for (const timer of Object.values(timers.current)) clearInterval(timer);
    },
    [],
  );

  return (
    <Part.Panel>
      <Stack gap="md">
        <Stack gap="sm">
          {(["A", "B"] as const).map((id) => (
            <Stack key={id} direction="row" gap="sm">
              <Button
                onClick={() => {
                  setOn((all) => ({ ...all, [id]: true }));
                  begins.current[id]?.();
                }}
                disabled={on[id] || shown !== id}
              >
                Turn on {id}
              </Button>
              <Button
                variant="outline"
                onClick={() => stream(id)}
                disabled={!on[id]}
              >
                Stream {id}'s reply
              </Button>
              <Button
                variant="outline"
                onClick={() => mutes.current[id]?.()}
                disabled={!on[id] || shown !== id}
              >
                Mute {id}
              </Button>
            </Stack>
          ))}
          <Button
            variant="outline"
            onClick={() => setShown(shown === "A" ? "B" : "A")}
          >
            {shown === "A" ? "Show B" : "Show A"}
          </Button>
          <Button
            variant="outline"
            onClick={() => plays.current.B?.()}
            disabled={shown !== "B"}
          >
            Read B aloud
          </Button>
        </Stack>
        <Text variant="caption" tone="muted" data-switch-shown="">
          Shown: {shown}
        </Text>
        {(["A", "B"] as const).map((id) => {
          const h = held.find((x) => x.conversation.id === RECORDS[id].id);
          return h ? (
            <ScriptedConversation
              key={id}
              id={id}
              on={on[id]}
              viewed={h.viewed}
              value={values[id]}
              onBusy={(b) => sessions.setBusy(RECORDS[id].id, b)}
              onHeard={(at) =>
                setHeard((all) => ({ ...all, [id]: at(all[id]) }))
              }
              onTurn={(text) => setSent((all) => [...all, `${id}: ${text}`])}
              registerBegin={(begin) => {
                begins.current[id] = begin;
              }}
              registerPlay={(play) => {
                plays.current[id] = play;
              }}
              registerMute={(mute) => {
                mutes.current[id] = mute;
              }}
            />
          ) : (
            <Text key={id} variant="caption" tone="muted" data-conv={id}>
              {id}: not mounted
            </Text>
          );
        })}
        {(["A", "B"] as const).map((id) => (
          <Text key={id} variant="caption" tone="muted" data-conv-heard={id}>
            {JSON.stringify(heard[id])}
          </Text>
        ))}
        {sent.map((text, i) => (
          <Text key={i} variant="code" data-sent-turn="">
            {text}
          </Text>
        ))}
      </Stack>
    </Part.Panel>
  );
}

function ScriptedConversation({
  id,
  on,
  viewed,
  value,
  onBusy,
  onHeard,
  onTurn,
  registerBegin,
  registerPlay,
  registerMute,
}: {
  id: ConvId;
  on: boolean;
  viewed: boolean;
  value: PartialMessage | null;
  onBusy: (busy: boolean) => void;
  onHeard: (update: (heard: readonly Heard[]) => readonly Heard[]) => void;
  onTurn: (text: string) => void;
  registerBegin: (begin: () => void) => void;
  registerPlay: (play: () => void) => void;
  registerMute: (mute: () => void) => void;
}) {
  const mode = useVoiceMode({
    conversationId: `exhibit-switch-${id}`,
    on,
    viewed,
    feed: { kind: "ready", value },
    questions: [],
    onTurn: (turn) => onTurn(turn.text),
  });
  const modeRef = useRef(mode);
  const onHeardRef = useRef(onHeard);
  useEffect(() => {
    modeRef.current = mode;
    onHeardRef.current = onHeard;
  });
  useEffect(() => {
    registerBegin(() => modeRef.current.begin());
    registerPlay(() =>
      modeRef.current.play({ messageId: `msg-${id}`, text: B_MESSAGE }),
    );
    registerMute(() => modeRef.current.listening.toggleMute());
  }, [id, registerBegin, registerPlay, registerMute]);
  useEffect(() => onBusy(mode.busy), [mode.busy, onBusy]);

  // Each sentence as it was heard: from its first frame to its last.
  const now =
    mode.session.kind === "ready" || mode.session.kind === "ending"
      ? mode.session.now
      : null;
  // Sentence ids restart with each speak session: this mount's own.
  const [mount] = useState(() => Math.random().toString(36).slice(2, 8));
  const nowId = now ? `${mount}-${now.id}` : null;
  const playedMs = now?.playedMs ?? 0;
  const nowText = now?.text ?? "";
  useEffect(() => {
    if (nowId === null) return;
    const at = performance.now();
    onHeardRef.current((all) => {
      const last = all.at(-1);
      if (last?.id === nowId)
        return [...all.slice(0, -1), { ...last, lastAt: at }];
      return [
        ...all,
        { id: nowId, text: nowText, startAt: at - playedMs, lastAt: at },
      ];
    });
  }, [nowId, playedMs, nowText]);

  return (
    <Stack gap="xs" data-conv={id}>
      <Text variant="caption" tone="muted" data-conv-state={id}>
        {id}: session {mode.session.kind} · ear {mode.listening.session.kind} ·
        turn {mode.listening.phase} · {mode.listening.muted ? "muted · " : ""}
        {viewed ? "viewed" : "away"} · {mode.busy ? "busy" : "quiet"}
      </Text>
    </Stack>
  );
}
