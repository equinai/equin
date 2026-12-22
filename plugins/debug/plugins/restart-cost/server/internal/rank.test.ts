import { describe, expect, test } from "bun:test";
import type { HeldFinding } from "@plugins/debug/plugins/slow-ops/server";
import { foldHeld, isRestartCost } from "./fold";
import { rankDay, splitInWords, utcDayBounds, type DayRow } from "./rank";

function held(
  over: Partial<HeldFinding["finding"]> = {},
  via: HeldFinding["via"] = "restart",
): HeldFinding {
  return {
    via,
    finding: {
      source: "slow-op",
      seenBy: { by: "server" },
      key: "loader prototypes.list",
      what: "loader prototypes.list 4000ms (threshold 2000ms)",
      ms: 4000,
      startMs: 0,
      endMs: 4000,
      ...over,
    },
  };
}

function row(over: Partial<DayRow>): DayRow {
  return {
    boot: "b1",
    readyAt: new Date("2026-12-02T10:00:00Z"),
    commit: "c1",
    source: "slow-op",
    op: "loader prototypes.list",
    count: 1,
    totalMs: 4000,
    maxMs: 4000,
    calls: 0,
    splitMs: 0,
    cpuMs: 0,
    stalledMs: 0,
    dbMs: 0,
    ioMs: 0,
    otherAwaitedMs: 0,
    queued: false,
    sample: "s",
    ...over,
  };
}

describe("isRestartCost", () => {
  test("only a server finding held in the restart replay counts", () => {
    expect(isRestartCost(held())).toBe(true);
    // A tab's item: that tab's latency, once per tab — never summed.
    expect(
      isRestartCost(held({ seenBy: { by: "tab", during: "w" } }, "tab")),
    ).toBe(false);
  });
});

describe("foldHeld", () => {
  test("sums per (source, op), keeps the max and the newest message", () => {
    const [a, b] = foldHeld([
      held({ ms: 1000, what: "first" }),
      held({ ms: 3000, what: "second" }),
      held({
        source: "op-rate",
        key: "loader prototypes.list",
        ms: undefined,
        calls: { count: 40, ownMs: 500 },
      }),
    ]);
    expect(a).toMatchObject({
      source: "slow-op",
      count: 2,
      totalMs: 4000,
      maxMs: 3000,
      calls: 0,
      sample: "second",
      splitMs: 0,
    });
    // A count's cost is its calls' own time.
    expect(b).toMatchObject({ source: "op-rate", calls: 40, totalMs: 500 });
    expect(a!.queued).toBe(false);
  });

  test("sums the own-time split by part, only over findings that carry one", () => {
    const [d] = foldHeld([
      held({
        ms: 3000,
        ownSplit: {
          cpuMs: 1000,
          stalledMs: 500,
          sharedMs: 0,
          awaitedMs: { db: 1200, io: 200, remote: 100 },
        },
      }),
      held({ ms: 2000 }),
    ]);
    expect(d).toMatchObject({
      totalMs: 5000,
      splitMs: 3000,
      cpuMs: 1000,
      stalledMs: 500,
      dbMs: 1200,
      ioMs: 200,
      otherAwaitedMs: 100,
    });
  });

  test("a long op name is cut, so one op stays one row", () => {
    const [d] = foldHeld([held({ key: "x".repeat(1000) })]);
    expect(d!.op.length).toBe(300);
  });
});

describe("rankDay", () => {
  test("totals each op over the day's restarts, largest first, per-restart over the restarts it ran in", () => {
    const ranked = rankDay(
      "2026-12-02",
      [
        row({ boot: "b1", totalMs: 6000 }),
        row({ boot: "b2", totalMs: 8000, maxMs: 8000 }),
        row({ boot: "b1", op: "wait spawn:git", totalMs: 30_000, count: 50 }),
      ],
      10,
    );
    expect(ranked.map((r) => r.payload.op)).toEqual([
      "wait spawn:git",
      "loader prototypes.list",
    ]);
    const p = ranked[1]!.payload;
    expect(p).toMatchObject({
      rank: 2,
      totalMs: 14_000,
      restarts: 2,
      dayRestarts: 10,
      perRestartMs: 7000,
      maxMs: 8000,
      dayTotalMs: 44_000,
      dayOps: 2,
    });
    expect(p.others).toEqual([
      {
        rank: 1,
        source: "slow-op",
        op: "wait spawn:git",
        totalMs: 30_000,
        restarts: 1,
      },
    ]);
    expect(ranked[1]!.message).toBe(
      "loader prototypes.list — 14.0s held across 2 of 10 restarts on 2026-12-02 (7.0s per restart it ran in; #2 of the day)",
    );
  });

  test("a queue gate is never ranked: it is the recovery report's evidence", () => {
    const ranked = rankDay(
      "2026-12-02",
      [
        row({ op: "wait read-admit", queued: true, totalMs: 5_000_000 }),
        row({ op: "loader prototypes.list", totalMs: 20_000 }),
      ],
      1,
    );
    expect(
      ranked.map((r) => [r.payload.measure, r.payload.rank, r.payload.op]),
    ).toEqual([["work", 1, "loader prototypes.list"]]);
    expect(ranked[0]!.payload).toMatchObject({
      dayTotalMs: 20_000,
      others: [],
    });
  });

  test("an op under the day's floor files nothing, and the top is capped", () => {
    const rows = Array.from({ length: 14 }, (_, i) =>
      row({ op: `op${i}`, totalMs: 11_000 + i }),
    );
    rows.push(row({ op: "small", totalMs: 9_999 }));
    const ranked = rankDay("2026-12-02", rows, 1);
    expect(ranked).toHaveLength(10);
    expect(ranked[0]!.payload.op).toBe("op13");
    expect(ranked.some((r) => r.payload.op === "small")).toBe(false);
  });

  test("the occurrence names the code of the newest restart the op was held in", () => {
    const [r] = rankDay(
      "2026-12-02",
      [
        row({
          boot: "b2",
          readyAt: new Date("2026-12-02T20:00:00Z"),
          commit: "new",
          sample: "late",
          totalMs: 6000,
        }),
        row({
          boot: "b1",
          readyAt: new Date("2026-12-02T08:00:00Z"),
          commit: "old",
          sample: "early",
          totalMs: 6000,
        }),
      ],
      2,
    );
    expect(r!.commit).toBe("new");
    expect(r!.payload.sample).toBe("late");
  });

  test("carries the split only when some finding had one, and calls only for a count", () => {
    const [plain] = rankDay("2026-12-02", [row({ totalMs: 20_000 })], 1);
    expect(plain!.payload.split).toBeUndefined();
    expect(plain!.payload.calls).toBeUndefined();
    const [split] = rankDay(
      "2026-12-02",
      [
        row({
          totalMs: 20_000,
          splitMs: 20_000,
          cpuMs: 15_000,
          dbMs: 5_000,
          calls: 12,
        }),
      ],
      1,
    );
    expect(split!.payload.split).toEqual({
      coveredMs: 20_000,
      cpuMs: 15_000,
      stalledMs: 0,
      dbMs: 5_000,
      ioMs: 0,
      otherAwaitedMs: 0,
    });
    expect(split!.payload.calls).toBe(12);
    expect(splitInWords(split!.payload.split!)).toBe(
      "15.0s CPU + 5.0s awaiting DB",
    );
  });
});

describe("days", () => {
  test("a day's bounds", () => {
    expect(utcDayBounds("2026-12-05").end).toEqual(
      new Date("2026-12-06T00:00:00Z"),
    );
    expect(() => utcDayBounds("2026-13-40")).toThrow();
  });
});
