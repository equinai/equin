import { mkdir, rename, writeFile } from "node:fs/promises";
import { basename, join } from "node:path";
import { z } from "zod";
import { readFile } from "@plugins/packages/plugins/timed-fs/core";
import { acquireDirWatch } from "@plugins/infra/plugins/file-watcher/server";
import {
  defineSupervisedJob,
  latestSupervisedRun,
} from "@plugins/infra/plugins/jobs/plugins/supervised-job/server";
import { defineLogSink } from "@plugins/primitives/plugins/log-channels/server";
import { recordDelivery } from "@plugins/tasks/plugins/tasks-core/server";
import type { Project } from "@plugins/conversations/plugins/workspace/core";
import {
  awaitProjectRun,
  describeFinishedRun,
  inflightRunsIn,
  projectOf,
  stampLandedSha,
  startProjectRun,
} from "@plugins/conversations/plugins/workspace/plugins/repo/plugins/project-runs/machine";
import { projectRunIdKind } from "@plugins/conversations/plugins/workspace/plugins/repo/plugins/project-runs/core";
import { LAND_CHECK_FAILED, repoLandIdKind, type RepoLandId } from "../../core";
import { repoLandLocksDir, repoLandsDir } from "../../data-dirs";
import { land, type LandCheck } from "./land";

const repoLandLog = defineLogSink({
  id: "repo-land",
  description:
    "Agents' lands onto registered repositories: each `land` run's squash, rebase, check and fast-forward of the project's main.",
});

/** What an agent asked to land: written by the tool before the run starts. */
const LandSpecSchema = z.object({
  v: z.literal(1),
  landId: repoLandIdKind.schema,
  projectId: z.string(),
  /** The attempt's checkout (absolute). */
  checkout: z.string(),
  attemptId: z.string(),
  conversationId: z.string(),
  message: z.string().min(1),
});
export type LandSpec = z.infer<typeof LandSpecSchema>;

/** What a land did, written by its run once it is over. */
const LandOutcomeSchema = z.discriminatedUnion("kind", [
  z.object({
    kind: z.literal("landed"),
    projectName: z.string(),
    sha: z.string(),
    subject: z.string(),
    /** The project run of the check this land passed, if one recorded it. */
    checkRunId: projectRunIdKind.schema.nullable(),
  }),
  z.object({ kind: z.literal("refused"), reason: z.string() }),
]);
export type LandOutcomeFile = z.infer<typeof LandOutcomeSchema>;

export const LAND_FILES = {
  request: "request.json",
  outcome: "outcome.json",
} as const;

async function writeJsonAtomic(path: string, value: unknown): Promise<void> {
  const tmp = `${path}.tmp.${process.pid}`;
  await writeFile(tmp, JSON.stringify(value, null, 2) + "\n");
  await rename(tmp, path);
}

async function readJson<T>(
  path: string,
  schema: z.ZodType<T>,
): Promise<T | null> {
  let text: string;
  try {
    text = await readFile(path, "utf8");
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === "ENOENT") return null;
    throw err;
  }
  return schema.parse(JSON.parse(text));
}

/** The land's request, or null when no land `landId` was asked for here. */
export function readLandSpec(landId: RepoLandId): Promise<LandSpec | null> {
  return readJson(
    repoLandsDir.file(landId, LAND_FILES.request),
    LandSpecSchema,
  );
}

/** What land `landId` did, or null while it has not ended (or crashed). */
export function readLandOutcome(dir: string): Promise<LandOutcomeFile | null> {
  return readJson(join(dir, LAND_FILES.outcome), LandOutcomeSchema);
}

/**
 * A land's check, through the project runner: a run of the project's `check`
 * on the rebased checkout (a host CPU grant, a `project` op, a project run
 * row), waited for to its end. The land's run waits on it, not a request:
 * `awaitProjectRun` hears the end from the run dir, in this child too.
 */
function runnerCheck(
  project: Project,
  attemptId: string,
  conversationId: string,
): (checkout: string) => Promise<LandCheck> {
  return async (checkout) => {
    const started = await startProjectRun(
      {
        project,
        checkout,
        target: "attempt",
        purpose: "land",
        command: "check",
        attemptId,
        conversationId,
        lane: "background",
      },
      { join: false },
    );
    if (started.kind === "refused")
      return { kind: "refused", reason: started.reason };
    const run = await awaitProjectRun(started.run.id, null);
    if (run.status === "passed") return { kind: "passed", runId: run.id };
    return {
      kind: "refused",
      reason: `${LAND_CHECK_FAILED}${await describeFinishedRun(run)}`,
    };
  };
}

