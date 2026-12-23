import {
  afterEach,
  describe,
  expect,
  setSystemTime,
  spyOn,
  test,
} from "bun:test";
import { connect } from "node:net";
import {
  readEnv,
  setEnv,
  unsetEnv,
} from "@plugins/infra/plugins/launcher/plugins/env-names/core";
import {
  readStartedBy,
  setStartedBy,
} from "@plugins/packages/plugins/started-by/core";
import {
  foldOpLines,
  liveTimes,
  opOwner,
  type OpEvent,
  type OpSummary,
} from "@plugins/debug/plugins/profiling/plugins/op-log/core";
import type { SleepClockReading } from "@plugins/packages/plugins/sleep-clock/plugins/history/core";
import { askWait } from "@plugins/packages/plugins/wait-record/core";
import { clockStamp } from "@plugins/packages/plugins/sleep-clock/plugins/stamp/core";
import {
  createOpProfiler,
  PROGRESS_INTERVAL_MS,
  type OpProfiler,
} from "./profiler";

// These tests drive `createOpProfiler` against an in-memory sink instead of the
// real `~/.equin/logs/op-log/op-log.jsonl`, so the profiler's record shape — its
// step clock and its sleep stamps — has a regression test that never touches
// the user's real op log.

const baseOpts = { opId: "op-test", branch: "feature", opSlug: "wt-test" };

/** The terminal's self-contained summary; throws when there is none. */
function summaryOf(records: OpEvent[]): OpSummary {
  const last = records.at(-1);
  if (last?.e !== "completed") throw new Error("no terminal event");
  return last.summary;
}

describe("createOpProfiler — injectable sink", () => {
  test("every phase lands on the injected sink, never the real op log", () => {
    const records: OpEvent[] = [];
    const p = createOpProfiler("build", {
      ...baseOpts,
      sink: (r) => records.push(r),
    });

    p.markRequested();
    p.markGranted();
    p.complete("success");
    p.write();

    expect(records.map((r) => r.e)).toEqual([
      "requested",
      "granted",
      "completed",
    ]);
    expect(summaryOf(records).outcome).toBe("success");
  });
});

describe("recordStep — one wall clock for every step", () => {
  // `recordStep` takes a WALL start (epoch ms), offset from the wall-clock
  // `grantedAt` — the same clock as `step` and the op's whole
  // axis. It used to take a `performance.now()` reading, which pauses while
  // the machine sleeps: after a nap every later step sat too early.
  test("startMs is the wall delta from grantedAt", () => {
    const records: OpEvent[] = [];
    const T = Date.parse("2026-10-08T12:00:00.000Z");
    setSystemTime(new Date(T));
    try {
      const p = createOpProfiler("check", {
        ...baseOpts,
        sink: (r) => records.push(r),
      });
      p.markRequested();
      p.markGranted(); // grantedAt = T
      p.recordStep("early", 10, T + 200);
      p.recordStep("late", 10, T + 900);
      p.recordStep("rounds", 120, T + 500.4); // onto the integer-ms grid
      // A perf-clock start would be a tiny number, far before the grant.
      p.complete("success");
      p.write();
    } finally {
      setSystemTime();
    }

    expect(summaryOf(records).steps).toEqual([
      { name: "early", startMs: 200, durationMs: 10, atMs: 200 },
      { name: "late", startMs: 900, durationMs: 10, atMs: 900 },
      { name: "rounds", startMs: 500, durationMs: 120, atMs: 500 },
    ]);
  });

  test("a step recorded before markGranted pins to 0 (no reference instant yet)", () => {
    const records: OpEvent[] = [];
    const T = Date.parse("2026-10-08T12:00:00.000Z");
    setSystemTime(new Date(T));
    try {
      const p = createOpProfiler("check", {
        ...baseOpts,
        sink: (r) => records.push(r),
      });
      // No `markGranted` — there is no reference instant, so the offset is 0.
      // Where it really was is `atMs`.
      p.recordStep("orphan", 30, T + 70);
      p.complete("success");
      p.write();
    } finally {
      setSystemTime();
    }

    expect(summaryOf(records).steps).toEqual([
      { name: "orphan", startMs: 0, durationMs: 30, atMs: 70 },
    ]);
  });
});

