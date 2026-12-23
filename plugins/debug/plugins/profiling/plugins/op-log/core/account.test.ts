import { describe, expect, test } from "bun:test";
import { accountOf } from "./internal/account";
import { foldOpLines, toOpRecords } from "./internal/fold";
import type { OpEvent, OpRecord, OpStep, OpWait } from "./internal/types";

const T0 = "2026-12-23T00:00:00.000Z";
type Input = Parameters<typeof accountOf>[0];

const step = (name: string, atMs: number, durationMs: number): OpStep => ({
  name,
  startMs: atMs,
  atMs,
  durationMs,
});
const wait = (atMs: number, wallMs: number): OpWait => ({
  kind: "host-grant",
  startMs: atMs,
  durationMs: wallMs,
  atMs,
  wallMs,
  reason: null,
  cycle: 0,
  result: "acquired",
});
const sleep = (startMs: number, durationMs: number) => ({
  startMs,
  durationMs,
  approx: false,
});
const record = (over: Partial<OpRecord>): Input => ({
  requestedAt: T0,
  grantedAt: T0,
  totalMs: 100_000,
  waitMs: 0,
  asleepMs: 0,
  steps: [],
  waits: [],
  sleeps: [],
  ...over,
});

function told(input: Input) {
  const account = accountOf(input);
  if (account.kind !== "told")
    throw new Error(`expected told: ${account.kind}`);
  return account;
}

describe("accountOf", () => {
  test("the holes before, between and after the steps", () => {
    const a = told(
      record({ steps: [step("a", 5_000, 20_000), step("b", 40_000, 50_000)] }),
    );
    expect(a.gaps).toEqual([
      { startMs: 0, durationMs: 5_000 },
      { startMs: 25_000, durationMs: 15_000 },
      { startMs: 90_000, durationMs: 10_000 },
    ]);
    expect(a.unaccountedMs).toBe(30_000);
    expect(a.workMs).toBe(70_000);
  });

  test("steps that overlap count once", () => {
    const a = told(
      record({
        steps: [
          step("a", 0, 60_000),
          step("b", 10_000, 80_000),
          step("check/slow", 20_000, 10_000),
        ],
      }),
    );
    expect(a.gaps).toEqual([{ startMs: 90_000, durationMs: 10_000 }]);
  });

  test("a wait and a sleep explain their time, and the four add up", () => {
    const input = record({
      steps: [step("a", 0, 20_000)],
      waits: [wait(20_000, 30_000)],
      waitMs: 30_000,
      sleeps: [sleep(60_000, 10_000)],
      asleepMs: 10_000,
    });
    const a = told(input);
    expect(a.gaps).toEqual([
      { startMs: 50_000, durationMs: 10_000 },
      { startMs: 70_000, durationMs: 30_000 },
    ]);
    expect(a.workMs + a.unaccountedMs + input.waitMs + input.asleepMs).toBe(
      input.totalMs,
    );
  });

  test("a step the machine slept through runs on past the sleep", () => {
    const a = told(
      record({
        steps: [step("a", 0, 90_000)],
        sleeps: [sleep(30_000, 10_000)],
        asleepMs: 10_000,
      }),
    );
    expect(a.gaps).toEqual([]);
    expect(a.workMs).toBe(90_000);
  });

  test("a hole under a second stays in the work", () => {
    const a = told(
      record({ steps: [step("a", 0, 50_000), step("b", 50_999, 49_001)] }),
    );
    expect(a.unaccountedMs).toBe(0);
    expect(a.workMs).toBe(100_000);
  });

  test("a recorded wait outside every step explains its time", () => {
    const a = told(
      record({
        steps: [
          step("a", 0, 50_000),
          step("waiting/build lock", 50_000, 50_000),
        ],
      }),
    );
    expect(a.gaps).toEqual([]);
  });

  test("an op without steps claims no hole", () => {
    expect(accountOf(record({ waitMs: 10_000 }))).toEqual({
      kind: "no-steps",
      workMs: 90_000,
    });
    // A script's only step is a wait: still nothing broken down.
    expect(
      accountOf(record({ steps: [step("waiting/x", 0, 5_000)] })).kind,
    ).toBe("no-steps");
  });

  test("an older writer's steps have no reliable place", () => {
    expect(
      accountOf(
        record({ steps: [{ name: "checks", startMs: 0, durationMs: 1_000 }] }),
      ).kind,
    ).toBe("unplaced");
  });

  test("a killed op, which has no length, has no hole", () => {
    expect(
      told(record({ totalMs: 0, steps: [step("a", 0, 9_000)] })).gaps,
    ).toEqual([]);
  });

  // Through the real fold, whose split of the total this must agree with: the
  // machine slept 20 s inside a 50 s wait, so the wait's two clocks differ.
  test("agrees with the fold when a nap falls inside a wait", () => {
    const boot = "boot-1";
    const base = Date.parse(T0);
    const event = (
      seq: number,
      wallMs: number,
      asleepMs: number,
      body: object,
    ): OpEvent =>
      ({
        v: 2,
        opId: "op-1",
        seq,
        at: new Date(base + wallMs).toISOString(),
        t: wallMs - asleepMs,
        sleep: {
          boot,
          asleepMs,
          ...(asleepMs > 0 ? { wakeAtMs: base + 50_000 } : {}),
        },
        ...body,
      }) as OpEvent;
    const lines = [
      event(1, 0, 0, {
        e: "requested",
        kind: "build",
        opSlug: "att-x",
        branch: "claude-web/att-x",
        conversationId: null,
        lane: "background",
        mode: null,
        buildId: null,
        pid: 1,
      }),
      event(2, 0, 0, {
        e: "step-start",
        step: 1,
        name: "build:setup/a",
        atMs: 0,
      }),
      event(3, 10_000, 0, {
        e: "step-end",
        step: 1,
        name: "build:setup/a",
        startMs: 0,
        durationMs: 10_000,
        atMs: 0,
      }),
      event(4, 15_000, 0, {
        e: "wait-start",
        wait: "host-grant",
        reason: null,
        cycle: 0,
      }),
      event(5, 65_000, 20_000, {
        e: "wait-end",
        wait: "host-grant",
        startMs: 15_000,
        durationMs: 30_000,
        result: "acquired",
        reason: null,
        cycle: 0,
      }),
    ];
    const [op] = toOpRecords(foldOpLines(lines).values(), base + 75_000, null);
    if (op === undefined) throw new Error("the op did not fold");
    expect([op.waitMs, op.asleepMs, op.totalMs]).toEqual([
      30_000, 20_000, 75_000,
    ]);
    const a = told(op);
    expect(a.gaps).toEqual([
      { startMs: 10_000, durationMs: 5_000 },
      { startMs: 65_000, durationMs: 10_000 },
    ]);
    expect(a.workMs).toBe(10_000);
    expect(a.workMs + a.unaccountedMs + op.waitMs + op.asleepMs).toBe(
      op.totalMs,
    );
  });
});
