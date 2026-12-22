import type { z } from "zod";
import { liveCollection } from "@plugins/network/plugins/live/core";
import { supervisedJobRunsEntityRef } from "./runs-entity";

/**
 * The background work this app runs right now: every open run of a supervised
 * job on the built-in ledger (`supervised_job_runs`), in the words its job
 * declared (`activity`), oldest first, as the whole set. A run leaves it when
 * its child ends.
 *
 * A run whose `title` and `doing` are null has no words of its own to show: its
 * child records an op (`activity: { ownOp }` — a test batch, a check), which the
 * ops in flight already show. A reader that lists both leaves it out.
 *
 * Not in it: a job with its own ledger (build, release, backup, deploy), shown
 * by its own app.
 *
 * Its own database's runs only: the table is not copied into a worktree's.
 */
export const runningJobs = liveCollection("supervised-jobs.running", {
  from: supervisedJobRunsEntityRef,
  baseExposures: false,
  carry: { pick: ["id", "title", "doing", "startedAt"] },
  id: "id",
  all: {
    orderBy: [["startedAt", "asc"]],
    unbounded: {
      reason: "every supervised job running at once on this machine",
      // Bounded by host admission and each job's lock: 22 job names wrote every
      // run of a week on main (2026-12-22), a few of them at once.
      budget: 50,
    },
  },
  needsMachine: { feature: "Background work on this machine" },
});

/** One background run as every reader sees it. */
export type RunningJob = z.infer<(typeof runningJobs)["row"]>;