describe("createOpProfiler — sleep stamps", () => {
  const T = Date.parse("2026-10-08T12:00:00.000Z");
  const HOUR = 3_600_000;
  const SLEPT = HOUR - 10_000;

  test("every event is stamped; the summary carries the sleeps and wall waits", () => {
    const records: OpEvent[] = [];
    let reading: SleepClockReading = {
      supported: true,
      boot: "boot-A",
      asleepMs: 1_000.4,
      wakeAtMs: null,
      sleepAtMs: null,
      atMs: 0,
      darkWake: null,
    };
    setSystemTime(new Date(T));
    try {
      const p = createOpProfiler("push", {
        ...baseOpts,
        sink: (r) => records.push(r),
        readSleep: () => reading,
      });
      p.markRequested();
      setSystemTime(new Date(T + 1_000));
      p.waitStart("push-mutex");
      // The lid closes for an hour, mid-queue.
      setSystemTime(new Date(T + HOUR + 1_000));
      reading = {
        supported: true,
        boot: "boot-A",
        asleepMs: 1_000.4 + SLEPT,
        wakeAtMs: T + HOUR,
        sleepAtMs: null,
        atMs: 0,
        darkWake: null,
      };
      p.markGranted(); // closes the wait
      setSystemTime(new Date(T + HOUR + 21_000));
      p.complete("success");
      p.write();
    } finally {
      setSystemTime();
    }

    for (const r of records) expect(r.sleep?.boot).toBe("boot-A");
    expect(records[0]!.sleep).toEqual({ boot: "boot-A", asleepMs: 1_000 });
    const s = summaryOf(records);
    expect(s.sleeps).toEqual([
      { startMs: 10_000, durationMs: SLEPT, approx: false },
    ]);
    expect(s.totalMs).toBe(HOUR + 21_000);
    expect(s.waits[0]).toMatchObject({ atMs: 1_000, wallMs: HOUR });

    // A reader folding the stream agrees with the writer.
    const state = foldOpLines(records).get("op-test")!;
    expect(state.sleeps).toEqual(s.sleeps!);
    const t = liveTimes(state, T + 9e9, null);
    expect(t).toEqual({
      elapsedMs: HOUR + 21_000,
      waitingMs: HOUR - SLEPT,
      workingMs: 21_000,
      asleepMs: SLEPT,
      openWaitMs: 0,
    });
  });

  test("an unsupported platform stamps nothing and records no sleep", () => {
    const records: OpEvent[] = [];
    const p = createOpProfiler("build", {
      ...baseOpts,
      sink: (r) => records.push(r),
      readSleep: () => ({ supported: false }),
    });
    p.markRequested();
    p.markGranted();
    p.complete("success");
    p.write();
    for (const r of records) expect("sleep" in r).toBe(false);
    expect(summaryOf(records).sleeps).toEqual([]);
  });
});

describe("createOpProfiler — every op kind", () => {
  // `OutcomeByKind` keys `complete()` per kind: the two grant-only kinds share
  // check's three-way vocabulary, and a push-shaped outcome is a type error.
  test("test and e2e run the full cycle with their own outcome vocabulary", () => {
    for (const kind of ["test", "e2e"] as const) {
      const records: OpEvent[] = [];
      const p = createOpProfiler(kind, {
        ...baseOpts,
        sink: (r) => records.push(r),
      });
      p.markRequested();
      const wait = askWait({ kind: "slot", pool: "cpu" });
      wait.blocked();
      wait.end("acquired");
      p.markGranted();
      p.complete("failed");
      p.write();
      const completed = summaryOf(records);
      expect(completed.kind).toBe(kind);
      expect(completed.outcome).toBe("failed");
      expect(completed.waits.map((w) => w.kind)).toEqual(["host-grant"]);
    }
  });

  test("a push-only outcome is rejected on a test op at the type level", () => {
    const p = createOpProfiler("test", { ...baseOpts, sink: () => {} });
    // @ts-expect-error — "failed_rebase" belongs to OutcomeByKind["push"] only.
    p.complete("failed_rebase");
  });
});