/** In-process wake-ups of a land's waiters, from the job's `onEnded`. */
const waiters = new Map<string, Set<() => void>>();

function onLandEnded(landId: string, wakeUp: () => void): () => void {
  let set = waiters.get(landId);
  if (!set) waiters.set(landId, (set = new Set()));
  set.add(wakeUp);
  return () => {
    set.delete(wakeUp);
    if (set.size === 0 && waiters.get(landId) === set) waiters.delete(landId);
  };
}

/**
 * One land, as a run of its own: squash, rebase, the project's check, then
 * the fast-forward of the project's main (`land.ts`) — then its outcome
 * written for the tool to answer from, before anything else. What follows a
 * land in the database (`finishLand`) is not the child's: it runs in a
 * serving backend, from `onEnded` and from the tool's wait, so nothing the
 * child might fail on after main moved can leave a land unrecorded.
 *
 * A child process (`run`), not the request: the land holds the project's
 * land lock and waits on its check for as long as the check runs, and a
 * backend switch neither waits on it nor cuts it (`acrossSwitch: finish` —
 * the child goes on in its slot; the tool's call answers at once with the
 * land id and the agent waits again on the next backend).
 *
 * Runs at most once: one attempt (`runAttempts: 1`), and a body that finds
 * its outcome already written refuses — so main is never fast-forwarded
 * twice for one land. Within the run the fast-forward follows a passed check
 * in the same call (`land`), so no path reaches it without the check.
 * Residual: a child killed between the fast-forward and the outcome write (a
 * few ms) leaves main moved and no outcome — the tool says so and names main
 * to look at.
 */
export const repoLandJob = defineSupervisedJob({
  name: "workspace.repo-land",
  description:
    "Lands an agent's work on a registered repository's main: squash, rebase, the project's check, then the fast-forward — in a process of its own, so a backend switch neither waits on nor cuts it.",
  input: z.object({ landId: repoLandIdKind.schema }),
  channel: repoLandLog,
  activity: {
    title: "Land an agent's work on its project",
    doing: "Landing",
  },
  acrossSwitch: {
    finish:
      "an agent is waiting for its land, which works in the project's checkout, not this app's code: the land finishes in its slot and the agent's next call answers from its outcome",
  },
  runAttempts: 1,
  lock: (input) => input.landId,
  async run({ landId }, { log }) {
    const dir = repoLandsDir.file(landId);
    const spec = await readLandSpec(landId);
    if (spec === null)
      throw new Error(`No land ${landId}: ${dir} has no request`);
    if ((await readLandOutcome(dir)) !== null)
      throw new Error(
        `Land ${landId} already ran (${dir} holds its outcome): a land runs once`,
      );
    const project = projectOf(spec.projectId);
    log(`land ${landId}: ${project.name}, ${spec.checkout}`);
    // A command the agent started (run_project_command answers with a run id
    // and returns) may still run in the checkout: the land rewrites its tree,
    // so it waits that run out first.
    for (const running of await inflightRunsIn(spec.checkout)) {
      log(`land ${landId}: waiting out run ${running.id} in the checkout`);
      await awaitProjectRun(running.id, null);
    }
    const outcome = await land({
      checkout: spec.checkout,
      projectPath: project.path,
      message: spec.message,
      conversationId: spec.conversationId,
      attemptId: spec.attemptId,
      lockFile: repoLandLocksDir.file(`${project.id}.lock`),
      check: runnerCheck(project, spec.attemptId, spec.conversationId),
    });
    const written: LandOutcomeFile =
      outcome.kind === "refused"
        ? { kind: "refused", reason: outcome.reason }
        : {
            kind: "landed",
            projectName: project.name,
            sha: outcome.sha,
            subject: outcome.subject,
            checkRunId: outcome.checkRunId,
          };
    await writeJsonAtomic(join(dir, LAND_FILES.outcome), written);
    log(
      `land ${landId}: ${written.kind === "landed" ? `landed ${written.sha}` : `refused: ${written.reason}`}`,
    );
  },
  // Records a land the child made (idempotent; a throw here is retried as the
  // job's own failure), then wakes this process's waiters.
  async onEnded(_runId, _terminal, { input }) {
    const outcome = await readLandOutcome(repoLandsDir.file(input.landId));
    if (outcome?.kind === "landed") await finishLand(input.landId, outcome);
    const set = waiters.get(input.landId);
    if (!set) return;
    waiters.delete(input.landId);
    for (const w of set) w();
  },
});

/**
 * What follows a land in the database: the check's run stamped with the
 * landed commit and the attempt's `landed` delivery recorded (which completes
 * its task once the conversation ends, like a push — tasks-core's
 * `DELIVERY_COMPLETES_WHEN`). Idempotent (an update and an upsert): called from the job's
 * `onEnded` and from the tool's wait before it answers "Landed", whichever
 * comes first, so the answer never runs ahead of the record.
 */
