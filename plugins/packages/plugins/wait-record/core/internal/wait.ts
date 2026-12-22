import { parentWaits } from "./parent";

/** What a caller waits on. Each primitive that can make one wait has its kind. */
export type WaitOn =
  /** A slot of a host pool (`host-semaphore`). */
  | { kind: "slot"; pool: string; priority?: "normal" | "low" }
  /** A lock, by the name its primitive gives it. */
  | { kind: "lock"; name: string }
  /** Another process doing the same work (`single-flight`). */
  | { kind: "flight"; run: string }
  /** The duress gate agent builds pass one at a time. */
  | { kind: "gate" }
  /** Units of the host grant this operation already holds, spent by its other work. */
  | { kind: "grant-units" };

/** How a wait ended: `cleared` is what was in the way going, nothing taken. */
export type WaitEnd = "acquired" | "cleared" | "aborted";

/** One ask, from the moment it is made. No method throws. */
export interface Wait {
  /** It could not be had at once: the caller waits from here. `reason` in words. */
  blocked(reason?: string | null): void;
  /** A `low` waiter stopped yielding to `normal` ones. */
  promoted(): void;
  /** It is over. Idempotent; an ask never blocked may end too. */
  end(result: WaitEnd): void;
}

/** Whoever records the waits of this process: the operation it runs. */
export type WaitRecorder = (on: WaitOn) => Wait;

/**
 * A wait nobody records: what `askWait` returns with no operation around, and
 * what a caller passes as `within` for a lock it only WATCHES in the
 * background, where no work is held up.
 */
export const UNRECORDED: Wait = {
  blocked: () => {},
  promoted: () => {},
  end: () => {},
};

let recorder: WaitRecorder | null = null;

/**
 * Record this process's waits with `record` until the returned function is
 * called. A later recorder replaces an earlier one: a process runs one
 * operation.
 */
export function recordWaits(record: WaitRecorder): () => void {
  recorder = record;
  return () => {
    if (recorder === record) recorder = null;
  };
}

/**
 * Say that the caller asks for something it may have to wait for. Called by the
 * PRIMITIVE that makes it wait, never by the primitive's callers: they have
 * nothing to pass, so none can forget.
 *
 * Recorded by the operation of this process, else by the one that started it
 * (`parent.ts`), else by nobody, at the cost of one env read.
 */
export function askWait(on: WaitOn): Wait {
  const record = recorder ?? parentWaits();
  if (record === null) return UNRECORDED;
  let wait: Wait = UNRECORDED;
  // A recorder's bug must not become a lock's: said once, then no more waits.
  const safely = (fn: () => void): void => {
    try {
      fn();
    } catch (err) {
      wait = UNRECORDED;
      if (recorder === record) recorder = () => UNRECORDED;
      console.error("[wait-record] waits are no longer recorded:", err);
    }
  };
  safely(() => {
    wait = record(on);
  });
  return {
    blocked: (reason) => safely(() => wait.blocked(reason)),
    promoted: () => safely(() => wait.promoted()),
    end: (result) => safely(() => wait.end(result)),
  };
}

/** What is waited on, in a few words: `push slot`, `build lock`. */
export function waitWords(on: WaitOn): string {
  switch (on.kind) {
    case "slot":
      return `${on.pool} slot`;
    case "lock":
      return `${on.name} lock`;
    case "flight":
      return `same ${on.run} elsewhere`;
    case "gate":
      return "duress gate";
    case "grant-units":
      return "own grant units";
  }
}
