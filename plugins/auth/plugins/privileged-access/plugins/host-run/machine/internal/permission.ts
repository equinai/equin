import { isAbsolute } from "node:path";
import { z } from "zod";
import { definePermission } from "@plugins/auth/plugins/privileged-access/server";
import { tildePath } from "@plugins/infra/plugins/launcher/plugins/granted-folders/core";
import { cancelSupervisedJobByLock } from "@plugins/infra/plugins/jobs/plugins/supervised-job/server";
import { HOME_DIR } from "@plugins/infra/plugins/paths/plugins/data-root-layout/core";
import { stat } from "@plugins/packages/plugins/timed-fs/core";
import { getAttempt } from "@plugins/tasks/plugins/tasks-core/server";
import { commandRefusal } from "./command";
import { hostRunJob } from "./job";
import { HostRunScopeSchema, type HostRunScope } from "./scope";

async function isFolder(path: string): Promise<boolean> {
  try {
    return (await stat(path)).isDirectory();
  } catch (err) {
    const { code } = err as NodeJS.ErrnoException;
    if (code === "ENOENT" || code === "ENOTDIR") return false;
    throw err;
  }
}

/**
 * Run one command outside the sandbox, as the user: the escape hatch for
 * whatever no narrower permission covers, so an agent never hands the user a
 * command to paste.
 *
 * Touch ID, always: it can do anything the user can. The signature is over the
 * whole command and its folder, which is what every surface shows.
 */
export const hostRun = definePermission<
  HostRunScope,
  { command: string; cwd?: string }
>({
  id: "host.run",
  summary: "Run any one command outside the sandbox",
  level: "signed",
  scope: HostRunScopeSchema,
  ask: {
    input: z.strictObject({
      command: z.string(),
      cwd: z.string().optional(),
    }),
    resolve: async ({ command, cwd }, asker) => {
      const why = commandRefusal(command);
      if (why !== null) return { kind: "refused", message: why };
      const folder = cwd ?? (await getAttempt(asker.checkout))?.worktreePath;
      if (folder === undefined || !isAbsolute(folder))
        return {
          kind: "refused",
          message: "cwd must be a full path (it starts with /).",
        };
      // It is shown to the user beside the command: the same rule holds.
      if (commandRefusal(folder) !== null || folder.includes("\n"))
        return { kind: "refused", message: "cwd holds an unusual character." };
      if (!(await isFolder(folder)))
        return { kind: "refused", message: `${folder} is not a folder.` };
      return { kind: "scope", scope: { command, cwd: folder } };
    },
  },
  signedScope: ({ command, cwd }) => ({ command, cwd }),
  title: () => "Run a command",
  subject: () => "run a command outside its sandbox, as you",
  verbatim: ({ command, cwd }) =>
    `${command}\n\n(in ${tildePath(cwd, HOME_DIR)})`,
  lifetime: {
    kind: "once",
    defaultMinutes: 10,
    maxMinutes: 60,
    start: async (grant) => {
      await hostRunJob.enqueue({ grantId: grant.id });
    },
    stop: async (grant) => {
      const out = await cancelSupervisedJobByLock(hostRunJob, {
        grantId: grant.id,
      });
      // Cancelled before its child was up: it reads its grant closed, and
      // runs nothing.
      const unstarted =
        out.kind === "not-running" ||
        (!out.outcome.ok &&
          (out.outcome.reason === "not-spawned" ||
            out.outcome.reason === "no-pid"));
      return unstarted ? "not-running" : "stopping";
    },
  },
  guidance:
    "run ONE command outside your sandbox, as the user, when the sandbox refuses it and no narrower permission does it (folder.write for a folder, process.stop for a process, box.window for a server). This is what you use instead of giving the user a command to paste: never do that. `scope: { command, cwd? }` (cwd: a full path, by default your workspace). /bin/zsh -c, no terminal and no input, so nothing that prompts (no sudo). The user reads the whole command before Touch ID: make it short, plain and self-contained, with full paths, and have it check what it is about to change and print what it did. It runs once: you are woken with its exit code and the end of its output, which stays in this conversation, so never print a secret. What it leaves running in the background ends with it. The project's rules still hold (no push, no build of main).",
  recorded: { elsewhere: "What it printed and how it ended, on this request" },
  opened: () => "",
  afterClose: () => "It does not run.",
});
