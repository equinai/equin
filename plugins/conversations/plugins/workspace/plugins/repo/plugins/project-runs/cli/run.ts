import { rmdirSync, writeFileSync, renameSync } from "node:fs";
import { readFileSync } from "@plugins/packages/plugins/timed-fs/core";
import { armAwakeDeadline } from "@plugins/packages/plugins/deadline/core";
import { signalProcessGroup } from "@plugins/packages/plugins/proc-table/core";
import { dirname } from "node:path";
import type { CliAction } from "@plugins/framework/plugins/cli/core";
import { withForeignOp } from "@plugins/framework/plugins/cli/plugins/op-runtime/cli";
import { asNamespace } from "@plugins/infra/plugins/namespace/core";
import { spawnToFile } from "@plugins/infra/plugins/spawn/core";
import { asAppPath } from "@plugins/infra/plugins/host-fs/plugins/user-path/core";
import { worktreeDataDir } from "@plugins/infra/plugins/paths/core";
import {
  projectRunIdKind,
  ProjectRunSpecSchema,
  RESULT_ENV,
  RUN_FILES,
  type ProjectRunOutcomeFile,
} from "../core";
import { projectRunsDir } from "../data-dirs";

/**
 * The environment a project's command gets: this process's, minus every
 * `EQUIN_*` variable (they describe equin's own process, not the project's
 * run), plus the grant share it runs under and `$EQUIN_RESULT`.
 */
function commandEnv(
  share: Record<string, string>,
  resultPath: string,
): Record<string, string | undefined> {
  const env: Record<string, string | undefined> = {};
  for (const [k, v] of Object.entries(process.env)) {
    if (!k.startsWith("EQUIN_")) env[k] = v;
  }
  return { ...env, ...share, [RESULT_ENV]: resultPath };
}

function writeJsonAtomic(path: string, value: unknown): void {
  const tmp = `${path}.tmp.${process.pid}`;
  writeFileSync(tmp, JSON.stringify(value) + "\n");
  renameSync(tmp, path);
}

/**
 * The op's marker directory (`~/.equin/worktrees/<opSlug>/ops/`) and its
 * parent are this run's alone to leave behind — nothing else lives under a
 * `repo-…` slug — so they go once empty; another run of the same slug still
 * holding its marker keeps them (ENOTEMPTY).
 */
function dropEmptyOpDirs(opSlug: string): void {
  const root = worktreeDataDir(asNamespace(opSlug));
  for (const dir of [`${root}/ops`, root]) {
    try {
      rmdirSync(dir);
    } catch (err) {
      const code = (err as NodeJS.ErrnoException).code;
      if (code === "ENOTEMPTY" || code === "ENOENT" || code === "EEXIST")
        return;
      throw err;
    }
  }
}

/** How long a timed-out command has after SIGTERM before SIGKILL. */
const KILL_GRACE_MS = 10_000;

const run: CliAction<[string], Record<string, never>> = async (runIdArg) => {
  const runId = projectRunIdKind.parse(runIdArg);
  const spec = ProjectRunSpecSchema.parse(
    JSON.parse(
      readFileSync(projectRunsDir.file(runId, RUN_FILES.spec), "utf8"),
    ),
  );
  if (spec.runId !== runId)
    throw new Error(
      `project-exec: ${projectRunsDir.file(runId, RUN_FILES.spec)} names run ${spec.runId}, not ${runId}`,
    );
  let outcomeFile: ProjectRunOutcomeFile | null = null;
  const outcome = await withForeignOp(
    "project",
    {
      opSlug: asNamespace(spec.opSlug),
      branch: spec.branch,
      lane: spec.lane,
      priority: spec.priority,
    },
    { max: spec.units, subject: `${spec.projectId} ${spec.command}` },
    async (grant, ctx) =>
      // The whole grant: the command is this op's entire remaining work.
      grant.run(
        async (share) => {
          const startedAt = new Date().toISOString();
          let timedOut = false;
          // The command's process group while it may still run; null once
          // it ended, so a late deadline signals nobody.
          let group: number | null = null;
          let disarmKill: (() => void) | null = null;
          // The declared bound counts awake time: a nap is not run time.
          const disarm = armAwakeDeadline(spec.timeoutMs, () => {
            timedOut = true;
            // The whole group: what the command started dies with it. A
            // command that outlives TERM by the grace is killed outright.
            if (group !== null) signalProcessGroup(group, "SIGTERM");
            disarmKill = armAwakeDeadline(KILL_GRACE_MS, () => {
              if (group !== null) signalProcessGroup(group, "SIGKILL");
            });
          });
          try {
            const spawned = await spawnToFile(spec.argv, {
              cwd: spec.cwd,
              env: commandEnv(share.env(), spec.resultPath),
              outputPath: asAppPath(spec.logPath),
              processGroup: "own",
              onSpawn: (child) => {
                group = child.pid;
              },
            }).then(
              (result) => ({ kind: "ended" as const, result }),
              (err: unknown) => ({ kind: "not-started" as const, err }),
            );
            group = null;
            if (spawned.kind === "not-started") {
              // The command never ran (no such executable, not executable):
              // a failed run whose reason the agent reads, not a crash.
              outcomeFile = {
                v: 1,
                opId: ctx.opId,
                exitCode: null,
                signal: null,
                timedOut: false,
                spawnError: String(
                  spawned.err instanceof Error
                    ? spawned.err.message
                    : spawned.err,
                ),
                startedAt,
                finishedAt: new Date().toISOString(),
              };
              return "failed" as const;
            }
            const { result } = spawned;
            outcomeFile = {
              v: 1,
              opId: ctx.opId,
              exitCode: result.signalCode === null ? result.exitCode : null,
              signal: result.signalCode,
              timedOut,
              spawnError: null,
              startedAt,
              finishedAt: new Date().toISOString(),
            };
            return result.exitCode === 0 && result.signalCode === null
              ? ("success" as const)
              : ("failed" as const);
          } finally {
            disarm();
            (disarmKill as (() => void) | null)?.();
          }
        },
        { units: grant.units },
      ),
  );
  if (outcomeFile === null)
    throw new Error(
      `project-exec: run ${runId} ended (${outcome}) without its command's outcome`,
    );
  writeJsonAtomic(spec.outcomePath, outcomeFile);
  dropEmptyOpDirs(spec.opSlug);
  console.log(
    `project-exec: ${spec.projectId} ${spec.command} ${outcome} (${dirname(spec.outcomePath)})`,
  );
};

export default run;
