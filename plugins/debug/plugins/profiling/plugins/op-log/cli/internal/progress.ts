// When a running op last MOVED, and whether it has stopped: the one stall
// rule every reader of a running op judges it by — the install waiting on the
// build slot's holder (`installer/waits`) and `./equin await` waiting on the
// caller's own op.
//
// Judged on AWAKE time (`packages/sleep-clock`'s rule): a sleeping Mac runs no
// op, so a night's sleep must not read as an op quiet for hours on wake. The
// quiet span is the op log's wall span minus the sleeps its record holds
// (`awakeWithin`).
//
// It names a stall; it never ends one. Stopping a stuck op is the caller's
// (or a person's) decision: an automatic reaper killed healthy builds under
// host duress and was retired (research/2026-07-28-global-retire-op-wedge-watchdog.md).

import {
  readBuildProgress,
  type BuildRunProgress,
} from "@plugins/framework/plugins/cli/plugins/build-progress/cli";
import {
  readCheckProgress,
  type CheckRunProgress,
} from "@plugins/framework/plugins/tooling/plugins/checks/core";
import type { OpKind } from "@plugins/infra/plugins/worktree/core";
import {
  awakeWithin,
  type OpRecord,
} from "@plugins/debug/plugins/profiling/plugins/op-log/core";

/** How long (awake) a running op must have shown no progress to count as stuck. */
export const OP_QUIET_MS = 10 * 60_000;

/** A build run as its progress log reconstructs it — what the rule reads. */
export type BuildRunMoves = Pick<BuildRunProgress, "pid" | "lastAdvanceAt">;
/** A check run as its progress log reconstructs it — what the rule reads. */
export type CheckRunMoves = Pick<
  CheckRunProgress,
  "runId" | "pid" | "startedAt" | "lastActivityAt" | "done" | "hung"
> & { completed: ReadonlyArray<{ at: string }> };

/**
 * When the op last made progress (epoch ms): when it was granted, or later,
 * the newest move its own records show —
 *
 * - a wait of its own ending (a build's post-grant host-grant or duress gate):
 *   it went back to work then, not at its last move before the wait;
 * - its build run (build-progress, written by the same process): a span
 *   entering or leaving (`lastAdvanceAt`; the 30 s heartbeat does not count —
 *   it proves the process exists, not that it gets anywhere);
 * - its check runs (check-progress): a check settling, in the op's own process
 *   (`./equin check`), or in the check-pass child a build runs with its op id
 *   as `--run-id` — so a long check pass inside a build is progress too;
 * - a check run still in flight (no `done`, no `hung`): its last line, its
 *   heartbeat included. One check can run for many minutes without settling
 *   (type-check took 517 s inside a healthy build on 2026-12-14), and a check
 *   run's liveness is its own watchdog's to judge (check-progress's `hung`
 *   verdict kills a run that stopped); a check child that froze outright stops
 *   writing, and then its quiet span counts here like any other.
 *
 * Never the op record's steps: a CLI on older code writes them only at its end,
 * so an in-flight record may carry none — which is how "stopped making
 * progress" once meant "has held the slot for 10 minutes" and a healthy cold
 * build was offered to be killed.
 *
 * Runs are matched by pid (or the run id), never by checkout: a main build in
 * a slot names its check run after the slot, its op after main. No start-time
 * filter either — the build opens its run just before its op record, and a
 * dead process that once had the same pid only moved before this op was
 * granted, which the max already discounts.
 */
export function opLastProgress(
  record: OpRecord,
  builds: readonly BuildRunMoves[],
  checks: readonly CheckRunMoves[],
): number {
  const requested = Date.parse(record.requestedAt);
  const moves = [
    Date.parse(record.grantedAt),
    ...record.waits.flatMap((w) =>
      w.atMs === undefined || w.wallMs === undefined
        ? []
        : [requested + w.atMs + w.wallMs],
    ),
    ...builds
      .filter((b) => b.pid === record.pid)
      .map((b) => Date.parse(b.lastAdvanceAt)),
    ...checks
      .filter((c) => c.pid === record.pid || c.runId === record.opId)
      .flatMap((c) => [
        c.startedAt,
        ...c.completed.map((x) => x.at),
        ...(c.done === null && c.hung === null ? [c.lastActivityAt] : []),
      ])
      .map((at) => Date.parse(at)),
  ];
  return Math.max(...moves.filter((ms) => !Number.isNaN(ms)));
}

/** A running op's progress, as `judgeOpProgress` reads it. */
export type OpProgress =
  /** Ended, or parked in a wait of its own (queued, not hung). */
  | { kind: "not-running" | "parked" }
  /** Moving: it could first count as stuck `stuckInMs` of awake time from now. */
  | { kind: "moving"; stuckInMs: number }
  /** No progress for at least OP_QUIET_MS awake, since `quietSince` (epoch ms). */
  | { kind: "stuck"; quietSince: number };

/**
 * The stall rule's verdict on `record` at the wall instant `now` (the axis its
 * sleeps sit on), `lastProgress` being its `opLastProgress`.
 */
export function judgeOpProgress(
  record: OpRecord,
  lastProgress: number,
  now: number,
): OpProgress {
  if (record.outcome !== "running") return { kind: "not-running" };
  // Parked in a wait of its own (the host grant, a lock, the duress gate):
  // queued, not hung — the wait's own line says what it waits on.
  if (record.openWait !== null) return { kind: "parked" };
  const quietMs = awakeWithin(record, lastProgress, now);
  if (quietMs >= OP_QUIET_MS)
    return { kind: "stuck", quietSince: lastProgress };
  return { kind: "moving", stuckInMs: OP_QUIET_MS - quietMs };
}

/**
 * The op kinds whose moves are logged as they happen: a build's spans
 * (build-progress) and a check pass's settled checks (check-progress). Any
 * other op (test, push, e2e, script) logs nothing until it ends, so a quiet
 * span says nothing about it — a healthy 30-minute test run would read as
 * stuck. The install never meets one (only builds hold the build slot).
 */
const PROGRESS_LOGGED: ReadonlySet<OpKind> = new Set<OpKind>([
  "build",
  "check",
]);

/** What a stuck op was doing, for the words that name it. */
export interface OpStall {
  quietSince: number;
  /** The build spans entered and never left (outermost first); empty when not a build. */
  inFlight: string[];
}

/**
 * Read the logs and judge one op: its stall, or null while it is not stuck
 * (moving, parked, or ended) or is a kind whose moves are not logged
 * (`PROGRESS_LOGGED`). One read of each log.
 */
export function readOpStall(record: OpRecord, now: number): OpStall | null {
  if (!PROGRESS_LOGGED.has(record.kind)) return null;
  const builds = readBuildProgress();
  const verdict = judgeOpProgress(
    record,
    opLastProgress(record, builds, readCheckProgress()),
    now,
  );
  if (verdict.kind !== "stuck") return null;
  // `readBuildProgress` lists the newest run first, so a reused pid's older,
  // killed run (never `done`) is not the one named.
  const run = builds.find((b) => b.pid === record.pid && b.done === null);
  return {
    quietSince: verdict.quietSince,
    inFlight: run?.outstanding.map((s) => s.label) ?? [],
  };
}
