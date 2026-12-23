import { readFile } from "@plugins/packages/plugins/timed-fs/core";
import { z } from "zod";
import { eq, and, isNull } from "drizzle-orm";
import { db } from "@plugins/database/server";
import { CLI_NAME } from "@plugins/framework/plugins/cli/plugins/cli-name/core";
import { REPO_ROOT } from "@plugins/infra/plugins/paths/plugins/repo-root/core";
import { defineSupervisedJob } from "@plugins/infra/plugins/jobs/plugins/supervised-job/server";
import type { Starter } from "@plugins/packages/plugins/started-by/core";
import { defineLogSink } from "@plugins/primitives/plugins/log-channels/server";
import { _projectRuns } from "../../server";
import {
  describeProjectRunResult,
  PROJECT_RUN_PURPOSES,
  parseProjectRunResult,
  ProjectRunOutcomeFileSchema,
  projectRunIdKind,
  RESULT_ENV,
  RUN_FILES,
  type ProjectRun,
  type ProjectRunId,
  type ProjectRunPurpose,
  type ProjectRunResult,
  type ProjectRunStatus,
} from "../../core";
import { projectRunsDir } from "../../data-dirs";
import { syncProjectFailures } from "./failures";

const projectRunsLog = defineLogSink({
  id: "project-runs",
  description:
    "Registered projects' command runs: each `./equin project-exec` the project-runs job started (a land's check, an agent's run_project_command).",
});

/** Someone in this process waiting for a run to close (`awaitProjectRun`). */
const waiters = new Map<string, Set<() => void>>();

/** Wake every waiter of `runId` — its row was just closed. */
function wake(runId: string): void {
  const set = waiters.get(runId);
  if (!set) return;
  waiters.delete(runId);
  for (const w of set) w();
}

/**
 * Register a wake-up for `runId`'s close, answering the unregister. Waiters
 * are in-process: the job's `onEnded` runs in the backend that enqueued it
 * while that backend lives, and a waiter dies with its backend anyway (the
 * MCP call or the land it serves is cut at a restart) — the caller re-reads
 * the row, which is the authority.
 */
export function onRunClosed(runId: string, wakeUp: () => void): () => void {
  let set = waiters.get(runId);
  if (!set) waiters.set(runId, (set = new Set()));
  set.add(wakeUp);
  return () => {
    set.delete(wakeUp);
    if (set.size === 0 && waiters.get(runId) === set) waiters.delete(runId);
  };
}

async function readOptional(path: string): Promise<string | null> {
  try {
    return await readFile(path, "utf8");
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === "ENOENT") return null;
    throw err;
  }
}

/** How a run ended, as its row records it. */
export interface RunClose {
  status: Exclude<ProjectRunStatus, "running">;
  exitCode: number | null;
  opId: string | null;
  result: ProjectRunResult | null;
  message: string | null;
}

/**
 * The run's close, read from what `./equin project-exec` left in its run dir:
 * the outcome file (absent → the runner died first: `crashed`) and, when the
 * command wrote one, its structured result (not a result → `failed`, naming
 * the parse error, whatever the exit code).
 */
export async function readRunClose(
  runId: string,
  runnerExit: { exitCode: number | null; signal: string | null },
): Promise<RunClose> {
  const outcomeText = await readOptional(
    projectRunsDir.file(runId, RUN_FILES.outcome),
  );
  if (outcomeText === null) {
    return {
      status: "crashed",
      exitCode: null,
      opId: null,
      result: null,
      message: `The runner (./${CLI_NAME} project-exec) ended ${runnerExit.signal ? `on SIG${runnerExit.signal}` : runnerExit.exitCode === null ? "with no exit status (killed)" : `with exit ${runnerExit.exitCode}`} without recording the command's outcome — see the project-runs log channel and the run's supervised-job row.`,
    };
  }
  const outcome = ProjectRunOutcomeFileSchema.parse(JSON.parse(outcomeText));
  if (outcome.spawnError !== null) {
    return {
      status: "failed",
      exitCode: null,
      opId: outcome.opId,
      result: null,
      message: `The command could not be started: ${outcome.spawnError}`,
    };
  }
  const resultText = await readOptional(
    projectRunsDir.file(runId, RUN_FILES.result),
  );
  const parsed = resultText === null ? null : parseProjectRunResult(resultText);
  const result = parsed?.kind === "ok" ? parsed.result : null;
  const ended = outcome.timedOut
    ? "timed-out"
    : outcome.exitCode === 0 && outcome.signal === null
      ? "passed"
      : "failed";
  if (parsed?.kind === "invalid") {
    return {
      status: ended === "timed-out" ? "timed-out" : "failed",
      exitCode: outcome.exitCode,
      opId: outcome.opId,
      result: null,
      message: `The command wrote $${RESULT_ENV} but it is not a result: ${parsed.reason}`,
    };
  }
  const how =
    outcome.signal !== null
      ? `killed by ${outcome.signal}`
      : `exit ${outcome.exitCode}`;
  return {
    status: ended,
    exitCode: outcome.exitCode,
    opId: outcome.opId,
    result,
    message:
      ended === "passed"
        ? result
          ? describeProjectRunResult(result)
          : null
        : ended === "timed-out"
          ? `Timed out (${how})${result ? `: ${describeProjectRunResult(result)}` : ""}`
          : result
            ? describeProjectRunResult(result)
            : `Failed (${how})`,
  };
}

