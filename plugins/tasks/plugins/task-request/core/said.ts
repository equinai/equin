import {
  findLaunchTurnSaying,
  takenBackLaunchesSaying,
  findUserTurnSaying,
  saysWords,
  type CitableTurn,
} from "@plugins/conversations/plugins/turn-ledger/core";
import type { PersonWordsSource, UserRequestEvidence } from "./schemas";

/** One `task_request_person_words` record, as a quote is checked against it. */
export interface PersonWordsRow {
  id: string;
  source: PersonWordsSource;
  words: string;
  /** `description`: the text it was typed into. */
  forText: string | null;
}

/** What a quote attributed to the user is checked against. */
export interface SaidSources {
  /** The conversation's citable turns, newest first (turn-ledger). */
  turns: readonly CitableTurn[];
  /** The words a person typed for the conversation's task, newest first. */
  personWords: readonly PersonWordsRow[];
  /** That task's description now. */
  description: string | null;
}

export type SaidLookup =
  | {
      kind: "found";
      evidence: Extract<UserRequestEvidence, { kind: "turn" | "launch" }>;
    }
  | {
      kind: "missing";
      /** The launch prompt holds the words, but no record that counts says a person typed them. */
      inLaunchPrompt: boolean;
    };

/**
 * A record counts for a launch prompt: words typed into one always do;
 * words typed into the task's description do while the description still is
 * that text, or when the prompt the agent got holds that whole text — a later
 * edit of the description does not unsay what was sent.
 */
export function countsPersonWords(
  row: Pick<PersonWordsRow, "source" | "forText">,
  at: { description: string | null; launchPrompt: string },
): boolean {
  if (row.source === "launch") return true;
  return (
    row.forText !== null &&
    (row.forText === at.description || at.launchPrompt.includes(row.forText))
  );
}

/**
 * Where the user said `words` in a conversation — the ONE rule for a quote
 * attributed to them (`add_task`'s `user_request.said`, a decision in a
 * prototype mapping): a message they typed there holds it; or the launch
 * prompt does AND a person typed those words for the task — both, so neither
 * an app template the conversation was launched with nor words typed for the
 * task that never reached this agent count alone. A launch prompt the user took
 * back went to their composer, so a message repeating its words proves nothing
 * by itself: those too need a person to have typed them. Pure: each reader brings
 * the rows from the database it reads.
 */
export function findSaid(words: string, from: SaidSources): SaidLookup {
  // The record that a person typed the words into the launch prompt `launch`.
  const typedFor = (launch: CitableTurn): PersonWordsRow | undefined =>
    from.personWords.find(
      (row) =>
        countsPersonWords(row, {
          description: from.description,
          launchPrompt: launch.text,
        }) && saysWords(row.words, words),
    );
  const turn = findUserTurnSaying(from.turns, words);
  if (turn !== null) {
    const takenBack = takenBackLaunchesSaying(from.turns, words);
    if (
      takenBack.length > 0 &&
      !takenBack.some((launch) => typedFor(launch) !== undefined)
    )
      return { kind: "missing", inLaunchPrompt: true };
    return { kind: "found", evidence: { kind: "turn", turnId: turn.id } };
  }
  const launch = findLaunchTurnSaying(from.turns, words);
  if (launch === null) return { kind: "missing", inLaunchPrompt: false };
  const typed = typedFor(launch);
  if (typed === undefined) return { kind: "missing", inLaunchPrompt: true };
  return {
    kind: "found",
    evidence: { kind: "launch", turnId: launch.id, personWordsId: typed.id },
  };
}