describe("createOpProfiler — the v2 event stream", () => {
  const run = (drive: (p: OpProfiler<"build">) => void): OpEvent[] => {
    const records: OpEvent[] = [];
    const p = createOpProfiler("build", {
      ...baseOpts,
      buildId: "b-1",
      sink: (r) => records.push(r),
    });
    drive(p);
    return records;
  };

  test("change-only deltas with a strictly increasing per-op seq", () => {
    const records = run((p) => {
      p.markRequested();
      p.waitStart("build-lock");
      p.markGranted();
      p.waitStart("duress-valve", "loadRatio");
      p.waitEnd("fail-open");
      p.requeue();
      const wait = askWait({ kind: "slot", pool: "cpu" });
      wait.blocked();
      wait.end("acquired");
      p.complete("success");
      p.write();
      p.write(); // idempotent
    });
    expect(records.map((r) => r.e)).toEqual([
      "requested",
      "wait-start",
      "wait-end", // build-lock, closed by markGranted
      "granted",
      "wait-start",
      "wait-end",
      "requeue",
      "wait-start",
      "wait-end",
      "completed",
    ]);
    expect(records.map((r) => r.seq)).toEqual(records.map((_, i) => i + 1));
    for (const r of records) {
      expect(r.v).toBe(2);
      expect(r.opId).toBe("op-test");
      expect(r.t).toBeGreaterThanOrEqual(0);
    }
    const req = records[0]!;
    expect(req.e === "requested" && req.pid).toBe(process.pid);

    const valveEnd = records[5]!;
    expect(valveEnd.e === "wait-end" && valveEnd.result).toBe("fail-open");
    expect(valveEnd.e === "wait-end" && valveEnd.reason).toBe("loadRatio");
    // Waits after the requeue carry the new cycle.
    const grantStart = records[7]!;
    expect(grantStart.e === "wait-start" && grantStart.cycle).toBe(1);

    const s = summaryOf(records);
    expect(s.kind).toBe("build");
    expect(s.buildId).toBe("b-1");
    expect(s.pid).toBe(process.pid);
    expect(s.grantedAt).not.toBeNull();
    expect(s.interrupted).toBe(false);
    expect(s.waits.map((w) => [w.kind, w.cycle, w.result])).toEqual([
      ["build-lock", 0, "acquired"],
      ["duress-valve", 0, "fail-open"],
      ["host-grant", 1, "acquired"],
    ]);
  });

  test("a slot had at once is ONE self-contained wait-end, no wait-start", () => {
    const records = run((p) => {
      p.markRequested();
      askWait({ kind: "slot", pool: "cpu" }).end("acquired");
      askWait({ kind: "slot", pool: "cpu" }).end("aborted"); // never had it
    });
    expect(records.map((r) => r.e)).toEqual(["requested", "wait-end"]);
    expect(records[1]).toMatchObject({
      wait: "host-grant",
      result: "acquired",
      reason: null,
      cycle: 0,
    });
  });

  test("an event before markRequested lands the identity first", () => {
    const records = run((p) => {
      p.waitStart("push-mutex");
      p.markRequested(); // already written — no second `requested`
    });
    expect(records.map((r) => r.e)).toEqual(["requested", "wait-start"]);
  });

  test("an op killed mid-wait: the terminal closes the wait as aborted, ungranted", () => {
    const records = run((p) => {
      p.markRequested();
      p.waitStart("host-grant");
      p.write();
    });
    const s = summaryOf(records);
    expect(s.outcome).toBe("error");
    expect(s.grantedAt).toBeNull();
    expect(s.holdMs).toBe(0);
    expect(s.waits.map((w) => w.result)).toEqual(["aborted"]);
  });
});

