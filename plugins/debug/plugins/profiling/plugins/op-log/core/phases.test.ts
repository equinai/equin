import { describe, expect, test } from "bun:test";
import { emptyOpState } from "./internal/fold";
import {
  buildStepName,
  checkStepName,
  isDetailStep,
  OP_PHASES,
  phasesOf,
  waitingStepName,
  type OpPhase,
} from "./internal/phases";
import type { OpenStep, OpFoldState, OpWait, WaitKind } from "./internal/types";

const T0 = Date.parse("2026-12-21T23:18:38.445Z");
const at = (ms: number): string => new Date(T0 + ms).toISOString();

function op(
  kind: "push" | "build" | "check",
  over: Partial<OpFoldState> = {},
): OpFoldState {
  return {
    ...emptyOpState("op-1"),
    identity: {
      kind,
      opSlug: "att-x",
      branch: "claude-web/att-x",
      conversationId: null,
      lane: "interactive",
      mode: null,
      buildId: null,
      pid: 1,
      opportunistic: false,
      startedBy: null,
      parentId: null,
      subject: null,
    },
    requestedAt: at(0),
    ...over,
  };
}

const wait = (kind: WaitKind, atMs: number, wallMs: number): OpWait => ({
  kind,
  startMs: atMs,
  durationMs: wallMs,
  atMs,
  wallMs,
  reason: null,
  cycle: 0,
  result: "acquired",
});
const step = (name: string, atMs: number, durationMs: number) => ({
  name,
  startMs: 0,
  atMs,
  durationMs,
});
const open = (name: string, atMs: number, id = 1) => ({ id, name, atMs });

const states = (phases: OpPhase[]) =>
  Object.fromEntries(phases.map((p) => [p.id, p.state]));
const currentOf = (phases: OpPhase[]) =>
  phases.filter((p) => p.current).map((p) => p.id);
const phase = (phases: OpPhase[], id: string) =>
  phases.find((p) => p.id === id)!;

describe("the table", () => {
  test("a step group belongs to one phase, and a wait kind to one", () => {
    for (const phases of Object.values(OP_PHASES)) {
      const steps = phases.flatMap((p): string[] => [...p.steps]);
      const waits = phases.flatMap((p): string[] => [...p.waits]);
      expect(new Set(steps).size).toBe(steps.length);
      expect(new Set(waits).size).toBe(waits.length);
      for (const name of steps) expect(name).not.toContain("/");
    }
  });
});

describe("closed ops", () => {
  // Stored on main on 2026-12-21, before steps carried `atMs`.
  const stored = op("push", {
    grantedAt: at(20_872),
    completedAt: at(84_927),
    closedBy: "self",
    outcome: "success",
    totalMs: 84_927,
    holdMs: 64_055,
    waits: [wait("push-mutex", 1_775, 19_096), wait("host-grant", 20_873, 12)],
    steps: [
      { name: "normalize-inherited", startMs: 0, durationMs: 0 },
      { name: "fetch", startMs: 19, durationMs: 996 },
      { name: "ff-main", startMs: 1_573, durationMs: 39 },
      { name: "rebase", startMs: 1_683, durationMs: 823 },
      { name: "one-commit", startMs: 2_505, durationMs: 351 },
      { name: "land-boot", startMs: 2_905, durationMs: 1_886 },
      { name: "normalize", startMs: 4_858, durationMs: 11_035 },
      { name: "checks", startMs: 15_894, durationMs: 41_438 },
      { name: "push-branch", startMs: 57_332, durationMs: 4_115 },
      { name: "push-main", startMs: 61_447, durationMs: 2_415 },
      { name: "ff-merge", startMs: 63_863, durationMs: 163 },
    ],
  });

  test("a push stored before phases existed has all five", () => {
    const phases = phasesOf(stored, 0, null);
    expect(phases.map((p) => [p.id, p.state, p.elapsedMs, p.ownMs])).toEqual([
      ["prepare", "done", 0, 0],
      ["wait", "done", 19_108, 19_108],
      ["rebase", "done", 15_130, 15_130],
      ["checks", "done", 41_438, 41_438],
      ["publish", "done", 6_693, 6_693],
    ]);
    expect(currentOf(phases)).toEqual([]);
  });

  test("what a failed push never reached is skipped, not upcoming", () => {
    const failed = { ...stored, steps: stored.steps.slice(0, 8) };
    expect(states(phasesOf(failed, 0, null)).publish).toBe("skipped");
  });

  test("a killed op keeps its phases' times though it has no length", () => {
    const killed = op("push", {
      closedBy: "reconciler",
      interrupted: true,
      outcome: "error",
      totalMs: 0,
      steps: [step("checks", 5_000, 7_000)],
    });
    expect(phase(phasesOf(killed, 0, null), "checks").elapsedMs).toBe(7_000);
  });
});

