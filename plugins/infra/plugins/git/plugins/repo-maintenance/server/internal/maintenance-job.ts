import { z } from "zod";
import { CLI_NAME } from "@plugins/framework/plugins/cli/plugins/cli-name/core";
import { REPO_ROOT } from "@plugins/infra/plugins/paths/plugins/repo-root/core";
import { defineSupervisedJob } from "@plugins/infra/plugins/jobs/plugins/supervised-job/server";
import { defineLogSink } from "@plugins/primitives/plugins/log-channels/server";

const maintenanceLog = defineLogSink({
  id: "git-maintenance",
  description:
    "Shared repo maintenance log: one run an hour — the object store before and after (loose objects, packs), a stale maintenance lock cleared, git's own task output.",
});

/**
 * Hourly, main only (a schedule's default): `./equin git-maintenance` (this
 * plugin's command). The shared repo's object store has no other owner — the
 * build turns git's own auto-maintenance off (`maintenance.auto=false`), since
 * an auto run is started at normal priority by whichever command wrote
 * objects, and one lock left by a killed run silently disabled it for good
 * (2026-11-22 → 12-01: 102k loose objects). The documented exception to "no
 * polling": objects are written by every worktree's git, nothing announces
 * them, so the schedule is the change signal.
 *
 * In a supervised child (minutes of pack-objects), never on a backend's event
 * loop. `runAttempts: 1`: the next hour is the retry.
 */
export const repoMaintenanceJob = defineSupervisedJob({
  name: "git-maintenance.run",
  description:
    "Keeps the shared git repo's object store packed: writes the commit-graph, packs loose objects and consolidates small packs, so cold git reads open a few pack files instead of thousands of loose ones.",
  input: z.object({}),
  channel: maintenanceLog,
  activity: { title: "Pack the git repository", doing: "Packing" },
  acrossSwitch: {
    finish:
      "it repacks the object store every checkout shares, with git's concurrency-safe tasks: right whichever commit's code started it, re-attached by the next backend",
  },
  schedule: { cron: "41 * * * *" },
  runAttempts: 1,
  argv: () => ({
    argv: [`./${CLI_NAME}`, "git-maintenance"],
    cwd: REPO_ROOT,
  }),
});
