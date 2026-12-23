import { armAwakeDeadline } from "@plugins/packages/plugins/deadline/core";

/**
 * How long the CLI gets to answer for the messages in its queue, all together
 * (it answers in milliseconds). Then the interrupt goes out whatever it said:
 * Stop is what the user presses on an agent that hangs, so sending it never
 * depends on an answer. Well under the 10 s the backend waits for Stop's reply.
 */
export const WITHDRAW_ANSWER_MS = 3_000;

/**
 * Take back every turn still in the CLI's queue, asking for all of them at
 * once: `cancel` resolves true when the turn was withdrawn unread, false when
 * the CLI is taking it. Resolves once all answered, or after `budgetMs` of awake
 * time; `unanswered` then hears each turn with no answer (or whose request
 * failed), about which nothing is known. An answer that comes later still
 * counts: `withdrawn` hears it.
 */
export async function withdrawFromCli<T>(
  turns: readonly T[],
  {
    cancel,
    withdrawn,
    unanswered,
    budgetMs = WITHDRAW_ANSWER_MS,
  }: {
    cancel: (turn: T) => Promise<boolean>;
    withdrawn: (turn: T) => void;
    unanswered: (turn: T, why: string) => void;
    budgetMs?: number;
  },
): Promise<void> {
  if (turns.length === 0) return;
  const waiting = new Set(turns);
  let disarm = (): void => {};
  const expired = new Promise<void>((resolve) => {
    disarm = armAwakeDeadline(budgetMs, resolve);
  });
  const answers = turns.map(async (turn) => {
    try {
      if (await cancel(turn)) withdrawn(turn);
      waiting.delete(turn);
    } catch (err) {
      // Said once: past the budget it was already reported as unanswered.
      if (waiting.delete(turn))
        unanswered(turn, err instanceof Error ? err.message : String(err));
    }
  });
  await Promise.race([Promise.all(answers), expired]);
  disarm();
  for (const turn of waiting) {
    waiting.delete(turn);
    unanswered(turn, `no answer within ${budgetMs} ms`);
  }
}
