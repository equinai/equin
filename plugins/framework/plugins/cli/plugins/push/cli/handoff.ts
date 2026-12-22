import { renameSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { z } from "zod";
import type { AppPath } from "@plugins/infra/plugins/host-fs/plugins/user-path/core";
import {
  envEntries,
  readEnv,
  unsetEnv,
} from "@plugins/infra/plugins/launcher/plugins/env-names/core";
import { readFileSync } from "@plugins/packages/plugins/timed-fs/core";
import { CLI_NAME } from "@plugins/framework/plugins/cli/plugins/cli-name/core";
import type {
  OpProfiler,
  StepHandle,
} from "@plugins/debug/plugins/profiling/plugins/op-log/cli";
import type { OpStepName } from "@plugins/debug/plugins/profiling/plugins/op-log/core";
import { followingFile } from "@plugins/framework/plugins/cli/plugins/op-runtime/cli";
import type { Grant } from "@plugins/infra/plugins/host/plugins/host-admission/core";
import { spawnPassthrough } from "@plugins/infra/plugins/spawn/core";
import { stampOfWallInstant } from "@plugins/infra/plugins/host/plugins/machine-sleep/server";
import { clockStampNow } from "@plugins/packages/plugins/sleep-clock/core";
import {
  awakeBetween,
  type ClockStamp,
} from "@plugins/packages/plugins/sleep-clock/plugins/stamp/core";

// The hand-off between a push and its LAND PHASE — everything after the rebase,
// run as a child on the rebased code (`./land.ts`).
//
// Why a child at all: the push rebases its own checkout, so from the rebase on
// the process that started the push is OLDER than the tree it stands in. Left
// running, it mixes versions — its children run the new tree while it keeps the
// old one in memory, yet still reads the tree by path (a script it spawns, a
// lazy import) and leans on on-disk layout (its own executable). On 2026-11-06
// a rebase brought in a change that deleted the old process's executable name,
// and the push died at its last step, after remote main had moved
// (research/2026-11-06-cli-push-post-rebase-handoff.md).
//
// So the push driver, after the rebase, does only this: spawn the land phase,
// record what it reports as it reports it, wait. The driver keeps holding the
// push mutex and the host grant — the land phase runs INSIDE that hold (the
// grant handed down by env like the checks' — a share of the whole grant,
// `share.env()` → `inheritedGrant()`), so nothing is re-queued and the lock
// never crosses a process.
//
// This file is the WHOLE contract between two versions of the code: the driver
// is the checkout's code before the rebase, the land phase after it. Every shape
// here carries `v`; a reader that meets a `v` it does not know fails loudly.
// Change a shape → bump `v`, and keep reading the previous one until no
// checkout older than the change is left to push.
//
// Neither side can be asked to upgrade, so the REPORT's version is agreed: the
// driver says in the payload the newest it reads (`reads`), and the land phase
// writes that one or its own newest, whichever is older. Report v2 added
// `open`, the step in progress. Every pairing lands:
//   - older driver, newer land phase: the payload names no version, so the
//     report is v1; its steps are recorded together once the phase has exited;
//   - newer driver, older land phase: it drops the key it does not know from
//     the payload (still v1, on purpose: it refuses any other `v`) and reports
//     v1, which the driver reads. A finished step then shows as it ends, and
//     the one in progress does not show.

/** What the driver hands the land phase (env `PUSH_LAND`, JSON). */
const LandPayload = z.object({
  v: z.literal(1),
  /** The push's op id: the trailer the rebase stamped, the op the driver records. */
  pushId: z.string().min(1),
  /** Which landing the land phase runs. */
  mode: z.enum(["worktree", "from-main"]),
  /** Where the land phase writes its report (`worktreeArtifacts.pushLand`). */
  report: z.string().min(1),
  /** The newest report version the driver reads. Absent: 1, an older driver's. */
  reads: z.number().int().positive().optional(),
});
export type LandPayload = z.infer<typeof LandPayload>;

/** The outcomes a land phase states. Anything else (a crash) reads as `error`. */
const LandOutcome = z.enum(["success", "failed_checks"]);
type LandOutcome = z.infer<typeof LandOutcome>;

const LandStep = z.object({
  name: z.string(),
  startedAtMs: z.number(),
  durationMs: z.number(),
});

const LandReportV1 = z.object({
  v: z.literal(1),
  /** When the land phase's own code began — after its bootstrap and install. */
  startedAtMs: z.number(),
  steps: z.array(LandStep),
  outcome: LandOutcome.optional(),
});

const LandReportV2 = LandReportV1.extend({
  v: z.literal(2),
  /** The step in progress; `null` between two. */
  open: LandStep.omit({ durationMs: true }).nullable(),
});

/** What the land phase reports back, rewritten as each step starts and ends. */
const LandReport = z.discriminatedUnion("v", [LandReportV1, LandReportV2]);
type LandReport = z.infer<typeof LandReport>;

/** The newest report version this code writes and reads. */
const REPORT_VERSION = 2;

/**
 * The land phase's payload, when this process IS one; else `undefined`. Taken
 * out of the env on the read, so no descendant (the checks, a regen) inherits it.
 */
export function takeLandPayload(): LandPayload | undefined {
  const raw = readEnv("PUSH_LAND");
  if (raw === undefined) return undefined;
  unsetEnv("PUSH_LAND");
  const parsed = LandPayload.safeParse(JSON.parse(raw));
  if (!parsed.success) {
    throw new Error(
      `push: this land phase cannot read the hand-off it was given (${raw}): ` +
        `${parsed.error.message}. The push that spawned it is a different version ` +
        `of handoff.ts; re-run ./equin push.`,
    );
  }
  return parsed.data;
}

/** The land phase's side of the report: one step at a time, then the outcome. */
export interface LandReporter {
  /** Do `fn` as the step `name`, reported when it starts and when it ends. */
  step<T>(name: OpStepName<"push">, fn: () => Promise<T>): Promise<T>;
  complete(outcome: LandOutcome): void;
}

export function openLandReport(
  payload: Pick<LandPayload, "report" | "reads">,
): LandReporter {
  const { report: path, reads = 1 } = payload;
  const startedAtMs = Date.now();
  const steps: z.infer<typeof LandStep>[] = [];
  let open: { name: string; startedAtMs: number } | null = null;
  let outcome: LandOutcome | undefined;
  let said = false;
  // Atomic: the driver reads it while the phase runs and after it exits,
  // however it exits, and must never meet a half-written one.
  const flush = (): void => {
    const common = { startedAtMs, steps, outcome };
    const report: LandReport =
      Math.min(reads, REPORT_VERSION) < 2
        ? { v: 1, ...common }
        : { v: 2, ...common, open };
    const tmp = `${path}.${String(process.pid)}.tmp`;
    writeFileSync(tmp, JSON.stringify(report));
    renameSync(tmp, path);
  };
  flush();
  // A step is for display: one that cannot be written must not stop a landing.
  // The outcome's write, below, is what the driver acts on, and throws.
  const show = (): void => {
    try {
      flush();
    } catch (err) {
      if (said) return;
      said = true;
      console.error("push: a step of the land phase may not show:", err);
    }
  };
  return {
    step: async (name, fn) => {
      if (open !== null)
        throw new Error(
          `push: step ${name} started inside ${open.name}; the report holds one step at a time`,
        );
      const started = { name, startedAtMs: Date.now() };
      const from = performance.now();
      open = started;
      show();
      try {
        return await fn();
      } finally {
        open = null;
        steps.push({
          ...started,
          durationMs: Math.round(performance.now() - from),
        });
        show();
      }
    },
    complete: (o) => {
      outcome = o;
      flush();
    },
  };
}

function readLandReport(path: AppPath): LandReport | undefined {
  let text: string;
  try {
    text = readFileSync(path, "utf8");
  } catch (err) {
    // No report: the land phase died before its own code ran (its bootstrap or
    // install failed, which printed why). The exit code says the rest.
    if ((err as NodeJS.ErrnoException).code === "ENOENT") return undefined;
    throw err;
  }
  return LandReport.parse(JSON.parse(text));
}

/**
 * Records the land phase on the push's op, from its report. `apply` may be
 * given any report the phase wrote, in order, however many were missed in
 * between: a step seen in progress is closed with the length the phase
 * measured, one that began and ended unseen is recorded whole.
 */
function recordLandPhase(
  profiler: OpProfiler<"push">,
  spawned: ClockStamp,
): { apply(report: LandReport): void; end(): void } {
  // The phase's boot — its bootstrap and the install of the rebased lockfile —
  // is under way until its own first line.
  const boot = profiler.openStep("land-boot", { startedAt: spawned });
  let recorded = 0;
  let open: { startedAtMs: number; handle: StepHandle } | null = null;
  return {
    apply: (report) => {
      // awake: the child's instants are wall ones, from another process.
      const now = clockStampNow();
      boot.end(
        awakeBetween(spawned, stampOfWallInstant(report.startedAtMs, now))
          .awakeMs,
      );
      for (const step of report.steps.slice(recorded)) {
        if (open?.startedAtMs === step.startedAtMs) {
          open.handle.end(step.durationMs);
          open = null;
        } else {
          profiler.recordStep(step.name, step.durationMs, step.startedAtMs);
        }
      }
      recorded = report.steps.length;
      const under = report.v === 1 ? null : report.open;
      if (under !== null && open === null)
        open = {
          startedAtMs: under.startedAtMs,
          handle: profiler.openStep(under.name, {
            startedAt: stampOfWallInstant(under.startedAtMs, now),
          }),
        };
    },
    // The phase is gone: whatever it left open ended with it.
    end: () => {
      boot.end();
      open?.handle.end();
    },
  };
}

export type LandResult =
  | { kind: "success" }
  | { kind: "failed_checks"; exitCode: number }
  | { kind: "error"; exitCode: number };

/**
 * The driver's side: run the land phase on the rebased tree under `grant`,
 * record its steps on `profiler`, and say how it ended. Called inside the push
 * mutex, right after the rebase — nothing of the driver's own runs between the
 * rebase and this, nor after it but the record.
 *
 * Spawned through the `./equin` script, never `process.execPath`: the script
 * resolves the Bun to run from the rebased tree, and the driver's own executable
 * is exactly the kind of path a rebase may have moved. Frozen lockfile, since the
 * child's bootstrap installs what the rebase brought in and a mid-push tree must
 * not be re-resolved.
 */
export async function runLandPhase(opts: {
  root: AppPath;
  pushId: string;
  mode: LandPayload["mode"];
  reportPath: AppPath;
  grant: Grant;
  profiler: OpProfiler<"push">;
}): Promise<LandResult> {
  const { root, reportPath, profiler } = opts;
  rmSync(reportPath, { force: true });
  const payload: LandPayload = {
    v: 1,
    pushId: opts.pushId,
    mode: opts.mode,
    report: reportPath,
    reads: REPORT_VERSION,
  };
  const live = recordLandPhase(profiler, clockStampNow());
  const run = () =>
    // The land phase is the driver's whole remaining work: it is handed every
    // unit of the grant, reserved for it until it exits.
    opts.grant.run(
      (share) =>
        spawnPassthrough([join(root, CLI_NAME), "push"], {
          cwd: root,
          env: {
            ...process.env,
            ...share.env(),
            ...envEntries({
              FROZEN_LOCKFILE: "1",
              PUSH_LAND: JSON.stringify(payload),
            }),
          },
          stdin: "inherit",
        }),
      { units: opts.grant.units },
    );
  let exitCode: number;
  try {
    // Followed, so each step shows on the op as it starts and ends. Armed
    // before the spawn, which may replace the node_modules the watcher is
    // loaded from. Its look after the exit records what the watch missed: a
    // phase that wrote and exited at once may not have been heard at all.
    ({ exitCode } = await followingFile(
      {
        file: reportPath,
        name: "push-land-report",
        what: "push: the land phase's steps",
        look: () => {
          const report = readLandReport(reportPath);
          if (report !== undefined) live.apply(report);
        },
      },
      run,
    ));
  } finally {
    live.end();
  }
  // The outcome. None: the phase died before its own code ran.
  const report = readLandReport(reportPath);
  rmSync(reportPath, { force: true });

  if (exitCode === 0) {
    if (report?.outcome === "success") return { kind: "success" };
    throw new Error(
      `push: the land phase exited 0 without reporting success ` +
        `(report: ${report === undefined ? "none" : JSON.stringify(report)}).`,
    );
  }
  if (report?.outcome === "failed_checks")
    return { kind: "failed_checks", exitCode };
  return { kind: "error", exitCode };
}
