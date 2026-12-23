import type { DecisionOption, ExchangeKind } from "./fields";

/** The thread kinds the user writes: a pick, a note alone (`question`), and
 *  either one kept for a finished agent. */
export const USER_EXCHANGE_KINDS = [
  "answer",
  "question",
  "recorded",
] as const satisfies readonly ExchangeKind[];

/** One exchange of a decision's thread, as the user's answer is read from it. */
export interface AnswerExchange {
  id: string;
  kind: ExchangeKind;
  pick: string | null;
  userText: string | null;
}

/**
 * The user's answer in a decision's thread (newest exchange first): their
 * latest pick, or their latest note when they picked no option — or null when
 * they wrote neither. `laterNote` is their newest note after that pick, which
 * may overrule it: a reader is shown it, nothing decides it. A note may be a question rather than an answer: `words`
 * holds it verbatim, so a reader sees which.
 */
export function userAnswerOf(
  exchanges: readonly AnswerExchange[],
  options: readonly DecisionOption[],
): {
  exchangeId: string;
  pick: string | null;
  words: string;
  laterNote: string | null;
} | null {
  const kinds: readonly ExchangeKind[] = USER_EXCHANGE_KINDS;
  const theirs = exchanges.filter((e) => kinds.includes(e.kind));
  const noteOf = (e: AnswerExchange): string => e.userText?.trim() ?? "";
  const answer =
    theirs.find((e) => e.pick !== null) ?? theirs.find((e) => noteOf(e) !== "");
  if (answer === undefined) return null;
  const option = options.find((o) => o.key === answer.pick);
  const picked =
    answer.pick === null
      ? ""
      : `picked ${answer.pick}${option === undefined ? "" : ` (${option.text})`}`;
  const newest = theirs.find((e) => noteOf(e) !== "");
  const later =
    newest !== undefined && theirs.indexOf(newest) < theirs.indexOf(answer);
  return {
    exchangeId: answer.id,
    pick: answer.pick,
    words: [picked, noteOf(answer)].filter((p) => p !== "").join(" — "),
    laterNote: later ? noteOf(newest) : null,
  };
}
