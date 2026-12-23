/**
 * Real-Postgres suite for the test metrics: what the ingest writes for them
 * (a file's day row, an own run's case timings), the status samples the
 * recompute takes, and the `tests` metrics evaluated over those tables.
 */
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { asc } from "drizzle-orm";
import { type TestDb } from "@plugins/database/plugins/db-test-fixture/server/testing";
import { createMigratedTestDb } from "@plugins/database/plugins/db-test-fixture/plugins/migrated/server/testing";
import type {
  TestCaseTiming,
  TestRunRecord,
} from "@plugins/framework/plugins/cli/plugins/test/plugins/record/core";
import type { Interval } from "@plugins/primitives/plugins/metrics/core";
import { ingestRunRecord } from "./ingest-record";
import { recomputeFileStatus } from "./recompute";
import { testsMetrics } from "./metrics";
import {
  _testCaseTimings,
  _testCheckoutDigests,
  _testFileDaily,
  _testHealthSamples,
} from "./tables";

let t: TestDb;

const OWN = "main-ns";

beforeAll(async () => {
  t = await createMigratedTestDb({ prefix: "debug_tests_metrics" });
});

afterAll(async () => {
  await t.drop();
});

interface FileSpec {
  path: string;
  outcome: "passed" | "failed" | "not-loaded";
  durationMs: number;
  slowCases?: TestCaseTiming[] | null;
}

function record(opts: {
  opId: string;
  startedAt: string;
  finishedAt: string;
  slug?: string;
  origin?: TestRunRecord["origin"];
  scope?: TestRunRecord["scope"];
  files: FileSpec[];
}): TestRunRecord {
  return {
    v: 3,
    opId: opts.opId,
    repo: "/repo",
    slug: opts.slug ?? OWN,
    origin: opts.origin ?? "agent",
    scope: opts.scope ?? "paths",
    head: null,
    treeHash: "tree",
    startedAt: opts.startedAt,
    finishedAt: opts.finishedAt,
    digestVersion: "d",
    runners: [],
    files: opts.files.map((f) => ({
      path: f.path,
      runner: "bun:test",
      digest: "cur",
      outcome: f.outcome,
      cases: 1,
      failedCases: f.outcome === "failed" ? 1 : 0,
      durationMs: f.durationMs,
      slowCases: f.slowCases === undefined ? [] : f.slowCases,
    })),
    failures: [],
  };
}

const slow = (caseId: string, durationMs: number): TestCaseTiming => ({
  caseId,
  outcome: "passed",
  durationMs,
});

describe("test_file_daily", () => {
  test("a file's runs on one UTC day: counts, and the durations of its passes", async () => {
    const path = "d/day.test.ts";
    const r1 = record({
      opId: "d-1",
      startedAt: "2026-11-20T09:00:00.000Z",
      finishedAt: "2026-11-20T09:01:00.000Z",
      files: [{ path, outcome: "passed", durationMs: 300 }],
    });
    await ingestRunRecord(t.db, r1, OWN);
    await ingestRunRecord(
      t.db,
      record({
        opId: "d-2",
        startedAt: "2026-11-20T23:00:00.000Z",
        finishedAt: "2026-11-20T23:59:00.000Z",
        files: [{ path, outcome: "passed", durationMs: 100 }],
      }),
      OWN,
    );
    await ingestRunRecord(
      t.db,
      record({
        opId: "d-3",
        startedAt: "2026-11-20T12:00:00.000Z",
        finishedAt: "2026-11-20T12:00:01.000Z",
        files: [{ path, outcome: "failed", durationMs: 5 }],
      }),
      OWN,
    );
    // Next UTC day: its own row.
    await ingestRunRecord(
      t.db,
      record({
        opId: "d-4",
        startedAt: "2026-11-21T00:00:00.000Z",
        finishedAt: "2026-11-21T00:00:01.000Z",
        files: [{ path, outcome: "not-loaded", durationMs: 0 }],
      }),
      OWN,
    );
    // Ingesting a record again counts nothing twice.
    expect(await ingestRunRecord(t.db, r1, OWN)).toBe(false);

    const rows = await t.db
      .select()
      .from(_testFileDaily)
      .orderBy(asc(_testFileDaily.day));
    expect(
      rows.map((r) => ({
        id: r.id,
        day: r.day.toISOString(),
        runs: r.runs,
        passed: r.passed,
        failed: r.failed,
        minMs: r.minMs,
        maxMs: r.maxMs,
        sumMs: r.sumMs,
      })),
    ).toEqual([
      {
        id: `2026-11-20:${path}`,
        day: "2026-11-20T00:00:00.000Z",
        runs: 3,
        passed: 2,
        failed: 1,
        minMs: 100,
        maxMs: 300,
        sumMs: 400,
      },
      {
        id: `2026-11-21:${path}`,
        day: "2026-11-21T00:00:00.000Z",
        runs: 1,
        passed: 0,
        failed: 1,
        minMs: null,
        maxMs: null,
        sumMs: null,
      },
    ]);
  });
});