describe("createOpProfiler — live steps and counts", () => {
  const T = Date.parse("2026-12-22T10:00:00.000Z");
  const awakeClock: SleepClockReading = {
    supported: true,
    boot: "boot-A",
    asleepMs: 0,
    wakeAtMs: null,
    sleepAtMs: null,
    atMs: 0,
    darkWake: null,
  };

  const push = () => {
    const records: OpEvent[] = [];
    const p = createOpProfiler("push", {
      ...baseOpts,
      sink: (r) => records.push(r),
      readSleep: () => awakeClock,
    });
    const state = () => foldOpLines(records).get("op-test")!;
    return { p, records, state };
  };

  test("`step` is open while its work runs, and ends with it", async () => {
    const { p, records, state } = push();
    const out = await p.step("checks", () => {
      expect(state().openSteps.map((s) => s.name)).toEqual(["checks"]);
      return 42;
    });
    expect(out).toBe(42);
    expect(state().openSteps).toEqual([]);
    expect(state().steps.map((s) => s.name)).toEqual(["checks"]);
    expect(records.map((r) => r.e)).toEqual([
      "requested",
      "step-start",
      "step-end",
    ]);
  });

  test("a step whose work throws has ended all the same", async () => {
    const { p, state } = push();
    await expect(
      p.step("fetch", () => {
        throw new Error("no network");
      }),
    ).rejects.toThrow("no network");
    expect(state().openSteps).toEqual([]);
    expect(state().steps).toHaveLength(1);
  });

  test("live and closed read the same steps", async () => {
    const { p, state } = push();
    await p.step("fetch", () => undefined);
    p.recordStep("boot", 200, Date.now());
    const live = state().steps;
    p.complete("success");
    p.write();
    expect(state().steps).toEqual(live);
  });

  test("a step still open at the end is in the terminal, once", () => {
    const { p, records, state } = push();
    const checks = p.openStep("checks");
    p.write();
    checks.end();
    expect(records.at(-1)?.e).toBe("completed");
    expect(state().steps.map((s) => s.name)).toEqual(["checks"]);
    expect(state().openSteps).toEqual([]);
  });

  test("two open steps of one name end apart; `end` is idempotent", () => {
    const { p, state } = push();
    const a = p.openStep("checks");
    p.openStep("checks");
    a.end(5);
    a.end(9);
    expect(state().openSteps).toHaveLength(1);
    expect(state().steps.map((s) => s.durationMs)).toEqual([5]);
  });

  test("a step begun elsewhere starts there, a nap since left out", () => {
    setSystemTime(new Date(T));
    try {
      const records: OpEvent[] = [];
      let reading = awakeClock;
      const p = createOpProfiler("push", {
        ...baseOpts,
        sink: (r) => records.push(r),
        readSleep: () => reading,
      });
      p.markRequested();
      setSystemTime(new Date(T + 10_000));
      reading = { ...awakeClock, asleepMs: 6_000 };
      p.openStep("checks", {
        startedAt: clockStamp(T + 1_000, { boot: "boot-A", asleepMs: 0 }),
      }).end();
      const [step] = foldOpLines(records).get("op-test")!.steps;
      expect(step?.atMs).toBe(1_000);
      // 9 s of wall, 6 of them asleep.
      expect(step!.durationMs).toBeGreaterThanOrEqual(3_000);
      expect(step!.durationMs).toBeLessThan(4_000);
    } finally {
      setSystemTime();
    }
  });

  test("an op begun by an earlier process is requested then", () => {
    setSystemTime(new Date(T));
    try {
      const records: OpEvent[] = [];
      const p = createOpProfiler("push", {
        ...baseOpts,
        sink: (r) => records.push(r),
        readSleep: () => awakeClock,
        startedAt: clockStamp(T - 4_000, { boot: "boot-A", asleepMs: 0 }),
      });
      p.recordStep("boot", 4_000, T - 4_000);
      const [requested, boot] = records;
      expect(requested).toMatchObject({
        at: new Date(T - 4_000).toISOString(),
        t: 0,
      });
      expect(boot!.t).toBeGreaterThanOrEqual(4_000);
      expect(boot).toMatchObject({ e: "step-end", atMs: 0, durationMs: 4_000 });
    } finally {
      setSystemTime();
    }
  });

  test("a check's own steps wait for the terminal", () => {
    const records: OpEvent[] = [];
    const p = createOpProfiler("check", {
      ...baseOpts,
      sink: (r) => records.push(r),
    });
    p.markRequested();
    p.recordStep("type-check", 10, Date.now());
    expect(records.map((r) => r.e)).toEqual(["requested"]);
    p.write();
    expect(summaryOf(records).steps).toHaveLength(1);
  });

  test("the first count is written at once, then the latest is never lost; none follows the terminal", async () => {
    const { p, records, state } = push();
    for (let done = 0; done <= 500; done++) p.progress({ done, total: 500 });
    expect(state().progress).toEqual({ done: 0, total: 500 });
    const ended = push();
    ended.p.progress({ done: 1, total: 2 });
    ended.p.progress({ done: 2, total: 2 });
    ended.p.write();
    await Bun.sleep(PROGRESS_INTERVAL_MS + 200);
    expect(state().progress).toEqual({ done: 500, total: 500 });
    expect(records.filter((r) => r.e === "count")).toHaveLength(2);
    expect(ended.records.at(-1)?.e).toBe("completed");
  }, 20_000);
});

