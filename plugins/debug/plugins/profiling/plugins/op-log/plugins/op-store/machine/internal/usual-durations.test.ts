/**
 * The usual durations over a real throwaway Postgres: which ops count, the
 * medians, and that a recompute reads only what it has not measured.
 *
 * Requires a running Postgres cluster (started by ./equin build).
 */

import {
  afterAll,
  beforeAll,
  beforeEach,
  describe,
  expect,
  setDefaultTimeout,
  test,
} from "bun:test";
import { sql } from "drizzle-orm";
import { type TestDb } from "@plugins/database/plugins/db-test-fixture/server/testing";
import { createMigratedTestDb } from "@plugins/database/plugins/db-test-fixture/plugins/migrated/server/testing";
import {
  usualPhaseMs,
  usualTotalMs,
} from "../../core/internal/usual-durations";
import { _opLogOps } from "../../server/internal/tables";
import { loadUsualDurations, median } from "./usual-durations";

setDefaultTimeout(120_000);

test("median", () => {
  expect(median([5])).toBe(5);
  expect(median([9, 1, 5])).toBe(5);
  expect(median([4, 1, 9, 2])).toBe(3);
  expect(() => median([])).toThrow();
});

describe("loadUsualDurations", () => {
  const TODAY = "2026-12-22";
  const DAY = 24 * 60 * 60_000;
  let t: TestDb;

  beforeAll(async () => {
    t = await createMigratedTestDb({ prefix: "op_store_usual" });
  });
  afterAll(async () => {
    await t?.drop();
  });
  beforeEach(async () => {
    await t.db.execute(sql`DELETE FROM op_log_ops`);
  });

  let n = 0;
  const add = (over: Partial<typeof _opLogOps.$inferInsert>) =>
    t.db.insert(_opLogOps).values({
      opId: `op-${++n}`,
      kind: "push",
      branch: "b",
      requestedAt: new Date(Date.parse(TODAY) - DAY),
      outcome: "success",
      closedBy: "self",
      waits: [],
      steps: [],
      ...over,
    });
  const checks = (durationMs: number) => [
    { name: "checks", startMs: 0, durationMs }, // no `atMs`: an older writer
  ];

  test("medians per kind and phase, over the ops that count", async () => {
    await add({ totalMs: 100, steps: checks(10) });
    await add({ totalMs: 300, steps: checks(30) });
    await add({ totalMs: 200, steps: checks(20) });
    // None of these: failed, out of the window, opportunistic, in flight.
    await add({ totalMs: 9e6, steps: checks(9e6), outcome: "failed_checks" });
    await add({
      totalMs: 9e6,
      steps: checks(9e6),
      requestedAt: new Date(Date.parse(TODAY) - 8 * DAY),
    });
    await add({ kind: "test", totalMs: 9e6, opportunistic: true });
    await add({ totalMs: 0, outcome: null, closedBy: null });
    await add({ kind: "check", totalMs: 50, steps: checks(50) });

    const usual = await loadUsualDurations(t.db, TODAY, new Map());
    expect(usualTotalMs(usual, "push")).toBe(200);
    expect(usualPhaseMs(usual, "push", "checks")).toBe(20);
    // No success went through it: unknown, never 0.
    expect(usualPhaseMs(usual, "push", "publish")).toBeNull();
    expect(usualTotalMs(usual, "check")).toBe(50);
    expect(usualTotalMs(usual, "test")).toBeNull();
  });

  test("an op is measured once, and dropped once out of the window", async () => {
    await add({ opId: "op-old", totalMs: 100, steps: checks(10) });
    const measured = new Map();
    await loadUsualDurations(t.db, TODAY, measured);
    const kept = measured.get("op-old");
    expect(kept).toBeDefined();
    await add({ totalMs: 300, steps: checks(30) });
    const usual = await loadUsualDurations(t.db, TODAY, measured);
    expect(measured.get("op-old")).toBe(kept);
    expect(usualPhaseMs(usual, "push", "checks")).toBe(20);
    await loadUsualDurations(t.db, "2027-01-20", measured);
    expect(measured.size).toBe(0);
  });
});