export async function finishLand(
  landId: RepoLandId,
  outcome: Extract<LandOutcomeFile, { kind: "landed" }>,
): Promise<void> {
  const spec = await readLandSpec(landId);
  if (spec === null) throw new Error(`No land ${landId}: it has no request`);
  if (outcome.checkRunId !== null)
    await stampLandedSha(outcome.checkRunId, outcome.sha);
  await recordDelivery(spec.conversationId, {
    basis: "landed",
    sha: outcome.sha,
    summary: `Landed ${outcome.sha.slice(0, 12)} on ${outcome.projectName}'s main: ${outcome.subject}`,
  });
}

/**
 * Ask for a land: mint its id, write its request and enqueue its run. The
 * agent's call then waits on it (`awaitLand`).
 */
export async function requestLand(
  req: Omit<LandSpec, "v" | "landId">,
): Promise<RepoLandId> {
  const landId = repoLandIdKind.mint();
  const dir = repoLandsDir.file(landId);
  await mkdir(dir, { recursive: true });
  await writeJsonAtomic(repoLandsDir.file(landId, LAND_FILES.request), {
    v: 1,
    landId,
    ...req,
  } satisfies LandSpec);
  await repoLandJob.enqueue({ landId });
  return landId;
}

/** Where a land stands, as `awaitLand` answers it. */
export type LandWait =
  | { kind: "ended"; outcome: LandOutcomeFile }
  /** Its run is over with no outcome written: it died (`why` says how). */
  | { kind: "crashed"; why: string }
  | { kind: "running" };

/** How often a wait re-reads its land's run, against a child that died unseen. */
const RUN_CHECK_MS = 60_000;

/**
 * Wait for the land in `dir` to end, or until `until` aborts — never longer;
 * waiting never touches the land.
 *
 * Woken by its outcome file appearing (heard in any process — the call may
 * wait on a backend that did not start the land) and by the job's `onEnded`
 * in this process; once a minute `runEnded` is asked (a child that died
 * without an outcome), a bound on a lost wake-up, not polling for the
 * result. Exported for its test, which hands `runEnded`.
 */
export async function awaitLand(
  landId: string,
  dir: string,
  until: AbortSignal,
  runEnded: () => Promise<{ ended: false } | { ended: true; why: string }>,
): Promise<LandWait> {
  for (;;) {
    let wakeUp: () => void = () => {};
    const woken = new Promise<void>((resolve) => {
      wakeUp = resolve;
    });
    const off = onLandEnded(landId, wakeUp);
    until.addEventListener("abort", wakeUp, { once: true });
    // Opened before the reads below, so an outcome written in between is heard.
    const releaseWatch = await acquireDirWatch({
      dir,
      scope: "children",
      onChange: (events) => {
        if (events.some((e) => basename(e.path) === LAND_FILES.outcome))
          wakeUp();
      },
      // The watch may have dropped the outcome's event: look again now.
      onLost: () => wakeUp(),
    });
    try {
      const outcome = await readLandOutcome(dir);
      if (outcome !== null) return { kind: "ended", outcome };
      const run = await runEnded();
      if (run.ended) {
        // The outcome is written before the child exits; read it once more
        // in case it landed between the two reads.
        const late = await readLandOutcome(dir);
        if (late !== null) return { kind: "ended", outcome: late };
        return { kind: "crashed", why: run.why };
      }
      if (until.aborted) return { kind: "running" };
      let timer: ReturnType<typeof setTimeout> | undefined;
      await Promise.race([
        woken,
        new Promise<void>((resolve) => {
          timer = setTimeout(resolve, RUN_CHECK_MS);
        }),
      ]);
      clearTimeout(timer);
    } finally {
      releaseWatch();
      off();
      until.removeEventListener("abort", wakeUp);
    }
  }
}

/** Whether land `landId`'s run is over, read from its supervised run. */
export async function landRunEnded(
  landId: RepoLandId,
): Promise<{ ended: false } | { ended: true; why: string }> {
  const run = await latestSupervisedRun(repoLandJob, { landId });
  // No row yet: the run is still to be picked up from the queue. Residual: a
  // queue row dead-lettered before its claim leaves no supervised row, and
  // the land reads as still going — its dead-letter is the loud trace.
  if (run === null || run.open) return { ended: false };
  return {
    ended: true,
    why: run.cancelled
      ? "canceled"
      : (run.errorMessage ?? `its process ended with exit ${run.exitCode}`),
  };
}