describe("an event that cannot be written", () => {
  const broken = (refuse: (e: OpEvent) => boolean) => {
    const records: OpEvent[] = [];
    const p = createOpProfiler("push", {
      opId: "op-1",
      branch: "b",
      opSlug: "s",
      sink: (e) => {
        if (refuse(e)) throw new Error("ENOSPC");
        records.push(e);
      },
    });
    return { p, records };
  };

  test("a step or a count: said once, the work and the record go on", async () => {
    const errors = spyOn(console, "error").mockImplementation(() => {});
    const { p, records } = broken((e) => /^(step|count)/.test(e.e));
    p.markRequested();
    expect(await p.step("commit", () => 7)).toBe(7);
    await expect(
      p.step("rebase", () => Promise.reject(new Error("work"))),
    ).rejects.toThrow("work");
    p.progress({ done: 1, total: 2 });
    p.complete("error");
    p.write();
    expect(errors).toHaveBeenCalledTimes(1);
    errors.mockRestore();
    expect(records.map((r) => r.e)).toEqual(["requested", "completed"]);
    expect(summaryOf(records).steps.map((s) => s.name)).toEqual([
      "commit",
      "rebase",
    ]);
  });

  test("a wait: said once, the lock is still had, the terminal holds it", () => {
    const errors = spyOn(console, "error").mockImplementation(() => {});
    const { p, records } = broken((e) => e.e.startsWith("wait-"));
    p.markRequested();
    const wait = askWait({ kind: "slot", pool: "push" });
    wait.blocked();
    wait.end("acquired");
    p.write();
    expect(errors).toHaveBeenCalledTimes(1);
    errors.mockRestore();
    expect(records.map((r) => r.e)).toEqual(["requested", "completed"]);
    expect(summaryOf(records).waits.map((w) => w.kind)).toEqual(["push-mutex"]);
  });

  test("the grant and the terminal throw, as the append does", () => {
    const { p } = broken((e) => e.e === "granted" || e.e === "completed");
    p.markRequested();
    expect(() => p.markGranted()).toThrow("ENOSPC");
    expect(() => p.write()).toThrow("ENOSPC");
  });
});

test("a push-mutex wait carries its priority, and its promotion", () => {
  const records: OpEvent[] = [];
  const p = createOpProfiler("push", {
    opId: "op-1",
    branch: "b",
    opSlug: "s",
    sink: (e) => records.push(e),
  });
  p.waitPromoted();
  p.waitStart("push-mutex", null, "low");
  p.waitPromoted();
  const { openWait } = foldOpLines(records).get("op-1")!;
  expect(openWait).toMatchObject({ kind: "push-mutex", priority: "low" });
  expect(openWait?.promotedAt).toBeDefined();
  expect(records.map((r) => r.e)).toEqual([
    "requested",
    "wait-start",
    "wait-promoted",
  ]);
});

