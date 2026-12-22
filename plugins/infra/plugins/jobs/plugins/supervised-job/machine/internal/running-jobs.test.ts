/**
 * `runningJobs` as this plugin serves it, over the real schema. Importing the
 * served half is a test by itself: a binding the collection refuses throws as
 * its module loads.
 *
 * Requires a running Postgres cluster (started by ./equin build).
 * Run: `./equin test plugins/infra/plugins/jobs/plugins/supervised-job`.
 */
import { afterAll, beforeAll, expect, setDefaultTimeout, test } from "bun:test";
import { type TestDb } from "@plugins/database/plugins/db-test-fixture/server/testing";
import { createMigratedTestDb } from "@plugins/database/plugins/db-test-fixture/plugins/migrated/server/testing";
import type { QueryDb } from "@plugins/network/plugins/live/plugins/query-resource/server";
import { compileCollection } from "@plugins/network/plugins/live/server/testing";
import { runningJobs } from "@plugins/infra/plugins/jobs/plugins/supervised-job/plugins/running/core";
import { _supervisedJobRuns } from "../../server";
import { runningJobsServed, runningJobsSource } from "./running-jobs";

setDefaultTimeout(120_000);

const at = (second: number) => new Date(Date.UTC(2026, 11, 22, 0, 0, second));

let t: TestDb;

beforeAll(async () => {
  t = await createMigratedTestDb({ prefix: "running_jobs" });
  const run = (id: string, second: number) => ({
    id,
    jobName: id,
    lockKey: "job",
    attempt: 1,
    workflowRunId: "wf",
    startedAt: at(second),
  });
  await t.db.insert(_supervisedJobRuns).values([
    { ...run("young", 3), title: "Prepare a worktree", doing: "Installing" },
    { ...run("old", 1), title: "Copy the database", doing: "Copying" },
    // Its child records an op, so it has no words.
    run("own-op", 2),
    {
      ...run("ended", 0),
      title: "Back up",
      doing: "Saving",
      finishedAt: at(9),
    },
  ]);
});

afterAll(async () => {
  await t?.drop();
});

test("the open runs, oldest first, with the words their job declared", async () => {
  expect(runningJobsServed.declare.length).toBeGreaterThan(0);
  const specs = compileCollection(runningJobs, {
    ...runningJobsSource,
    db: t.db as unknown as QueryDb,
  });
  expect(await specs.all.loader({})).toEqual([
    {
      id: "old",
      title: "Copy the database",
      doing: "Copying",
      startedAt: at(1),
    },
    { id: "own-op", title: null, doing: null, startedAt: at(2) },
    {
      id: "young",
      title: "Prepare a worktree",
      doing: "Installing",
      startedAt: at(3),
    },
  ]);
});
