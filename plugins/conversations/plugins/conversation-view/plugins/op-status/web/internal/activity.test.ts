import { describe, expect, test } from "bun:test";
import type {
  OpRow,
  UsualDurations,
} from "@plugins/debug/plugins/profiling/plugins/op-log/plugins/op-store/core";
import type { RunningJob } from "@plugins/infra/plugins/jobs/plugins/supervised-job/plugins/running/core";
import { MAIN_WORKTREE_NAME } from "@plugins/infra/plugins/namespace/core";
import type { ActivityRow } from "../../core";
import { opInFlight, type OpInFlightSpec } from "./op-in-flight";
import { activityRows, othersCount, readOwnOp, slowAgainst } from "./activity";

const NOW = Date.parse("2026-12-22T10:00:00.000Z");
const clocks = { now: NOW, sleepNow: null };
const op = (spec: OpInFlightSpec): OpRow => opInFlight(NOW, spec);

const USUAL: UsualDurations = {
  kinds: [
    {
      kind: "push",
      totalMs: 90_000,
      phases: [
        { id: "prepare", ownMs: 4_000 },
        { id: "rebase", ownMs: 14_000 },
        { id: "checks", ownMs: 46_000 },
        { id: "publish", ownMs: 6_000 },
      ],
    },
    {
      kind: "build",
      totalMs: 180_000,
      phases: [{ id: "bundle", ownMs: 38_000 }],
    },
  ],
};

const holder = op({ opId: "holder", kind: "push", slug: "att-h", phases: [4, 26, 38, 20] }); // prettier-ignore
const slowHolder = op({ opId: "holder", kind: "push", slug: "att-h", phases: [4, 26, 38, 611] }); // prettier-ignore
const first = op({ opId: "first", kind: "push", slug: "att-1", phases: [5, 433] }); // prettier-ignore
const second = op({ opId: "second", kind: "push", slug: "att-2", phases: [93, 212] }); // prettier-ignore
const preparing = op({ opId: "prep", kind: "push", slug: "att-p", phases: [900] }); // prettier-ignore

const rowsOf = (
  ops: OpRow[],
  over: Partial<Parameters<typeof activityRows>[0]> = {},
): ActivityRow[] =>
  activityRows({
    ops,
    jobs: [],
    usual: USUAL,
    titleBySlug: {},
    selfSlug: "att-1",
    clocks,
    ...over,
  });
const only = (spec: OpInFlightSpec): ActivityRow => rowsOf([op(spec)])[0]!;
const current = (row: ActivityRow) =>
  row.steps.find((s) => s.when === "current");
const tones = (row: ActivityRow) => row.segments.map((s) => s.tone);