describe("test_case_timings", () => {
  const path = "c/cases.test.ts";
  const timings = async () =>
    (
      await t.db
        .select()
        .from(_testCaseTimings)
        .orderBy(asc(_testCaseTimings.caseId))
    )
      .filter((r) => r.path === path)
      .map((r) => [r.caseId, r.durationMs, r.opId]);

  test("only this checkout's own runs write them, and each own run replaces the file's", async () => {
    await ingestRunRecord(
      t.db,
      record({
        opId: "c-agent",
        startedAt: "2026-11-22T10:00:00.000Z",
        finishedAt: "2026-11-22T10:00:01.000Z",
        slug: "att-other",
        files: [
          {
            path,
            outcome: "passed",
            durationMs: 50,
            slowCases: [slow("a", 40)],
          },
        ],
      }),
      OWN,
    );
    expect(await timings()).toEqual([]);

    await ingestRunRecord(
      t.db,
      record({
        opId: "c-own-1",
        startedAt: "2026-11-22T11:00:00.000Z",
        finishedAt: "2026-11-22T11:00:01.000Z",
        files: [
          {
            path,
            outcome: "passed",
            durationMs: 50,
            slowCases: [slow("a", 30), slow("b", 10)],
          },
        ],
      }),
      OWN,
    );
    expect(await timings()).toEqual([
      ["a", 30, "c-own-1"],
      ["b", 10, "c-own-1"],
    ]);

    await ingestRunRecord(
      t.db,
      record({
        opId: "c-own-2",
        startedAt: "2026-11-22T12:00:00.000Z",
        finishedAt: "2026-11-22T12:00:01.000Z",
        files: [
          { path, outcome: "failed", durationMs: 5, slowCases: [slow("c", 4)] },
        ],
      }),
      OWN,
    );
    expect(await timings()).toEqual([["c", 4, "c-own-2"]]);
  });

  test("a run in which the file did not load, or a v1 record that kept none, leaves them", async () => {
    for (const [opId, file] of [
      ["c-own-3", { path, outcome: "not-loaded", durationMs: 0 }],
      ["c-own-4", { path, outcome: "passed", durationMs: 9, slowCases: null }],
    ] as const)
      await ingestRunRecord(
        t.db,
        record({
          opId,
          startedAt: "2026-11-22T13:00:00.000Z",
          finishedAt: "2026-11-22T13:00:01.000Z",
          files: [file],
        }),
        OWN,
      );
    expect(await timings()).toEqual([["c", 4, "c-own-2"]]);
  });
});

describe("test_health_samples", () => {
  test("a sample is taken when the status counts change, never twice for the same counts", async () => {
    await t.db.delete(_testHealthSamples);
    await t.db.delete(_testCheckoutDigests);
    await t.db.insert(_testCheckoutDigests).values({
      path: "h/new.test.ts",
      digest: "cur",
      runner: "bun:test",
      pluginId: "h",
      generation: "g",
    });
    await recomputeFileStatus(t.db, "all", OWN);
    await recomputeFileStatus(t.db, "all", OWN);
    const samples = await t.db.select().from(_testHealthSamples);
    expect(samples.map((s) => [s.files, s.never, s.passing, s.stale])).toEqual([
      [1, 1, 0, 0],
    ]);
  });
});

