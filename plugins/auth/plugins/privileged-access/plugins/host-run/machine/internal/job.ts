import { mkdir, open, writeFile } from "node:fs/promises";
import { z } from "zod";
import { db } from "@plugins/database/server";
import { finishOnce } from "@plugins/auth/plugins/privileged-access/machine";
import { readGrant } from "@plugins/auth/plugins/privileged-access/server";
import { defineSupervisedJob } from "@plugins/infra/plugins/jobs/plugins/supervised-job/server";
import { access, readFile } from "@plugins/packages/plugins/timed-fs/core";
import { defineLogSink } from "@plugins/primitives/plugins/log-channels/server";
import { hostRunsDir } from "../../data-dirs";
import {
  HostRunOutcomeSchema,
  hostRunResult,
  OUTPUT_SHOWN,
  type HostRunEnd,
} from "./outcome";
import { runCommand } from "./run-command";
import { HostRunScopeSchema } from "./scope";

const hostRunLog = defineLogSink({
  id: "host-run",
  description:
    "Runs of commands the user approved for an agent (host.run): when each started and how it ended. Their output is in the host-runs folder.",
});

const outputPath = (grantId: string) => hostRunsDir.file(grantId, "output.log");
const outcomePath = (grantId: string) =>
  hostRunsDir.file(grantId, "outcome.json");

async function exists(path: string): Promise<boolean> {
  try {
    await access(path);
    return true;
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === "ENOENT") return false;
    throw err;
  }
}

async function readEnd(grantId: string): Promise<HostRunEnd> {
  if (!(await exists(hostRunsDir.file(grantId))))
    return { kind: "never-started" };
  if (!(await exists(outcomePath(grantId)))) return { kind: "lost" };
  return {
    kind: "ended",
    outcome: HostRunOutcomeSchema.parse(
      JSON.parse(await readFile(outcomePath(grantId), "utf8")),
    ),
  };
}

/** The last {@link OUTPUT_SHOWN} characters of `path`, never reading more than that needs. */
export async function readOutputEnd(
  path: string,
): Promise<{ text: string; cut: boolean }> {
  if (!(await exists(path))) return { text: "", cut: false };
  const file = await open(path, "r");
  try {
    const { size } = await file.stat();
    // A character is at most 4 bytes in UTF-8.
    const from = Math.max(0, size - OUTPUT_SHOWN * 4);
    const { buffer, bytesRead } = await file.read({
      buffer: Buffer.alloc(size - from),
      position: from,
    });
    const text = buffer.subarray(0, bytesRead).toString("utf8");
    return {
      text: text.slice(-OUTPUT_SHOWN),
      cut: from > 0 || text.length > OUTPUT_SHOWN,
    };
  } finally {
    await file.close();
  }
}

/**
 * Runs one approved command, in a child of its own: main redeploys itself many
 * times a day, and the command must outlive that. At most once: the run's
 * folder is made, exclusively, just before the command starts, so no replay
 * can start it again.
 */
export const hostRunJob = defineSupervisedJob({
  name: "privileged-access.host-run",
  description:
    "Runs the one command the user approved for an agent outside its sandbox, then tells the agent how it ended and what it printed.",
  input: z.object({ grantId: z.string() }),
  channel: hostRunLog,
  activity: {
    title: "Run a command you approved for an agent",
    doing: "Running",
  },
  acrossSwitch: {
    finish:
      "the user approved this command once, and it has nothing to do with the code main serves: cutting it would leave it half done",
  },
  runAttempts: 1,
  lock: (input) => input.grantId,
  async run({ grantId }, { log }) {
    const grant = await readGrant(db, grantId);
    // Closed before it started (the user's Stop).
    if (grant?.state !== "open") return;
    const { command, cwd } = HostRunScopeSchema.parse(grant.scope);
    await hostRunsDir.ensure();
    await mkdir(hostRunsDir.file(grantId));
    log(`${grantId}: started, at most ${grant.minutes} min`);
    const outcome = await runCommand({
      command,
      cwd,
      limitMs: grant.minutes * 60_000,
      outputPath: outputPath(grantId),
    });
    await writeFile(outcomePath(grantId), JSON.stringify(outcome));
    log(`${grantId}: ${JSON.stringify(outcome)}`);
  },
  async onEnded(_runId, _terminal, { input: { grantId }, cancelled }) {
    const grant = await readGrant(db, grantId);
    if (grant?.state !== "open") return;
    await finishOnce(grantId, {
      result: hostRunResult({
        end: await readEnd(grantId),
        minutes: grant.minutes,
        stoppedByUser: cancelled,
        output: await readOutputEnd(outputPath(grantId)),
        logPath: outputPath(grantId),
      }),
      stoppedByUser: cancelled,
    });
  },
});