describe("the groups and their order", () => {
  test("the push queue: the one landing, the line by who joined first, then those not in it", () => {
    // `prep` was asked for long before everyone and is still last.
    const rows = rowsOf([preparing, second, first, slowHolder]);
    expect(rows.map((r) => r.id)).toEqual([
      "holder",
      "first",
      "second",
      "prep",
    ]);
    expect(rows.map((r) => r.status)).toEqual([
      "Landing, checks",
      "1st in line",
      "2nd in line",
      "Preparing",
    ]);
  });

  test("a sidequest push that queued first stands behind the main-track ones", () => {
    const sidequest = op({ opId: "side", kind: "push", slug: "att-1", phases: [5, 900], waitPriority: "low" }); // prettier-ignore
    const main = op({ opId: "main", kind: "push", slug: "att-m", phases: [5, 30], waitPriority: "normal" }); // prettier-ignore
    const ops = [sidequest, main, holder];
    expect(rowsOf(ops).map((r) => [r.id, r.status])).toEqual([
      ["holder", "Landing, checks"],
      ["main", "1st in line"],
      ["side", "2nd in line"],
    ]);
    // The holder's 26 + 6 s, then a 66 s landing for each of the two.
    expect(readOwnOp(sidequest, { ops, usual: USUAL, clocks })).toMatchObject({
      headline: "2nd in line to land",
      detail: "about 3 min left",
    });
  });

  test("the work by kind: running before waiting, each by age; the background last, with the idle runs", () => {
    const job: RunningJob = {
      id: "job",
      title: "Copy the database for a new agent",
      doing: "Copying",
      startedAt: new Date(NOW - 17_000),
    };
    const rows = rowsOf(
      [
        op({ opId: "waits", kind: "test", slug: "a", waited: 900 }),
        op({ opId: "young", kind: "check", slug: "b", waited: 0, ran: 5 }),
        op({ opId: "idle", kind: "test", slug: "main", waited: 0, ran: 116, opportunistic: true }), // prettier-ignore
        op({ opId: "browser", kind: "e2e", slug: "c", waited: 1, ran: 50 }),
        op({ opId: "old", kind: "test", slug: "d", waited: 1, ran: 90 }),
        op({ opId: "script", kind: "script", slug: "e", waited: 0, ran: 700 }),
        op({ opId: "build", kind: "build", slug: "f", phases: [0, 9] }),
        first,
      ],
      {
        jobs: [
          job,
          // Its child records an op: that op is the row.
          { ...job, id: "own-op", title: null, doing: null },
        ],
      },
    );
    expect(rows.map((r) => [r.section, r.id])).toEqual([
      ["push", "first"],
      ["build", "build"],
      ["check", "young"],
      ["test", "old"],
      ["test", "browser"],
      ["test", "waits"],
      ["other", "script"],
      ["background", "idle"],
      ["background", "job"],
    ]);
    expect(rows.at(-2)?.title).toBe("Run main's tests while idle");
    expect(rows.at(-1)).toMatchObject({
      title: "Copy the database for a new agent",
      status: "Copying",
      elapsed: 17_000,
      opId: null,
    });
    // The background is nobody's work: not among the others.
    expect(othersCount(rows, "first")).toBe(6);
  });

  test("a script shows once it has run ten seconds", () => {
    const script = (ran: number) =>
      rowsOf([op({ opId: "s", kind: "script", slug: "a", waited: 0, ran })]);
    expect(script(9)).toEqual([]);
    expect(script(10).map((r) => r.status)).toEqual(["Running"]);
  });

  test("what equin started is background, main's build included; an agent's is not", () => {
    const rows = rowsOf([
      op({ opId: "main", kind: "build", slug: MAIN_WORKTREE_NAME, phases: [1, 9], startedBy: "equin" }), // prettier-ignore
      op({ opId: "budget", kind: "e2e", slug: MAIN_WORKTREE_NAME, waited: 0, ran: 5, startedBy: "equin", subject: "some/e2e/switch-budget.ts" }), // prettier-ignore
      // Inherited from the job that started the agent: the conversation wins.
      op({ opId: "agent", kind: "build", slug: "att-1", conversationId: "conv-1", phases: [1, 9], startedBy: "equin" }), // prettier-ignore
      op({ opId: "user", kind: "test", slug: MAIN_WORKTREE_NAME, waited: 0, ran: 5, startedBy: "user" }), // prettier-ignore
      op({ opId: "untold", kind: "check", slug: MAIN_WORKTREE_NAME, waited: 0, ran: 5 }), // prettier-ignore
      op({ opId: "push", kind: "push", slug: "att-2", phases: [4], startedBy: "equin" }), // prettier-ignore
    ]);
    expect(rows.map((r) => [r.section, r.id, r.title])).toEqual([
      ["push", "push", "Push in att-2"],
      ["build", "agent", "Build in att-1"],
      ["check", "untold", "Check in main"],
      ["test", "user", "Test run in main"],
      ["background", "main", "Build main"],
      ["background", "budget", "Browser run: switch-budget"],
    ]);

    expect(current(rows[4]!)?.detail).toBe("Run by equin, not by an agent");
    expect(current(rows[5]!)?.detail).toBe("switch-budget.ts");
  });

  test("a script run says which: beside its conversation's title, or as its own", () => {
    const spec = { kind: "e2e", slug: "a", waited: 0, ran: 5, subject: "some/e2e/compare-diff.ts" } as const; // prettier-ignore
    const [titled] = rowsOf([op({ opId: "e", ...spec })], {
      titleBySlug: { a: "Match the prototype" },
    });
    expect(titled?.title).toBe("Match the prototype");
    expect(current(titled!)?.detail).toBe("compare-diff.ts");
    expect(only({ opId: "e", ...spec }).title).toBe(
      "Browser run: compare-diff",
    );
  });

  test("the count of a push or build is its checks', on their own step", () => {
    const progress = { done: 29, total: 41 };
    const details = (row: OpRow) =>
      rowsOf([row])[0]!.steps.flatMap((s) =>
        s.detail === null ? [] : [[s.id, s.when, s.detail]],
      );
    const push = op({ opId: "p", kind: "push", slug: "a", phases: [4, 0, 9, 30], progress }); // prettier-ignore
    expect(details(push)).toEqual([["checks", "current", "29 of 41 checks"]]);
    const checking = op({ opId: "b", kind: "build", slug: "a", phases: [1, 9, 30], progress }); // prettier-ignore
    expect(details(checking)).toEqual([["check", "current", "29 of 41 checks"]]); // prettier-ignore
    // It bundles while its checks run.
    const both: OpRow = {
      ...checking,
      openSteps: [
        ...checking.openSteps,
        { id: 99, name: "build:frontend/artifacts", atMs: 12_000 },
      ],
    };
    expect(details(both)).toEqual([["check", "past", "29 of 41 checks"]]);
    // Past them the count is gone, and nothing is said of it.
    const bundling = op({ opId: "b", kind: "build", slug: "a", phases: [1, 9, 30, 5] }); // prettier-ignore
    expect(details(bundling)).toEqual([]);
  });

  test("background jobs not known yet add nothing", () => {
    expect(rowsOf([first], { jobs: null }).map((r) => r.id)).toEqual(["first"]);
  });
});

