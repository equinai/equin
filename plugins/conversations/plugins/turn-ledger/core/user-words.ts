import { splitUiContext } from "@plugins/primitives/plugins/ui-context/core";
import type { TurnId } from "./id-kind";
import type { TurnKind } from "./schemas";

/**
 * The kinds of turn that hold the user's own words, as written: a message
 * (`turn`). Never `answer` (an AskUserQuestion answer: the agent's header and
 * option labels around the pick), `launch` (the prompt a conversation was
 * launched with — a person's typed words on a Home prompt, but an app template
 * around a report on Investigate or a saved agent's stored prompt, and the
 * row does not say which: {@link findLaunchTurnSaying} finds it, and
 * tasks/task-request checks the words against what a person typed for the
 * task), `push-and-exit` (a configured prompt the user only clicked), `event`
 * or `compact`. One known mislabel: the sdk runtime's auto-resume is a `turn`
 * whose text the app wrote (`resumeTurnText`).
 */
export const USER_WORDS_TURN_KINDS = [
  "turn",
] as const satisfies readonly TurnKind[];

/**
 * The kinds of accepted turn a claim that "the user asked" may point to, kept
 * for the conversation's life by the retention sweep: the user's own messages
 * ({@link USER_WORDS_TURN_KINDS}) and the launch prompt (one per
 * conversation).
 */
export const CITABLE_TURN_KINDS = [
  ...USER_WORDS_TURN_KINDS,
  "launch",
] as const satisfies readonly TurnKind[];

/** An `accepted` turn of {@link CITABLE_TURN_KINDS}, as a claim is checked against it. */
export interface CitableTurn {
  id: TurnId;
  kind: TurnKind;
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
const CUT = "\u0000";

/** The runs of a message the user wrote: what stands between its
 *  `<ui-context>` chips and other app tokens. */
function writtenRuns(text: string): string[] {
  return splitUiContext(text).flatMap((part) =>
    part.kind === "tag"
      ? []
      : (part.kind === "text" ? part.text : part.raw)
          .replace(APP_TOKEN_RE, CUT)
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
    turns.find((t) => t.kind === "launch" && saysWords(t.text, words)) ?? null
  );
}
