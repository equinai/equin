import { mkdir, writeFile, rename } from "node:fs/promises";
import { basename, isAbsolute, join } from "node:path";
import { exists } from "@plugins/packages/plugins/timed-fs/core";
import { acquireDirWatch } from "@plugins/infra/plugins/file-watcher/server";
import { and, eq, isNull } from "drizzle-orm";
import { db } from "@plugins/database/server";
import { spawnCaptured } from "@plugins/infra/plugins/spawn/core";
import { GIT } from "@plugins/infra/plugins/paths/server";
import { latestSupervisedRun } from "@plugins/infra/plugins/jobs/plugins/supervised-job/server";
import type {
  Lane,
  Priority,
} from "@plugins/infra/plugins/host/plugins/host-admission/core";
import { getConversation } from "@plugins/tasks/plugins/tasks-core/server";
import { getTaskTrack } from "@plugins/tasks/plugins/task-track/server";
import type { Project } from "@plugins/conversations/plugins/workspace/core";
import { _projectRuns } from "../../server";
import {
  commandLine,
  PROJECT_FILE,
  projectOpSlug,
  projectRunIdKind,
  RUN_FILES,
  type ProjectRun,
  type ProjectRunId,
  type ProjectRunPurpose,
  type ProjectRunSpec,
  type ProjectRunTarget,
} from "../../core";
import { projectRunsDir } from "../../data-dirs";
import {
  closeRun,
  onRunClosed,
  projectRunJob,
  readRun,
  readRunClose,
} from "./job";
import { readProjectFile } from "./project-file";

/** The index the claiming INSERT contends on (`server/internal/tables.ts`). */
const INFLIGHT_UQ = "project_runs_inflight_uniq";

function isInflightViolation(err: unknown): boolean {
  // drizzle wraps the driver's error; the pg error is its cause.
  for (let e: unknown = err; e; e = (e as { cause?: unknown }).cause) {
    const pg = e as { code?: string; constraint?: string };
    if (pg.code === "23505" && pg.constraint === INFLIGHT_UQ) return true;
  }
  return false;
}

export interface StartProjectRunRequest {
  project: Project;
  /** The checkout the command runs in (absolute). */
  checkout: string;
  target: ProjectRunTarget;
  purpose: ProjectRunPurpose;
  /** The declared command's name (`check`, …). */
  command: string;
  attemptId: string | null;
  conversationId: string | null;
  lane: Lane;
}

/**
 * What a start did: `started` a new run, `joined` the one already running the
 * same command in the same checkout (only when the caller allows it), or
 * `refused` — the manifest is missing, invalid or does not declare the
 * command; the reason says which, in words the agent acts on.
 */
export type StartProjectRun =
  | { kind: "started"; run: ProjectRun }
  | { kind: "joined"; run: ProjectRun }
  | { kind: "refused"; reason: string };

/**
 * The admission priority of a run asked for by `conversationId`: `low` when
 * its task is on the sidequest track (as `opPriority` does for an equin
 * checkout's ops), `normal` otherwise.
 */
async function priorityOf(conversationId: string | null): Promise<Priority> {
  if (conversationId === null) return "normal";
  const conversation = await getConversation(conversationId);
  if (conversation === null) return "normal";
  return (await getTaskTrack(conversation.taskId)) === "sidequest"
    ? "low"
    : "normal";
}

async function gitHead(
  checkout: string,
): Promise<{ sha: string; branch: string }> {
  const sha = await spawnCaptured([GIT, "-C", checkout, "rev-parse", "HEAD"], {
    timeoutMs: 120_000,
    wait: { layer: "git:rev-parse" },
  });
  if (sha.exitCode !== 0)
    throw new Error(
      `git rev-parse HEAD in ${checkout} failed (${sha.ended}): ${sha.stderr.trim()}`,
    );
  const branch = await spawnCaptured(
    [GIT, "-C", checkout, "symbolic-ref", "--short", "-q", "HEAD"],
    { timeoutMs: 120_000, wait: { layer: "git:symbolic-ref" } },
  );
  return {
    sha: sha.stdout.trim(),
    branch: branch.exitCode === 0 ? branch.stdout.trim() : "HEAD",
  };
}

async function writeJsonAtomic(path: string, value: unknown): Promise<void> {
  const tmp = `${path}.tmp.${process.pid}`;
  await writeFile(tmp, JSON.stringify(value, null, 2) + "\n");
  await rename(tmp, path);
}

