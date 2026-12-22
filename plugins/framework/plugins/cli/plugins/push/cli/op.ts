import {
  createOpProfiler,
  type OpProfiler,
} from "@plugins/debug/plugins/profiling/plugins/op-log/cli";
import { stampOfWallInstant } from "@plugins/infra/plugins/host/plugins/machine-sleep/server";
import type { Namespace } from "@plugins/infra/plugins/namespace/core";
import { markWorktreeOpStart } from "@plugins/infra/plugins/worktree/server";
import { clockStampNow } from "@plugins/packages/plugins/sleep-clock/core";
import { awakeBetween } from "@plugins/packages/plugins/sleep-clock/plugins/stamp/core";

/**
 * Put this push on record and hold its liveness marker, until the process
 * exits. On record from here, whatever becomes of it: a push that fails before
 * it asks for the mutex has a row too.
 */
export function openPushOp(opts: {
  pushId: string;
  branch: string;
  opSlug: Namespace;
  mode: "from-main" | "worktree";
  /** When it was typed (`takePushStartedAt`); absent, the op starts now. */
  typedAt: number | undefined;
}): {
  profiler: OpProfiler<"push">;
  /**
   * End a push the pusher must change something for: `failed`, where a push
   * that broke is `error`.
   */
  refuse: (message: string) => never;
} {
  const { pushId, opSlug, typedAt } = opts;
  const opened = clockStampNow();
  const startedAt =
    typedAt === undefined ? undefined : stampOfWallInstant(typedAt, opened);
  // A push is human-blocking, so every grant it takes is interactive — the
  // same fact `runRebasedChecks` passes to `withHostGrant`. Recorded on the
  // op because the lane is what explains WHY a wait was as long as it was.
  const profiler = createOpProfiler("push", {
    opId: pushId,
    branch: opts.branch,
    opSlug,
    lane: "interactive",
    mode: opts.mode,
    startedAt,
  });

  // This push's liveness marker (see worktree-op.ts): a flocked
  // `ops/<pushId>.json`, held for the process's life — BEFORE the lock wait,
  // so a push queued behind another reads as "working" (a queued push is
  // genuinely in progress), and before `requested`, so the op log never holds
  // a push no marker vouches for. Released on every graceful exit — normal
  // completion, every process.exit(1) failure path, thrown errors — by the
  // exit handler, AFTER the terminal is appended. A SIGKILLed push drops the
  // lock with the process, and the op-store reconciler closes it.
  const marker = markWorktreeOpStart(opSlug, "push", pushId);
  profiler.markRequested();
  process.on("exit", () => {
    // The terminal (idempotent — a path that already wrote one keeps it; one
    // that exits without an outcome lands as "error"), THEN the release.
    profiler.write();
    marker.release();
  });
  // What ran before this line: the stub's rebase, the install, the driver's
  // own questions (attribution, publishing).
  if (startedAt !== undefined)
    profiler.recordStep(
      "boot",
      awakeBetween(startedAt, opened).awakeMs,
      startedAt.wallMs,
    );
  return {
    profiler,
    refuse: (message) => {
      console.error(message);
      profiler.complete("failed");
      process.exit(1);
    },
  };
}
