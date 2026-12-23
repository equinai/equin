import { splitUiContext } from "@plugins/primitives/plugins/ui-context/core";
import type { TurnId } from "./id-kind";
import type { TurnKind, TurnState } from "./schemas";

/**
 * The kinds of turn that hold the user's own words, as written: a message
 * (`turn`). Never `answer` (an AskUserQuestion answer: the agent's header and
 * option labels around the pick), `launch` (the prompt a conversation was
 * launched with — a person's typed words on a Home prompt, but an app template
 * around a report on Investigate or a saved agent's stored prompt, and the
 * row does not say which: {@link findLaunchTurnSaying} finds it, and
 * tasks/task-request checks the words against what a person typed for the
 * task), `push-and-exit` (a configured prompt the user only clicked), `event`
 * or `compact`.
 */
export const USER_WORDS_TURN_KINDS = [
  "turn",
] as const satisfies readonly TurnKind[];

/**
 * The kinds of turn a claim that "the user asked" is checked against, kept for
 * the conversation's life by the retention sweep (a `turn` once accepted, the
 * `launch` however it settled): the user's own messages
 * ({@link USER_WORDS_TURN_KINDS}) and the launch prompt (one per
 * conversation, plus what a fork or a rewind recorded: `recordUntypedDrafts`).
 */
export const CITABLE_TURN_KINDS = [
  ...USER_WORDS_TURN_KINDS,
  "launch",
] as const satisfies readonly TurnKind[];

/**
 * A settled turn of {@link CITABLE_TURN_KINDS}, as a claim is checked against
 * it. Only an `accepted` one is evidence; a launch prompt the user took back
 * says whose words a later message may hold ({@link takenBackLaunchesSaying}).
 */
export interface CitableTurn {
  id: TurnId;
  kind: TurnKind;
  state: TurnState;
  text: string;
}

const normalize = (s: string): string =>
  s.replace(/\s+/g, " ").trim().toLowerCase();

/** Whether `text` holds the quoted `words`: case-insensitive, every
 *  whitespace run read as one space on both sides, as a substring. */
export function saysWords(text: string, words: string): boolean {
  const needle = normalize(words);
  if (needle === "") throw new Error("saysWords: empty words");
  return normalize(text).includes(needle);
}

/**
 * A token the app puts in a message beside the user's words: a hyphenated tag
 * with a body (`<page-context …>…</page-context>`, `<voice-mode …>`), by shape,
 * since its owners sit above the ledger. Such a tag typed by hand is dropped
 * too: a quote of it is refused, never wrongly credited.
 */
const APP_TOKEN_RE =
  /<([a-z]+(?:-[a-z]+)+)(?:\s+[\w-]+="[^"]*")*\s*>[\s\S]*?<\/\1>/g;
/**
 * A markdown quote line (`> …`): the transcript's Quote action copies an
 * agent's reply into the message this way. One typed by hand is dropped too.
 */
const QUOTE_LINE_RE = /^[ \t]*>.*$/gm;
const CUT = "\u0000";

/** The runs of a message the user wrote: what stands between its
 *  `<ui-context>` chips, other app tokens and quoted lines. */
function writtenRuns(text: string): string[] {
  return splitUiContext(text).flatMap((part) =>
    part.kind === "tag"
      ? []
      : (part.kind === "text" ? part.text : part.raw)
          .replace(APP_TOKEN_RE, CUT)
          .replace(QUOTE_LINE_RE, CUT)
          .split(CUT),
  );
}

/**
 * The first (newest: the order they are read in) of a conversation's citable
 * turns in which the user wrote `words` — the evidence a claim that "the user
 * asked" points to. Null when none says it. What the app put in the
 * message is not the user's words: a chip or a page context carries on-page
 * text, which may be an agent's message.
 */
export function findUserTurnSaying(
  turns: readonly CitableTurn[],
  words: string,
): CitableTurn | null {
  const kinds: readonly TurnKind[] = USER_WORDS_TURN_KINDS;
  return (
    turns.find(
      (t) =>
        t.state === "accepted" &&
        kinds.includes(t.kind) &&
        writtenRuns(t.text).some((run) => saysWords(run, words)),
    ) ?? null
  );
}

/**
 * The conversation's launch prompt, when it holds `words`. It says nothing
 * about who wrote the prompt: tasks/task-request checks the words against
 * what a person typed for the task.
 */
export function findLaunchTurnSaying(
  turns: readonly CitableTurn[],
  words: string,
): CitableTurn | null {
  return (
    turns.find(
      (t) =>
        t.state === "accepted" &&
        t.kind === "launch" &&
        saysWords(t.text, words),
    ) ?? null
  );
}

/**
 * The launch prompts whose text went to this conversation's composer: its own,
 * taken back (Stop, a rewind, a failed launch copied to the draft), and what a
 * fork or a rewind put there from elsewhere (`recordUntypedDrafts`).
 */
export function takenBackLaunches(
  turns: readonly CitableTurn[],
): CitableTurn[] {
  return turns.filter((t) => t.kind === "launch" && t.state !== "accepted");
}

/**
 * Those of {@link takenBackLaunches} that hold `words`. Their text went to
 * the composer, so a
 * message sent since may repeat it: such words are the user's only if a person
 * typed them for the task, exactly as in the prompt itself.
 */
export function takenBackLaunchesSaying(
  turns: readonly CitableTurn[],
  words: string,
): CitableTurn[] {
  return takenBackLaunches(turns).filter((t) => saysWords(t.text, words));
}