/** The unfinished run of (project, command, checkout), if any. */
async function inflightRun(
  projectId: string,
  command: string,
  checkout: string,
): Promise<ProjectRun | null> {
  const [row] = await db
    .select()
    .from(_projectRuns)
    .where(
      and(
        eq(_projectRuns.projectId, projectId),
        eq(_projectRuns.command, command),
        eq(_projectRuns.checkout, checkout),
        isNull(_projectRuns.finishedAt),
      ),
    )
    .limit(1);
  return row ?? null;
}

/** Every unfinished run in `checkout`, whatever its command. */
export async function inflightRunsIn(checkout: string): Promise<ProjectRun[]> {
  return db
    .select()
    .from(_projectRuns)
    .where(
      and(eq(_projectRuns.checkout, checkout), isNull(_projectRuns.finishedAt)),
    );
}

/**
 * Start a run of `command` in `checkout`: read the checkout's manifest, write
 * the run's spec, insert its row (the claiming INSERT — one unfinished run per
 * project, command and checkout) and enqueue the job that runs it.
 *
 * When the same command already runs there: `join: true` answers that run
 * (`joined`); otherwise this waits for it to finish and starts its own —
 * a land's check must run on the tree it is about to land, which the running
 * one may not have seen.
 */
export async function startProjectRun(
  req: StartProjectRunRequest,
  opts: { join: boolean },
): Promise<StartProjectRun> {
  const file = await readProjectFile(req.checkout);
  if (file.kind === "missing")
    return {
      kind: "refused",
      reason: `The repository declares no commands: add ${PROJECT_FILE} — \`{ "commands": { "check": ["<executable>", "<arg>", …] } }\`, each run from the checkout's root.`,
    };
  if (file.kind === "invalid")
    return {
      kind: "refused",
      reason: `${PROJECT_FILE} is invalid: ${file.reason}`,
    };
  const declared = file.manifest.commands[req.command];
  if (declared === undefined) {
    const names = Object.keys(file.manifest.commands);
    return {
      kind: "refused",
      reason: `${PROJECT_FILE} declares no "${req.command}" command (declared: ${names.length ? names.join(", ") : "none"}).`,
    };
  }
  // A person running the command the app names as its build (the app's
  // Build button, or Run on it) is the app's build: recorded as `app`.
  const purpose: ProjectRunPurpose =
    req.purpose === "manual" && file.manifest.app?.build === req.command
      ? "app"
      : req.purpose;
  // A relative executable path is the repository's own script: resolved
  // against the checkout, as the manifest says commands run from its root.
  const [exe, ...args] = declared.argv;
  const argv = [
    exe !== undefined && exe.includes("/") && !isAbsolute(exe)
      ? join(req.checkout, exe)
      : (exe ?? ""),
    ...args,
  ];
  for (;;) {
    const running = await inflightRun(
      req.project.id,
      req.command,
      req.checkout,
    );
    if (running !== null) {
      if (opts.join) return { kind: "joined", run: running };
      await awaitProjectRun(running.id, null);
      continue;
    }
    const runId = projectRunIdKind.mint();
    const head = await gitHead(req.checkout);
    const opSlug = projectOpSlug(
      req.project.id,
      req.target === "main" ? "main" : (req.attemptId ?? "attempt"),
    );
    const spec: ProjectRunSpec = {
      v: 1,
      runId,
      projectId: req.project.id,
      command: req.command,
      argv,
      cwd: req.checkout,
      opSlug,
      branch: head.branch,
      lane: req.lane,
      priority: await priorityOf(req.conversationId),
      units: declared.units,
      timeoutMs: declared.timeoutMinutes * 60_000,
      logPath: projectRunsDir.file(runId, RUN_FILES.log),
      resultPath: projectRunsDir.file(runId, RUN_FILES.result),
      outcomePath: projectRunsDir.file(runId, RUN_FILES.outcome),
    };
    // Before the claim (no disk write inside its transaction): a lost race
    // leaves this run dir behind, reclaimed with the others after 30 days.
    await mkdir(projectRunsDir.file(runId), { recursive: true });
    await writeJsonAtomic(projectRunsDir.file(runId, RUN_FILES.spec), spec);
    try {
      // The row and its job commit together: an open row is always one a
      // job will close (a row left open by a failed enqueue would hold the
      // in-flight index — and every land of the project — forever).
      const row = await db.transaction(async (tx) => {
        const [inserted] = await tx
          .insert(_projectRuns)
          .values({
            id: runId,
            projectId: req.project.id,
            command: req.command,
            commandLine: commandLine(declared),
            target: req.target,
            purpose,
            attemptId: req.attemptId,
            conversationId: req.conversationId,
            checkout: req.checkout,
            headSha: head.sha,
            status: "running",
            opSlug,
            logPath: spec.logPath,
            startedAt: new Date(),
          })
          .returning();
        if (inserted === undefined)
          throw new Error(`project_runs: insert of ${runId} returned no row`);
        await projectRunJob.enqueue({ runId, purpose }, { tx });
        return inserted;
      });
      return { kind: "started", run: row };
    } catch (err) {
      if (!isInflightViolation(err)) throw err;
      // Lost the race to another start: take it from the top.
    }
  }
}