describe("a row", () => {
  test("a phased op: a segment per phase, the current one toned by its state", () => {
    const [landing, waiting] = rowsOf([holder, first]);
    expect(tones(landing!)).toEqual(["done", "done", "done", "running", "upcoming"]); // prettier-ignore
    expect(tones(waiting!)).toEqual(["done", "waiting", "upcoming", "upcoming", "upcoming"]); // prettier-ignore
    expect(waiting!.state).toBe("waiting");
  });

  test("slow: past a minute and past three times its usual, and it says so", () => {
    const row = rowsOf([slowHolder])[0]!;
    expect(row.slow).toBe(true);
    expect(tones(row)[3]).toBe("slow");
    expect(current(row)).toMatchObject({ label: "Checks", ms: 611_000, usualMs: 46_000 }); // prettier-ignore
    // Its usual not known, nothing is slow.
    const unknown = rowsOf([slowHolder], { usual: null })[0]!;
    expect(unknown.slow).toBe(false);
    expect(current(unknown)).toMatchObject({ label: "Checks", usualMs: null });
  });

  test("a wait is never slow", () => {
    expect(rowsOf([first])[0]!.slow).toBe(false);
  });

  test("a counted run: one segment filled to the share done", () => {
    const row = only({ opId: "c", kind: "check", slug: "a", waited: 8, ran: 33, progress: { done: 29, total: 41 } }); // prettier-ignore
    expect(row.status).toBe("Checking, 29 of 41");
    expect(row.segments).toEqual([{ tone: "running", share: 29 / 41 }]);
    expect(row.steps.map((s) => [s.label, s.ms, s.detail])).toEqual([
      ["Wait", 8_000, null],
      ["Checking", 33_000, "29 of 41 checks"],
    ]);
  });

  test("nothing counted yet is no share, never a full bar", () => {
    const row = only({ opId: "c", kind: "test", slug: "a", waited: 0, ran: 3, progress: { done: 0, total: 0 } }); // prettier-ignore
    expect(row.segments).toEqual([{ tone: "running", share: null }]);
  });

  test("an older CLI's push says it is landing and claims no phase", () => {
    const row = only({ opId: "o", kind: "push", slug: "a", waited: 30, ran: 40 }); // prettier-ignore
    expect(row.status).toBe("Landing");
    expect(tones(row)).toEqual(["running"]);
  });

  test("between two phases: what is behind it is drawn, no phase is claimed", () => {
    // Its wait is over (closed, granted) and nothing it does now is written yet.
    const { openWait } = first;
    const between: OpRow = {
      ...first,
      openWait: null,
      grantedAt: new Date(NOW),
      waits: [
        {
          ...openWait!,
          durationMs: 433_000,
          result: "acquired",
          atMs: 5_000,
          wallMs: 433_000,
        },
      ],
    };
    const row = rowsOf([between])[0]!;
    expect(row.status).toBe("Landing");
    expect(tones(row)).toEqual(["done", "done", "upcoming", "upcoming", "upcoming"]); // prettier-ignore
  });

  test("the waiting tooltip says why, with its place in the line", () => {
    const rows = rowsOf([slowHolder, first, second]);
    const why = (row: ActivityRow | undefined) => current(row!)?.detail;
    expect(why(rows[1])).toBe("Queued behind another push");
    expect(why(rows[2])).toBe("Queued behind 2 pushes");
    // Its turn, nobody landing: nothing to count, so the wait's own words.
    expect(why(rowsOf([first])[0])).toBe("Queued behind another push · next in line"); // prettier-ignore
    const held = only({ opId: "b", kind: "build", slug: "a", phases: [40], waitKind: "duress-valve", waitReason: "loadRatio", cycle: 2 }); // prettier-ignore
    expect(why(held)).toContain("(loadRatio) · requeue #2");
    expect(held.status).toBe("Waiting to build");
  });

  test("the tooltip counts by the queue's own order: a sidequest push stands behind", () => {
    const sidequest = op({ opId: "side", kind: "push", slug: "s", phases: [5, 900], waitPriority: "low" }); // prettier-ignore
    const main = op({ opId: "main", kind: "push", slug: "m", phases: [5, 30], waitPriority: "normal" }); // prettier-ignore
    const rows = rowsOf([sidequest, main, holder]);
    expect(rows.map((r) => [r.id, current(r)?.detail])).toEqual([
      ["holder", null],
      ["main", "Queued behind another push"],
      ["side", "Queued behind 2 pushes"],
    ]);
  });

  test("the tooltip's phases: past, skipped, the current one, the usual of those ahead", () => {
    const row = only({ opId: "p", kind: "push", slug: "a", phases: [4, 0, 22, 16] }); // prettier-ignore
    expect(row.steps.map((s) => [s.label, s.ms, s.skipped, s.usualMs])).toEqual(
      [
        ["Prepare", 4_000, false, null],
        ["Wait", null, true, null],
        ["Rebase", 22_000, false, null],
        ["Checks", 16_000, false, 46_000],
        ["Publish", null, false, 6_000],
      ],
    );
    // Unknown is never a zero.
    const unknown = rowsOf([holder], { usual: null })[0]!;
    expect(unknown.steps.map((s) => s.usualMs)).toEqual([null, null, null, null, null]); // prettier-ignore
  });

  test("a run without phases that waits lists its wait alone", () => {
    const row = only({ opId: "t", kind: "test", slug: "a", waited: 164 });
    expect(row.steps.map((s) => s.label)).toEqual(["Wait"]);
  });

  test("the title: the conversation's, else what and where", () => {
    const [row] = rowsOf([first], { titleBySlug: { "att-1": "Fix the tabs" } });
    expect([row!.title, row!.isSelf]).toEqual(["Fix the tabs", true]);
    expect(rowsOf([second])[0]!.title).toBe("Push in att-2");
  });
});

