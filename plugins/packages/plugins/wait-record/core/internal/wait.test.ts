import { afterEach, describe, expect, spyOn, test } from "bun:test";
import { MAX_SLOW_WAITS, SLOW_WAIT_MS, createSlowWaits } from "./slow-waits";
import { askWait, recordWaits, UNRECORDED, type Wait } from "./wait";

const pause = (ms: number) => new Promise((r) => setTimeout(r, ms));
const LOCK = { kind: "lock", name: "install" } as const;

let stop = (): void => {};
afterEach(() => {
  stop();
  stop = () => {};
});

describe("askWait", () => {
  test("with no operation around, the one shared no-op", () => {
    expect(askWait(LOCK)).toBe(UNRECORDED);
  });

  test("a recorder that throws is said once, and never reaches the lock", () => {
    const errors = spyOn(console, "error").mockImplementation(() => {});
    const boom = (): never => {
      throw new Error("boom");
    };
    for (const record of [
      boom,
      (): Wait => ({ blocked: boom, promoted: () => {}, end: () => {} }),
      (): Wait => ({ blocked: () => {}, promoted: () => {}, end: boom }),
    ]) {
      errors.mockClear();
      stop = recordWaits(record);
      const wait = askWait(LOCK);
      wait.blocked();
      wait.end("acquired");
      wait.end("aborted");
      askWait(LOCK).end("acquired");
      expect(errors).toHaveBeenCalledTimes(1);
    }
    errors.mockRestore();
  });

  test("stopping an operation's recorder leaves a later one's in place", () => {
    const seen: string[] = [];
    const named = (who: string) => () => (seen.push(who), UNRECORDED);
    const stopFirst = recordWaits(named("first"));
    stop = recordWaits(named("second"));
    stopFirst();
    askWait(LOCK);
    expect(seen).toEqual(["second"]);
  });
});

describe("createSlowWaits", () => {
  test("hands on a wait that lasts, with when it began and how long it took", async () => {
    const seen: { words: string; atMs: number; durationMs?: number }[] = [];
    const record = createSlowWaits((words, atMs) => {
      const entry: (typeof seen)[number] = { words, atMs };
      seen.push(entry);
      return (durationMs) => (entry.durationMs = durationMs);
    });
    const began = Date.now();
    const wait = record(LOCK);
    wait.blocked();
    const quick = record(LOCK);
    quick.blocked();
    quick.end("acquired");
    expect(seen).toEqual([]);
    await pause(SLOW_WAIT_MS + 100);
    expect(seen).toHaveLength(1);
    expect(seen[0]?.durationMs).toBeUndefined();
    wait.end("acquired");
    wait.end("aborted");
    expect(seen[0]?.words).toBe("install lock");
    expect(Math.abs(seen[0]!.atMs - began)).toBeLessThan(50);
    expect(seen[0]?.durationMs).toBeGreaterThanOrEqual(SLOW_WAIT_MS);
  });

  test("a wait the busy loop kept its timer from is still handed on", () => {
    const seen: string[] = [];
    const wait = createSlowWaits((words) => {
      seen.push(words);
      return () => {};
    })(LOCK);
    wait.blocked();
    const until = performance.now() + SLOW_WAIT_MS + 20;
    while (performance.now() < until);
    wait.end("acquired");
    expect(seen).toEqual(["install lock"]);
  });

  test("stops at its cap, said once", async () => {
    const errors = spyOn(console, "error").mockImplementation(() => {});
    let handed = 0;
    const record = createSlowWaits(() => {
      handed++;
      return () => {};
    });
    const waits = Array.from({ length: MAX_SLOW_WAITS + 5 }, () =>
      record(LOCK),
    );
    for (const wait of waits) wait.blocked();
    await pause(SLOW_WAIT_MS + 200);
    for (const wait of waits) wait.end("acquired");
    expect(handed).toBe(MAX_SLOW_WAITS);
    expect(errors).toHaveBeenCalledTimes(1);
    errors.mockRestore();
  });
});