/**
 * Close `runId`'s row if it is still open, then wake its waiters. A run on a
 * project's main that this call closed then brings the failure reports in
 * line (`syncProjectFailures`): a failing one files, a passing one clears.
 */
export async function closeRun(
  runId: ProjectRunId,
  close: RunClose,
): Promise<void> {
  const closed = await db
    .update(_projectRuns)
    .set({
      status: close.status,
      exitCode: close.exitCode,
      opId: close.opId,
      result: close.result,
      message: close.message,
      finishedAt: new Date(),
    })
    .where(and(eq(_projectRuns.id, runId), isNull(_projectRuns.finishedAt)))
    .returning({ target: _projectRuns.target });
  wake(runId);
  if (closed[0]?.target === "main") await syncProjectFailures();
}

/** `runId`'s row, or null when no such run is recorded. */
export async function readRun(runId: ProjectRunId): Promise<ProjectRun | null> {
  const [row] = await db
    .select()
    .from(_projectRuns)
    .where(eq(_projectRuns.id, runId))
    .limit(1);
  return row ?? null;
}

/** Who a run works for; `null` for one enqueued before the input said. */
function starterOf(purpose: ProjectRunPurpose | undefined): Starter | null {
  switch (purpose) {
    case "land":
    case "agent":
      return "agent";
    case "manual":
    case "app":
      return "user";
    case "auto":
      return "equin";
    case undefined:
      return null;
  }
}

/**
 * Runs one project command: `./equin project-exec <runId>` from equin's own
 * checkout, which takes the host CPU grant, records the `project` op and runs
 * the command in the project's checkout (`cli/run.ts`). The spec it runs is
 * the run dir's `spec.json`, written before the enqueue; its row in
 * `project_runs` is closed here, once the child ended.
 */
export const projectRunJob = defineSupervisedJob({
  name: "workspace.project-run",
  description:
    "Runs a registered project's declared command (a land's check, an agent's run_project_command) under the host's CPU grants, recording it as a `project` op and a project run.",
  input: z.object({
    runId: projectRunIdKind.schema,
    purpose: z.enum(PROJECT_RUN_PURPOSES).optional(),
  }),
  channel: projectRunsLog,
  // Its child is an `./equin` command, whose op the list already shows.
  activity: { ownOp: true },
  acrossSwitch: {
    finish:
      "an agent or a land is waiting for this command's verdict, and the command runs in the project's checkout, not in this app's code: the next backend re-attaches the run and closes its row",
  },
  runAttempts: 1,
  lock: (input) => input.runId,
  argv: (input) => ({
    argv: [`./${CLI_NAME}`, "project-exec", input.runId],
    cwd: REPO_ROOT,
    startedBy: starterOf(input.purpose),
  }),
  async onEnded(_runId, terminal, { input, cancelled }) {
    const close = cancelled
      ? ({
          status: "canceled",
          exitCode: null,
          opId: null,
          result: null,
          message: "Canceled.",
        } satisfies RunClose)
      : await readRunClose(input.runId, {
          exitCode: terminal.exitCode,
          signal: terminal.signalCode,
        });
    await closeRun(input.runId, close);
  },
});