describe("the locks and slots of the process record their own waits", () => {
  const pause = (ms: number) => new Promise((r) => setTimeout(r, ms));
  const start = <K extends "build" | "test" | "push">(
    kind: K,
    more: { children?: boolean } = {},
  ) => {
    const records: OpEvent[] = [];
    const p = createOpProfiler(kind, {
      ...baseOpts,
      sink: (r) => records.push(r),
      ...more,
    });
    p.markRequested();
    return { p, records };
  };
  const steps = (records: OpEvent[]) =>
    summaryOf(records).steps.map((s) => s.name);

  test("each under its kind, with its reason and priority; promoted too", () => {
    const { p, records } = start("push");
    const slot = askWait({ kind: "slot", pool: "push", priority: "low" });
    slot.blocked("behind two");
    slot.promoted();
    slot.end("acquired");
    slot.end("aborted"); // over already
    for (const on of [
      { kind: "slot", pool: "e2e" },
      { kind: "lock", name: "build" },
      { kind: "gate" },
      { kind: "flight", run: "check" },
    ] as const) {
      const wait = askWait(on);
      wait.blocked();
      wait.end("acquired");
    }
    p.write();
    expect(records[1]).toMatchObject({
      e: "wait-start",
      wait: "push-mutex",
      reason: "behind two",
      priority: "low",
    });
    expect(records[2]?.e).toBe("wait-promoted");
    expect(summaryOf(records).waits.map((w) => [w.kind, w.result])).toEqual([
      ["push-mutex", "acquired"],
      ["host-grant", "acquired"],
      ["build-lock", "acquired"],
      ["duress-valve", "acquired"],
      ["in-flight", "acquired"],
    ]);
    expect(steps(records)).toEqual([]);
  });

  test("one with no kind is a step once it lasts a second, and shorter is nothing", async () => {
    const { p, records } = start("build");
    p.markGranted();
    const short = askWait({ kind: "lock", name: "install" });
    short.blocked();
    const units = askWait({ kind: "grant-units" });
    units.blocked();
    const twin = askWait({ kind: "flight", run: "check type-check" });
    twin.blocked();
    await pause(50);
    short.end("acquired");
    await pause(1_100);
    // Live while it lasts, both at once, and never a `wait` event.
    expect(records.filter((r) => r.e === "step-start")).toHaveLength(2);
    units.end("acquired");
    twin.end("aborted");
    p.write();
    expect(steps(records)).toEqual([
      "waiting/own grant units",
      "waiting/same check type-check elsewhere",
    ]);
    for (const s of summaryOf(records).steps)
      expect(s.durationMs).toBeGreaterThanOrEqual(1_000);
    expect(summaryOf(records).waits).toEqual([]);
  });

  test("a slot asked for while another wait is open is a step, not a cut", async () => {
    const { p, records } = start("build");
    const first = askWait({ kind: "slot", pool: "cpu" });
    first.blocked();
    const second = askWait({ kind: "slot", pool: "cpu" });
    second.blocked();
    await pause(1_100);
    second.end("acquired");
    first.end("acquired");
    p.write();
    expect(summaryOf(records).waits).toHaveLength(1);
    expect(summaryOf(records).waits[0]?.result).toBe("acquired");
    expect(steps(records)).toEqual(["waiting/cpu slot"]);
  });

  test("a waiting step's end keeps the count of the work under way", async () => {
    const { p, records } = start("test");
    p.markGranted();
    p.progress({ done: 3, total: 9 });
    const wait = askWait({ kind: "lock", name: "deps install" });
    wait.blocked();
    await pause(1_100);
    wait.end("acquired");
    expect(foldOpLines(records).get("op-test")?.progress).toMatchObject({
      done: 3,
      total: 9,
    });
    p.write();
    expect(records.at(-1)?.e).toBe("completed");
  });

  test("a count goes on from one step to the next, and ends with the op", () => {
    const { p, records } = start("test");
    p.markGranted();
    const shown = () => foldOpLines(records).get("op-test")?.progress ?? null;
    const bun = p.openStep("bun:test");
    p.progress({ done: 3, total: 5 });
    // Owed, not written yet: at most one every 5 s.
    p.progress({ done: 4, total: 5 });
    bun.end();
    const vitest = p.openStep("vitest");
    expect(shown()).toMatchObject({ done: 4, total: 5 });
    vitest.end();
    p.write();
    expect(records.filter((e) => e.e === "count")).toHaveLength(2);
  });

  test("a test run's own units are not recorded", async () => {
    const { p, records } = start("test");
    const wait = askWait({ kind: "grant-units" });
    wait.blocked();
    await pause(1_100);
    wait.end("acquired");
    p.write();
    expect(steps(records)).toEqual([]);
  });

  test("the op ends mid-wait: it is in the terminal, and nothing follows", async () => {
    const { p, records } = start("build");
    const slot = askWait({ kind: "slot", pool: "cpu" });
    slot.blocked();
    const lock = askWait({ kind: "lock", name: "install" });
    lock.blocked();
    p.complete("failed");
    p.write();
    slot.end("acquired");
    askWait({ kind: "slot", pool: "cpu" }).end("acquired");
    await pause(1_100); // the lock's own second passes after the terminal
    lock.end("acquired");
    expect(records.at(-1)?.e).toBe("completed");
    expect(summaryOf(records).waits.map((w) => w.result)).toEqual(["aborted"]);
  });

  test("one had at once leaves another that is open as it was", () => {
    const { p, records } = start("build");
    const open = askWait({ kind: "slot", pool: "cpu" });
    open.blocked();
    askWait({ kind: "lock", name: "build" }).end("acquired");
    expect(foldOpLines(records).get("op-test")?.openWait?.kind).toBe(
      "host-grant",
    );
    open.end("acquired");
    p.write();
    expect(summaryOf(records).waits.map((w) => w.kind)).toEqual([
      "build-lock",
      "host-grant",
    ]);
  });

  test("an `onWait` that throws is said once and costs the record nothing", () => {
    const errors = spyOn(console, "error").mockImplementation(() => {});
    const records: OpEvent[] = [];
    const p = createOpProfiler("build", {
      ...baseOpts,
      sink: (r) => records.push(r),
      onWait: () => {
        throw new Error("boom");
      },
    });
    for (const name of ["build", "build"]) {
      const wait = askWait({ kind: "lock", name });
      wait.blocked();
      wait.end("acquired");
    }
    p.write();
    expect(errors).toHaveBeenCalledTimes(1);
    errors.mockRestore();
    expect(summaryOf(records).waits.map((w) => w.result)).toEqual([
      "acquired",
      "acquired",
    ]);
  });

  test("asked before the terminal, blocked after it: nothing follows", () => {
    const { p, records } = start("build");
    const wait = askWait({ kind: "slot", pool: "cpu" });
    p.write();
    wait.blocked();
    wait.end("acquired");
    expect(records.at(-1)?.e).toBe("completed");
  });
});

