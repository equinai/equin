import { sql } from "drizzle-orm";
import { index, uniqueIndex } from "drizzle-orm/pg-core";
import { nullable } from "@plugins/fields/core";
import { boolField } from "@plugins/fields/plugins/bool/plugins/config/core";
import { dateField } from "@plugins/fields/plugins/date/plugins/config/core";
import { intField } from "@plugins/fields/plugins/int/plugins/config/core";
import { textField } from "@plugins/fields/plugins/text/plugins/config/core";
import {
  defineEntity,
  defaultNow,
} from "@plugins/infra/plugins/entities/server";
import { supervisedJobRunsEntityRef } from "@plugins/infra/plugins/jobs/plugins/supervised-job/plugins/running/core";

/** The partial unique index the built-in ledger's claiming INSERT contends on. */
export const SUPERVISED_JOB_RUNS_INFLIGHT_UQ =
  "supervised_job_runs_inflight_uniq";

/**
 * The built-in ledger: one row per child a supervised job without its own
 * ledger spawned (`defineSupervisedJob` with no `ledger`).
 *
 * A job that has a domain — build, release, backup, deploy — keeps its own
 * table and its own UI (federation, not a shared table). This is the ledger for
 * the jobs that have none: the stale-worktree reaper, the database fork. Their
 * failure surface is the dead-letter, so the row only has to hold what the
 * failure policy and the reconciler read.
 *
 * No namespace column: the table is excluded from worktree forks
 * (`ExcludeFromFork` in this plugin's server barrel), so every row in a
 * database was claimed by that database's own backend.
 */
const supervisedJobRuns = defineEntity(
  supervisedJobRunsEntityRef,
  {
    /** The job name (`database.fork`). */
    jobName: textField(),
    /**
     * What this run excludes: `lock(input)`, or one job-wide constant when the
     * job declared no `lock` (at most one run of the job at a time).
     */
    lockKey: textField(),
    /**
     * The child's pid. Seeded with the claiming backend's own pid so the fresh
     * row does not read as an orphan before the child exists.
     */
    pid: nullable(intField()),
    /** 1-indexed spawn attempt within its workflow. */
    attempt: intField(),
    /** The workflow that owns this run, for attribution. Nothing reads it back. */
    workflowRunId: textField(),
    /** Stamped by `closeRow` from the exit marker — the only writer of the outcome. */
    finishedAt: nullable(dateField()),
    exitCode: nullable(intField()),
    signalCode: nullable(textField()),
    /**
     * What the child's `run` body threw, recorded by the child itself before it
     * exits 1. Null for a child killed or crashed before it could record one.
     */
    errorMessage: nullable(textField()),
    /**
     * `false` when the body threw a `NonRetryableError`. Null when nothing was
     * recorded — a hard kill or a reboot's TERM carries no flag and stays
     * retryable.
     */
    retryable: nullable(boolField()),
    /**
     * When `cancelSupervisedJobByLock` asked this run to stop — stamped BEFORE
     * the signal is sent, so the failure policy reading the row after the wake
     * always sees it. Null for every other ending, a reboot's TERM included:
     * that one stays a retryable failure.
     */
    cancelledAt: nullable(dateField()),
  },
  {
    primaryKey: "id",
    columns: { startedAt: { default: defaultNow() } },
    indexes: (t) => [
      // THE lock: the claiming INSERT wins or loses on this index, so there is
      // no check-then-act window between two backends.
      uniqueIndex(SUPERVISED_JOB_RUNS_INFLIGHT_UQ)
        .on(t.jobName, t.lockKey)
        .where(sql`${t.finishedAt} IS NULL`),
      index("supervised_job_runs_job_started_idx").on(
        t.jobName,
        t.startedAt.desc(),
      ),
    ],
  },
);
export const _supervisedJobRuns = supervisedJobRuns.table;
