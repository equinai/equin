import { recordWaits, type WaitEnd, type WaitOn } from "../internal/wait";

/** One ask as a primitive made it, and what it said about it. */
export interface RecordedAsk {
  on: WaitOn;
  /** Each `blocked()`, by its reason. */
  blocked: (string | null)[];
  promoted: number;
  /** The first `end()`, or `null` while it is open. */
  end: WaitEnd | null;
}

/**
 * Collect every ask this process makes while `fn` runs, in order: a lock's own
 * test asserts that it records its wait, once. Only `fn`'s: a recorder is the
 * whole process's.
 */
export async function collectWaits(
  fn: (asks: readonly RecordedAsk[]) => Promise<void>,
): Promise<RecordedAsk[]> {
  const asks: RecordedAsk[] = [];
  const stop = recordWaits((on) => {
    const ask: RecordedAsk = { on, blocked: [], promoted: 0, end: null };
    asks.push(ask);
    return {
      blocked: (reason) => void ask.blocked.push(reason ?? null),
      promoted: () => void ask.promoted++,
      end: (result) => void (ask.end ??= result),
    };
  });
  try {
    await fn(asks);
  } finally {
    stop();
  }
  return asks;
}