describe("who started the op, and what it runs", () => {
  afterEach(() => {
    unsetEnv("OP_STARTED_BY");
    unsetEnv("CONVERSATION_ID");
  });
  const record = (opts: { subject?: string; children?: boolean } = {}) => {
    const records: OpEvent[] = [];
    const p = createOpProfiler("e2e", {
      ...baseOpts,
      sink: (r) => records.push(r),
      ...opts,
    });
    p.markRequested();
    const told = readStartedBy();
    p.write();
    const summary = summaryOf(records);
    // The first line and the terminal say the same.
    const said = (of: object) =>
      Object.entries(of).filter(([key]) =>
        ["startedBy", "parentId", "subject"].includes(key),
      );
    expect(said(records[0]!)).toEqual(said(summary));
    return { summary, told, state: foldOpLines(records).get("op-test")! };
  };

  test("a job's child is equin's, and says so to its own children", () => {
    setStartedBy({ by: "equin", parent: "sjr-1" });
    const { summary, told, state } = record({
      subject: "scripts/y.ts",
      children: true,
    });
    expect(summary).toMatchObject({ startedBy: "equin", parentId: "sjr-1" });
    expect(state.identity).toMatchObject({
      startedBy: "equin",
      parentId: "sjr-1",
      subject: "scripts/y.ts",
    });
    expect(opOwner(state.identity!)).toBe("equin");
    expect(told).toEqual({ by: "equin", parent: "op-test" });
  });

  test("in a conversation it is the agent's, whatever it inherited", () => {
    setStartedBy({ by: "equin", parent: null });
    setEnv("CONVERSATION_ID", "conv-1");
    const { summary, told, state } = record({ children: true });
    expect("startedBy" in summary).toBe(false);
    expect(opOwner(state.identity!)).toBe("agent");
    expect(told).toEqual({ by: "agent", parent: "op-test" });
  });

  test("told nothing, or nonsense, it writes nothing and guesses nothing", () => {
    for (const raw of [null, "{{"]) {
      if (raw !== null) setEnv("OP_STARTED_BY", raw);
      const { summary, state } = record();
      for (const key of ["startedBy", "parentId", "subject"])
        expect(key in summary).toBe(false);
      expect(state.identity).toMatchObject({
        startedBy: null,
        parentId: null,
        subject: null,
      });
      expect(opOwner(state.identity!)).toBeNull();
    }
  });

  test("a build is its job's run, not a child of itself", () => {
    setStartedBy({ by: "user", parent: "op-test" });
    expect("parentId" in record().summary).toBe(false);
  });
});

