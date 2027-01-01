import type { AppPath } from "@plugins/infra/plugins/host-fs/plugins/user-path/core";
import { isDeclaredEnvName } from "@plugins/infra/plugins/launcher/plugins/env-names/core";
import { spawnToFile } from "@plugins/infra/plugins/spawn/core";
import { armAwakeDeadline } from "@plugins/packages/plugins/deadline/core";
import { signalProcessGroup } from "@plugins/packages/plugins/proc-table/core";
import type { HostRunOutcome } from "./outcome";

/** How long a command has to end after its limit's SIGTERM. */
const KILL_GRACE_MS = 5_000;

/** The user's environment as the backend has it, without the app's own variables (which would make a command act as this backend). */
export function commandEnv(
  env: Record<string, string | undefined>,
): Record<string, string | undefined> {
  return Object.fromEntries(
    Object.entries(env).filter(([name]) => !isDeclaredEnvName(name)),
  );
}

/** Run `command` to its end or its limit, its output appended to `outputPath`; whatever it leaves running in its process group ends with it. For a process of its own (a supervised run): stopped by SIGTERM, it exits, and the command ends with it. */
export async function runCommand(at: {
  command: string;
  cwd: string;
  limitMs: number;
  outputPath: AppPath;
}): Promise<HostRunOutcome> {
  // This process's run is stopped by a signal (the user's Stop it), and the
  // command, in a group of its own, does not get it: exiting is what ends that
  // group (`spawnToFile`'s exit hook, SIGKILL), and a signal alone runs no exit
  // hook.
  const stop = () => process.exit(143);
  process.on("SIGTERM", stop);
  let timedOut = false;
  let pid: number | null = null;
  let cancelKill = () => {};
  const signal = (name: NodeJS.Signals) => {
    if (pid !== null) signalProcessGroup(pid, name);
  };
  const cancelLimit = armAwakeDeadline(at.limitMs, () => {
    timedOut = true;
    signal("SIGTERM");
    cancelKill = armAwakeDeadline(KILL_GRACE_MS, () => signal("SIGKILL"));
  });
  try {
    const shell = process.platform === "darwin" ? "/bin/zsh" : "/bin/bash";
    const ended = await spawnToFile([shell, "-c", at.command], {
      cwd: at.cwd,
      env: commandEnv(process.env),
      outputPath: at.outputPath,
      processGroup: "own",
      onSpawn: (child) => {
        pid = child.pid;
      },
    });
    return { exitCode: ended.exitCode, signal: ended.signalCode, timedOut };
  } finally {
    cancelLimit();
    cancelKill();
    process.off("SIGTERM", stop);
  }
}