describe("tests metrics", () => {
  const metrics = () => testsMetrics(t.db);
  const evaluate = (
    id: string,
    intervals: Interval[],
    split: string | null = null,
  ) => {
    const impl = metrics().find((m) => m.metric.id === id);
    if (impl === undefined) throw new Error(`no metric ${id}`);
    return impl.evaluate({ intervals, split, params: {} });
  };
  const DAY: Interval = {
    start: "2026-11-25T00:00:00.000Z",
    end: "2026-11-26T00:00:00.000Z",
  };
  const EMPTY_DAY: Interval = {
    start: "2026-11-26T00:00:00.000Z",
    end: "2026-11-27T00:00:00.000Z",
  };

  test("run wall times, counts and failure rate, by who ran them", async () => {
    const at = (h: number, s: number) =>
      [
        `2026-11-25T${String(h).padStart(2, "0")}:00:00.000Z`,
        `2026-11-25T${String(h).padStart(2, "0")}:00:${String(s).padStart(2, "0")}.000Z`,
      ] as const;
    const runs: Parameters<typeof record>[0][] = [
      {
        opId: "m-1",
        origin: "push",
        files: [{ path: "x", outcome: "passed", durationMs: 1 }],
        startedAt: at(1, 10)[0],
        finishedAt: at(1, 10)[1],
      },
      {
        opId: "m-2",
        origin: "push",
        files: [{ path: "x", outcome: "failed", durationMs: 1 }],
        startedAt: at(2, 30)[0],
        finishedAt: at(2, 30)[1],
      },
      {
        opId: "m-3",
        origin: "idle",
        scope: "all",
        files: [{ path: "x", outcome: "passed", durationMs: 1 }],
        startedAt: at(3, 40)[0],
        finishedAt: at(3, 40)[1],
      },
      {
        opId: "m-4",
        origin: "agent",
        scope: "all",
        files: [{ path: "x", outcome: "passed", durationMs: 1 }],
        startedAt: at(4, 20)[0],
        finishedAt: at(4, 20)[1],
      },
    ];
    for (const r of runs) await ingestRunRecord(t.db, record(r), OWN);

    expect(await evaluate("tests.push-gate-wall", [DAY, EMPTY_DAY])).toEqual([
      { key: "total", label: "Total", values: [20, null] },
    ]);
    expect(await evaluate("tests.suite-wall", [DAY])).toEqual([
      { key: "total", label: "Total", values: [30] },
    ]);
    const byOrigin = await evaluate("tests.run-failure-rate", [DAY], "origin");
    expect(
      Object.fromEntries(byOrigin.map((r) => [r.label, r.values])),
    ).toEqual({ "Push gate": [0.5], "Test runner": [0], "Agent run": [0] });
    expect(await evaluate("tests.runs", [DAY, EMPTY_DAY])).toEqual([
      { key: "total", label: "Total", values: [4, 0] },
    ]);
  });

  test("flake rate and stale share read the sample open at each interval's end; none before the first", async () => {
    await t.db.delete(_testHealthSamples);
    await t.db.insert(_testHealthSamples).values([
      {
        id: "s1",
        at: new Date("2026-11-25T06:00:00.000Z"),
        files: 10,
        passing: 6,
        failing: 1,
        flaky: 1,
        stale: 2,
        never: 0,
      },
      {
        id: "s2",
        at: new Date("2026-11-26T06:00:00.000Z"),
        files: 10,
        passing: 8,
        failing: 0,
        flaky: 0,
        stale: 2,
        never: 0,
      },
    ]);
    const BEFORE: Interval = {
      start: "2026-11-24T00:00:00.000Z",
      end: "2026-11-25T00:00:00.000Z",
    };
    expect(
      await evaluate("tests.flake-rate", [BEFORE, DAY, EMPTY_DAY]),
    ).toEqual([{ key: "total", label: "Total", values: [null, 1 / 8, 0] }]);
    expect(await evaluate("tests.stale-share", [DAY])).toEqual([
      { key: "total", label: "Total", values: [0.2] },
    ]);
  });
});