describe("the check pass of a child process", () => {
  const until = async (ok: () => boolean): Promise<void> => {
    const deadline = performance.now() + 5_000;
    while (!ok()) {
      if (performance.now() > deadline) throw new Error("not within 5 s");
      await new Promise((r) => setTimeout(r, 10));
    }
  };

  test("its count shows while it runs and goes with it, other steps still open", async () => {
    const records: OpEvent[] = [];
    const p = createOpProfiler("build", {
      ...baseOpts,
      sink: (r) => records.push(r),
      children: true,
    });
    const state = () => foldOpLines(records).get("op-test")!;
    p.markGranted();
    const bundle = p.openStep("build:frontend/bundle");
    const pass = p.openStep("build:checks/pass");
    const child = connect(readEnv("OP_WAITS")!);
    child.write('{"e":"count","done":4,"total":41}\n');
    child.write(
      `{"e":"step","id":1,"name":"check/type-check","atMs":${Date.now()}}\n`,
    );
    await until(() => state().openSteps.length === 3);
    expect(state().progress).toEqual({ done: 4, total: 41 });
    child.destroy();
    await until(() => state().openSteps.length === 2);
    await until(() => state().progress === null);
    pass.end();
    bundle.end();
    p.complete("success");
    p.write();
    expect(records.at(-1)?.e).toBe("completed");
    expect(summaryOf(records).steps.map((s) => s.name)).toEqual([
      "check/type-check",
      "build:checks/pass",
      "build:frontend/bundle",
    ]);
  });

  test("a log that cannot be written costs neither the op nor the child", async () => {
    const errors = spyOn(console, "error").mockImplementation(() => {});
    let heard = 0;
    const p = createOpProfiler("push", {
      ...baseOpts,
      sink: (r) => {
        if (r.e === "requested" || r.e === "completed") return;
        heard++;
        throw new Error("disk full");
      },
      children: true,
    });
    p.markRequested();
    const child = connect(readEnv("OP_WAITS")!);
    child.write('{"e":"count","done":4,"total":41}\n');
    child.write('{"e":"step","id":1,"name":"check/a","atMs":1}\n');
    await until(() => heard > 0);
    child.end();
    await new Promise((r) => setTimeout(r, 50));
    p.complete("success");
    p.write();
    expect(heard).toBe(1);
    expect(errors).toHaveBeenCalledTimes(1);
    errors.mockRestore();
  });
});