describe("the own op", () => {
  const read = (
    own: OpRow,
    ops: OpRow[],
    usual: UsualDurations | null = USUAL,
  ) =>
    // prettier-ignore
    readOwnOp(own, { ops, usual, clocks });
  const said = (own: OpRow, ops: OpRow[], usual?: UsualDurations | null) => {
    const { headline, detail } = read(own, ops, usual);
    return [headline, detail];
  };

  test("next to land: what the current push has left, plus its own landing", () => {
    // checks 20 of 46 → 26 + publish 6, then 14 + 46 + 6.
    expect(said(first, [holder, first])).toEqual(["Next to land", "about 2 min left"]); // prettier-ignore
  });

  test("behind a push that is late, it counts from that push's end", () => {
    expect(said(first, [slowHolder, first])).toEqual([
      "Next to land",
      "about 1 min after the current push",
    ]);
  });

  test("further back: a whole landing for each push ahead", () => {
    expect(said(second, [slowHolder, first, second])).toEqual([
      "2nd in line to land",
      "about 2 min after the current push",
    ]);
  });

  test("no estimate while a usual duration it needs is unknown", () => {
    expect(said(first, [holder, first], null)).toEqual(["Next to land", null]);
    const noChecks: UsualDurations = {
      kinds: [
        {
          kind: "push",
          totalMs: 1,
          phases: USUAL.kinds[0]!.phases.filter((p) => p.id !== "checks"),
        },
      ],
    };
    expect(said(first, [holder, first], noChecks)[1]).toBeNull();
  });

  test("landing, late, preparing", () => {
    expect(said(holder, [holder])).toEqual(["Pushing", "under a minute left"]);
    expect(said(slowHolder, [slowHolder])).toEqual(["Pushing", "longer than usual"]); // prettier-ignore
    expect(said(preparing, [preparing])[0]).toBe("Preparing to push");
  });

  test("a push that holds the queue and waits for a CPU slot says so, never a place", () => {
    const held = { ...holder, openWait: op({ opId: "w", kind: "check", slug: "w", waited: 9 }).openWait }; // prettier-ignore
    const ahead = op({ opId: "a", kind: "check", slug: "a", waited: 90 });
    const own = readOwnOp(held, { ops: [held, ahead], usual: USUAL, clocks });
    expect(own).toMatchObject({
      headline: "Pushing",
      detail: "waiting for a host CPU grant",
    });
  });

  test("a build: what its usual leaves; nothing once past it", () => {
    const build = (seconds: number) =>
      op({ opId: "b", kind: "build", slug: "a", phases: [0, 21, seconds] });
    expect(said(build(30), [])).toEqual(["Building", "about 2 min left"]);
    expect(said(build(400), [])).toEqual(["Building", null]);
  });

  test("a run that waits: its place, or why when there is no line", () => {
    const test_ = op({ opId: "t", kind: "test", slug: "a", waited: 5 });
    const ahead = op({ opId: "u", kind: "test", slug: "b", waited: 50 });
    expect(said(test_, [test_, ahead])).toEqual(["Waiting to test", "2nd in line"]); // prettier-ignore
    const held = op({ opId: "d", kind: "build", slug: "a", phases: [40], waitKind: "duress-valve" }); // prettier-ignore
    expect(said(held, [held])[1]).toStartWith("held: host under duress");
    const locked = op({ opId: "b", kind: "build", slug: "a", phases: [40] });
    expect(said(locked, [locked])).toEqual([
      "Waiting to build",
      "queued behind another build in this worktree",
    ]);
  });

  test("its steps: past times, the current one, the usual of those ahead", () => {
    const steps = read(first, [holder, first]).steps;
    expect(steps.map((s) => [s.label, s.when, s.ms, s.usualMs])).toEqual([
      ["Prepare", "past", 5_000, null],
      ["Wait", "current", 433_000, null],
      ["Rebase", "upcoming", null, 14_000],
      ["Checks", "upcoming", null, 46_000],
      ["Publish", "upcoming", null, 6_000],
    ]);
  });

  test("a run without phases has a wait and a run", () => {
    const check = op({ opId: "c", kind: "check", slug: "a", waited: 8, ran: 33, progress: { done: 1, total: 4 } }); // prettier-ignore
    const { detail, steps } = read(check, [check]);
    expect(detail).toBe("1 of 4");
    expect(steps.map((s) => [s.label, s.when, s.segment.tone])).toEqual([
      ["Wait", "past", "done"],
      ["Run", "current", "running"],
    ]);
  });
});

test("slowAgainst: both bounds must be passed", () => {
  expect(slowAgainst(59_000, 1_000)).toBeNull();
  expect(slowAgainst(61_000, 1_000)).toBe(1_000);
  expect(slowAgainst(100_000, 46_000)).toBeNull();
  expect(slowAgainst(139_000, 46_000)).toBe(46_000);
  expect(slowAgainst(999_000, null)).toBeNull();
});