describe("live ops", () => {
  test("a push just asked for: nothing is claimed", () => {
    const phases = phasesOf(op("push"), T0 + 50, null);
    expect(new Set(phases.map((p) => p.state))).toEqual(new Set(["upcoming"]));
    expect(currentOf(phases)).toEqual([]);
  });

  test("queued for the mutex", () => {
    const phases = phasesOf(
      op("push", {
        steps: [step("commit", 0, 1_000)],
        openWait: {
          kind: "push-mutex",
          startMs: 2_000,
          startedAt: at(2_000),
          reason: null,
          cycle: 0,
        },
      }),
      T0 + 10_000,
      null,
    );
    expect(states(phases)).toEqual({
      prepare: "done",
      wait: "waiting",
      rebase: "upcoming",
      checks: "upcoming",
      publish: "upcoming",
    });
    expect(currentOf(phases)).toEqual(["wait"]);
    expect(phase(phases, "wait").ownMs).toBe(8_000);
  });

  test("the running phase grows with now", () => {
    const s = op("push", {
      grantedAt: at(100),
      waits: [wait("push-mutex", 0, 100)],
      steps: [step("fetch", 200, 800)],
      openSteps: [open("checks", 5_000)],
    });
    expect(states(phasesOf(s, T0 + 9_000, null))).toEqual({
      prepare: "skipped",
      wait: "done",
      rebase: "done",
      checks: "running",
      publish: "upcoming",
    });
    expect(phase(phasesOf(s, T0 + 9_000, null), "checks").elapsedMs).toBe(
      4_000,
    );
  });

  test("between two steps, the op is still in the phase it reached", () => {
    const phases = phasesOf(
      op("push", { steps: [step("fetch", 200, 800)] }),
      T0 + 9_000,
      null,
    );
    expect(currentOf(phases)).toEqual(["rebase"]);
    expect(phase(phases, "rebase")).toMatchObject({
      state: "running",
      elapsedMs: 800,
    });
  });

  test("an older CLI past its wait claims no running phase", () => {
    const phases = phasesOf(
      op("push", {
        grantedAt: at(100),
        waits: [wait("push-mutex", 0, 100)],
      }),
      T0 + 60_000,
      null,
    );
    expect(states(phases)).toMatchObject({
      wait: "done",
      rebase: "upcoming",
      checks: "upcoming",
    });
    expect(currentOf(phases)).toEqual([]);
  });

  test("overlapping build phases both run; the furthest is the current one", () => {
    const phases = phasesOf(
      op("build", {
        waits: [wait("build-lock", 0, 100)],
        steps: [step(buildStepName("build:codegen", "docs"), 100, 900)],
        openSteps: [
          open(buildStepName("build:frontend", "viteBuild"), 1_000, 2),
          open(buildStepName("build:checks", "pass"), 1_000, 3),
          open(buildStepName("build:validation", "tsc"), 3_000, 4),
        ],
      }),
      T0 + 6_000,
      null,
    );
    expect(states(phases)).toEqual({
      wait: "done",
      generate: "done",
      check: "running",
      bundle: "running",
      deploy: "upcoming",
    });
    expect(currentOf(phases)).toEqual(["bundle"]);
    // Two open steps of one phase count their shared stretch once.
    expect(phase(phases, "check").elapsedMs).toBe(5_000);
  });

  test("parked mid-phase: that phase waits, and the wait is not its own time", () => {
    const phases = phasesOf(
      op("build", {
        openSteps: [
          open(buildStepName("build:checks", "pass"), 1_000, 1),
          open(buildStepName("build:frontend", "viteBuild"), 1_000, 2),
        ],
        openWait: {
          kind: "host-grant",
          startMs: 4_000,
          startedAt: at(4_000),
          reason: null,
          cycle: 0,
        },
      }),
      T0 + 10_000,
      null,
    );
    expect(phase(phases, "bundle")).toMatchObject({
      state: "waiting",
      current: true,
      elapsedMs: 9_000,
      ownMs: 3_000,
    });
    expect(phase(phases, "check")).toMatchObject({
      state: "running",
      ownMs: 9_000,
    });
    // Counted once: the wait phase does not have it too.
    expect(phase(phases, "wait").elapsedMs).toBe(0);
  });

  test("a build back in a wait after generating: the wait is where it is", () => {
    const phases = phasesOf(
      op("build", {
        waits: [wait("build-lock", 0, 100)],
        steps: [step(buildStepName("build:codegen", "docs"), 100, 900)],
        openWait: {
          kind: "duress-valve",
          startMs: 1_000,
          startedAt: at(1_000),
          reason: null,
          cycle: 0,
        },
      }),
      T0 + 5_000,
      null,
    );
    expect(states(phases)).toMatchObject({
      wait: "waiting",
      generate: "done",
      check: "upcoming",
    });
    expect(phase(phases, "wait").ownMs).toBe(4_100);
  });

  test("machine sleep is in no phase", () => {
    const s = op("push", {
      openSteps: [open("checks", 1_000)],
      steps: [step("fetch", 0, 500)],
      sleepStamp: { boot: "b", asleepMs: 0, atMs: T0 + 1_000 },
    });
    const phases = phasesOf(s, T0 + 3_600_000 + 5_000, {
      boot: "b",
      asleepMs: 3_600_000,
      wakeAtMs: T0 + 3_600_000 + 2_000,
    });
    expect(phase(phases, "checks").elapsedMs).toBe(4_000);
  });

  test("a step no phase lists counts in none, and moves nothing", () => {
    const phases = phasesOf(
      op("push", { openSteps: [open("from-the-future", 0)] }),
      T0 + 1_000,
      null,
    );
    expect(currentOf(phases)).toEqual([]);
    expect(phases.every((p) => p.elapsedMs === 0)).toBe(true);
  });

  test("a slow check, beside its pass, moves nothing and is counted once", () => {
    const live = (openSteps: OpenStep[]) =>
      phasesOf(op("push", { openSteps }), T0 + 60_000, null);
    const pass = open("checks", 1_000);
    expect(live([pass, open(checkStepName("type-check"), 5_000)])).toEqual(
      live([pass]),
    );
    expect(isDetailStep(checkStepName("type-check"))).toBe(true);
    expect(isDetailStep(waitingStepName("build lock"))).toBe(true);
    for (const name of ["checks", "check", "build:checks/pass", "vitest"])
      expect(isDetailStep(name)).toBe(false);
  });

  test("a kind without phases, or a headless op, has none", () => {
    expect(phasesOf(op("check"), T0, null)).toEqual([]);
    expect(phasesOf(emptyOpState("x"), T0, null)).toEqual([]);
  });
});