/**
 * A run that has ended but whose row is still open: closed exactly as the
 * job's `onEnded` closes it — first writer wins, so racing it is harmless.
 * Ended means `./equin project-exec` wrote the run's outcome file (its last
 * act, the authority `readRunClose` reads), or its supervised run is over (a
 * runner that died first: `crashed`, or a cancel). The outcome file is what
 * lets a waiter in ANOTHER process than the job's — a land's child, a call
 * resumed on the next backend — close and see the run as soon as it ends
 * rather than at its next minute's re-check. Read when someone waits on the
 * run, never swept.
 */
async function settleIfEnded(run: ProjectRun): Promise<void> {
  const outcomeWritten = await exists(
    projectRunsDir.file(run.id, RUN_FILES.outcome),
  );
  const supervised = await latestSupervisedRun(projectRunJob, {
    runId: run.id,
  });
  // Neither the outcome nor a closed supervised run: no supervised row yet
  // (the job, committed with the row, is still to be picked up), or running.
  // Residual: a job that dead-letters before its claim leaves no supervised
  // row, and this row open — its dead-letter is the loud trace.
  const supervisedEnded = supervised !== null && !supervised.open;
  if (!outcomeWritten && !supervisedEnded) return;
  await closeRun(
    run.id,
    // A user's Cancel stamps the run before it signals it: canceled, even
    // when the runner still got to write its outcome.
    supervised?.cancelled === true
      ? {
          status: "canceled",
          exitCode: null,
          opId: null,
          result: null,
          message: "Canceled.",
        }
      : await readRunClose(run.id, {
          // Read only when the runner died before its outcome file.
          exitCode: supervisedEnded ? supervised.exitCode : null,
          signal: null,
        }),
  );
}

/** How often a wait re-reads its run, against a runner that died unseen. */
const SETTLE_CHECK_MS = 60_000;

/**
 * Wait for `runId` to finish, or until `until` aborts (null: until it does),
 * and answer its row — finished, or still `running` when `until` aborted.
 *
 * Woken by the job's `onEnded` in this process, and by the run dir changing
 * (the runner writing its outcome file — heard in any process, so a land's
 * child or a backend that did not start the run hears the end at once). Once
 * a minute the row is re-read and checked against its supervised run
 * (`settleIfEnded`): a bound on a runner that died without an outcome, not
 * polling for the result. Waiting never touches the run: aborting `until`
 * ends only the wait.
 */
export async function awaitProjectRun(
  runId: ProjectRunId,
  until: AbortSignal | null,
): Promise<ProjectRun> {
  for (;;) {
    let wakeUp: () => void = () => {};
    const woken = new Promise<void>((resolve) => {
      wakeUp = resolve;
    });
    const off = onRunClosed(runId, wakeUp);
    until?.addEventListener("abort", wakeUp, { once: true });
    // Opened before the read below, so an outcome written in between is heard.
    const releaseWatch = await acquireDirWatch({
      dir: projectRunsDir.file(runId),
      scope: "children",
      onChange: (events) => {
        if (events.some((e) => basename(e.path) === RUN_FILES.outcome))
          wakeUp();
      },
      // The watch may have dropped the outcome's event: look again now.
      onLost: () => wakeUp(),
    });
    try {
      const run = await readRun(runId);
      if (run === null) throw new Error(`No project run ${runId}`);
      if (run.finishedAt !== null) return run;
      await settleIfEnded(run);
      if (until?.aborted === true) return (await readRun(runId)) ?? run;
      let timer: ReturnType<typeof setTimeout> | undefined;
      await Promise.race([
        woken,
        new Promise<void>((resolve) => {
          timer = setTimeout(resolve, SETTLE_CHECK_MS);
        }),
      ]);
      clearTimeout(timer);
    } finally {
      releaseWatch();
      off();
      until?.removeEventListener("abort", wakeUp);
    }
  }
}

/** Record that the land `runId` gated landed `sha`. */
export async function stampLandedSha(
  runId: ProjectRunId,
  sha: string,
): Promise<void> {
  await db
    .update(_projectRuns)
    .set({ landedSha: sha })
    .where(eq(_projectRuns.id, runId));
}
