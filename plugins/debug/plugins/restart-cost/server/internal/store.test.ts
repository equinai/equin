/**
 * The restart-cost store against a real Postgres (db-test-fixture, seeded with
 * the REAL migration chain): held findings summed per (restart, op) by the
 * upsert, a day read back by its restarts' ready instant, and the days the
 * job still has to file.
 *
 * Run: `./equin test plugins/debug/plugins/restart-cost`
 */

import {
  afterAll,
  beforeAll,
  beforeEach,
  describe,
  expect,
  test,
} from "bun:test";
import { sql } from "drizzle-orm";
import { type TestDb } from "@plugins/database/plugins/db-test-fixture/server/testing";
import { createMigratedTestDb } from "@plugins/database/plugins/db-test-fixture/plugins/migrated/server/testing";
import type { HeldFinding } from "@plugins/debug/plugins/slow-ops/server";
import { loadDay, loadRecovery, markDayFiled, unfiledDays } from "./daily-job";
import { RestartCostPayloadSchema } from "../../core";
import { rankDay } from "./rank";
import { writeHeld } from "./store";
import { _restartCostRestarts } from "./tables";

let t: TestDb;

beforeAll(async () => {
  t = await createMigratedTestDb({ prefix: "restart_cost_store" });
});

afterAll(async () => {
  await t.drop();
});

beforeEach(async () => {
  for (const table of [
    "restart_cost_ops",
    "restart_cost_restarts",
    "restart_cost_days_filed",
    "latency_ledger_recovery",
    "latency_ledger_host_minute",
  ])
    await t.db.execute(sql.raw(`DELETE FROM ${table}`));
});

function held(
  key: string,
  ms: number,
  extra: Partial<HeldFinding["finding"]> = {},
): HeldFinding {
  return {
    via: "restart",
    finding: {
      source: "slow-op",
      seenBy: { by: "server" },
      key,
      what: `${key} ${ms}ms`,
      ms,
      startMs: 0,
      endMs: ms,
      ...extra,
    },
  };
}

async function restart(boot: string, readyAt: string, replayed = true) {
  await t.db.insert(_restartCostRestarts).values({
    boot,
    readyAt: new Date(readyAt),
    commit: boot === "b2" ? "c2" : null,
    replayed,
  });
}

describe("writeHeld → loadDay", () => {
  test("passes add up per (restart, op) in SQL; a day reads its restarts' rows", async () => {
    await restart("b1", "2026-12-05T08:00:00Z");
    await restart("b2", "2026-12-05T20:00:00Z");
    await restart("b3", "2026-12-05T21:00:00Z", false);
    await restart("b4", "2026-12-06T01:00:00Z");
    await writeHeld(t.db, "b1", [
      held("loader x", 6_000),
      held("loader x", 2_000),
    ]);
    // A second pass on the same restart merges into its row.
    await writeHeld(t.db, "b1", [
      held("loader x", 9_000, {
        ownSplit: {
          cpuMs: 4_000,
          stalledMs: 0,
          sharedMs: 0,
          awaitedMs: { db: 5_000 },
        },
      }),
      held("wait read-admit", 50_000, { queued: true }),
    ]);
    await writeHeld(t.db, "b2", [held("loader x", 3_000)]);
    await writeHeld(t.db, "b4", [held("loader x", 99_000)]); // next day

    const { rows, dayRestarts } = await loadDay("2026-12-05", t.db);
    // b3 never replayed: not a restart anyone waited on.
    expect(dayRestarts).toBe(2);
    const ranked = rankDay("2026-12-05", rows, dayRestarts);
    // The gate's row is read (the recovery report's evidence), never ranked.
    expect(rows.some((r) => r.queued && r.op === "wait read-admit")).toBe(true);
    expect(ranked.map((r) => [r.payload.measure, r.payload.op])).toEqual([
      ["work", "loader x"],
    ]);
    expect(ranked[0]!.payload).toMatchObject({
      totalMs: 20_000,
      count: 4,
      restarts: 2,
      perRestartMs: 10_000,
      maxMs: 9_000,
      split: { coveredMs: 9_000, cpuMs: 4_000, dbMs: 5_000 },
    });
    expect(ranked[0]!.commit).toBe("c2");
    // What the kind validates before a row is written.
    for (const r of ranked)
      expect(RestartCostPayloadSchema.parse(r.payload)).toEqual(r.payload);
  });
});

describe("unfiledDays / markDayFiled", () => {
  test("every finished day with restarts, oldest first, until it is marked", async () => {
    await restart("b1", "2026-12-03T08:00:00Z");
    await restart("b2", "2026-12-05T23:59:00Z");
    await restart("b3", "2026-12-06T00:05:00Z"); // today: not finished
    const now = new Date("2026-12-06T00:20:00Z");
    expect(await unfiledDays(now, t.db)).toEqual(["2026-12-03", "2026-12-05"]);
    expect(await markDayFiled("2026-12-03", t.db)).toBe(true);
    expect(await markDayFiled("2026-12-03", t.db)).toBe(false);
    expect(await unfiledDays(now, t.db)).toEqual(["2026-12-05"]);
  });
});

describe("loadRecovery", () => {
  test("reads the day's tab recoveries and host load, and attributes them to the restarts around the day", async () => {
    // b0 is the day before's: a drop just after midnight still finds b1.
    await restart("b0", "2026-12-04T23:50:00Z");
    await restart("b1", "2026-12-05T00:00:02Z");
    await restart("b2", "2026-12-05T20:00:00Z");
    const recovery = (dropped: string, ms: number, automated = false) =>
      t.db.execute(sql`
        INSERT INTO latency_ledger_recovery
          (socket, dropped_at, ended_at, awake_ms, censored, excluded, route, replayed, client_id, automated)
        VALUES ('worktree', ${dropped}::timestamptz,
          ${dropped}::timestamptz + make_interval(secs => ${ms / 1000}::double precision),
          ${ms}, false, false, '/agents', 10, 'tab', ${automated})`);
    await recovery("2026-12-05T00:00:01Z", 2_000);
    await recovery("2026-12-05T20:00:00.300Z", 7_500);
    await recovery("2026-12-05T20:00:00.300Z", 9_000, true); // an agent's tab
    await t.db.execute(
      sql`INSERT INTO latency_ledger_host_minute (minute_start, max_load1) VALUES ('2026-12-05T20:00:00Z', 68)`,
    );
    const ranked = await loadRecovery("2026-12-05", [], 2, t.db);
    expect(ranked).not.toBeNull();
    expect(ranked!.payload).toMatchObject({
      measuredRestarts: 2,
      tabs: 2,
      slowRestarts: 1,
      maxMs: 7_500,
    });
    expect(ranked!.payload.slowest[0]).toMatchObject({
      readyAt: "2026-12-05T20:00:00.000Z",
      commit: "c2",
      load1: 68,
    });
    expect(RestartCostPayloadSchema.parse(ranked!.payload)).toEqual(
      ranked!.payload,
    );
  });
});
