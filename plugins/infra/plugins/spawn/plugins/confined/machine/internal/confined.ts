import { mkdir } from "node:fs/promises";
import { join } from "node:path";
import { realpath } from "@plugins/packages/plugins/timed-fs/core";
import {
  spawnCaptured,
  type SpawnResult,
} from "@plugins/infra/plugins/spawn/core";
import { SANDBOX_EXEC } from "@plugins/infra/plugins/paths/server";
import { confinedProfile } from "./profile";

/** Whether this host can run a confined child, and by what. */
export type Confinement =
  { kind: "sandbox-exec" } | { kind: "none"; reason: string };

/** `spawnConfined` on a host that cannot confine. Nothing was run. */
export class CannotConfineError extends Error {
  constructor(readonly reason: string) {
    super(`[spawn/confined] this host cannot confine a process: ${reason}`);
    this.name = "CannotConfineError";
  }
}

export interface ConfinedSpawnOptions {
  /**
   * Paths the child may read and execute from (its own install). The program
   * (`argv[0]`) must be inside one of them.
   */
  readOnly: readonly string[];
  /**
   * The one folder the child may write to, made if missing. Its `home/` and
   * `tmp/` are the child's `HOME` and `TMPDIR`, and it is the child's cwd.
   * Hand the child's input in here, and read its output from here.
   */
  workDir: string;
  /**
   * A folder the child may make unix sockets in, for a program that talks to
   * itself over one. A socket path is at most 104 bytes on macOS, so this is
   * a short path of its own rather than a folder of `workDir`.
   */
  socketDir?: string;
  /**
   * Mach services the child may look up, by global name. Each one is a way
   * out of the confinement as wide as what that service does for its callers:
   * list only what the program cannot start without.
   */
  machServices?: readonly string[];
  /**
   * How long the child may run (awake time), as `spawnCaptured`'s: a bound
   * around a program this repo does not control. `timedOut` on the result.
   */
  timeoutMs: number;
  signal?: AbortSignal;
}

let probed: Promise<Confinement> | undefined;

/**
 * Whether this host can confine, decided by one real confined run, never by
 * the platform's name alone: a process that is itself sandboxed is refused a
 * sandbox of its own ("Operation not permitted") on a host whose platform says
 * yes.
 *
 * Linux has no arm yet (`bwrap` would be it): `none`.
 */
export function confinement(): Promise<Confinement> {
  probed ??= probe();
  return probed;
}

async function probe(): Promise<Confinement> {
  if (process.platform !== "darwin" || SANDBOX_EXEC === null)
    return {
      kind: "none",
      reason: `no confinement is implemented for ${process.platform}`,
    };
  // This runtime's own binary, asked for its version: a program that is
  // certainly here, run under a profile that allows everything.
  const run = await spawnCaptured(
    [
      SANDBOX_EXEC,
      "-p",
      "(version 1)(allow default)",
      process.execPath,
      "--version",
    ],
    { timeoutMs: 10_000 },
  );
  if (run.exitCode === 0) return { kind: "sandbox-exec" };
  return {
    kind: "none",
    reason: `sandbox-exec refused a trial run (${run.ended}): ${run.stderr.trim()}`,
  };
}

/**
 * Run `argv` confined (see `confinedProfile` for what it can reach): no
 * network, writes only in `workDir`, reads only the system, `readOnly` and
 * `workDir`, and an environment of its own — nothing of the parent's is
 * inherited, so no token or path of the server's reaches the child.
 *
 * Throws `CannotConfineError` where the host cannot confine; never runs the
 * program unconfined. The result is `spawnCaptured`'s: a non-zero exit or a
 * timeout is the caller's to classify.
 *
 * No flaw: a caller could still pass a wide `readOnly` (a home folder); what
 * a program needs to read is the caller's knowledge, not this function's.
 */
export async function spawnConfined(
  argv: readonly [program: string, ...args: string[]],
  options: ConfinedSpawnOptions,
): Promise<SpawnResult> {
  const host = await confinement();
  if (host.kind === "none" || SANDBOX_EXEC === null)
    throw new CannotConfineError(
      host.kind === "none" ? host.reason : "sandbox-exec is not installed",
    );

  await mkdir(options.workDir, { recursive: true });
  const workDir = await realpath(options.workDir);
  const home = join(workDir, "home");
  const tmp = join(workDir, "tmp");
  await mkdir(home, { recursive: true });
  await mkdir(tmp, { recursive: true });
  const readOnly = await Promise.all(options.readOnly.map((p) => realpath(p)));
  const socketDir =
    options.socketDir === undefined
      ? undefined
      : await realpath(options.socketDir);
  const program = await realpath(argv[0]);
  if (!readOnly.some((dir) => program === dir || program.startsWith(`${dir}/`)))
    throw new Error(
      `[spawn/confined] the program ${program} is outside every readOnly path (${readOnly.join(", ")}): it could not be executed`,
    );

  const profile = confinedProfile({
    readOnly,
    workDir,
    socketDir,
    machServices: options.machServices ?? [],
  });
  return spawnCaptured(
    [
      SANDBOX_EXEC,
      ...profile.params.flatMap(([name, value]) => ["-D", `${name}=${value}`]),
      "-p",
      profile.text,
      program,
      ...argv.slice(1),
    ],
    {
      cwd: workDir,
      env: { HOME: home, TMPDIR: tmp, PATH: "/usr/bin:/bin" },
      timeoutMs: options.timeoutMs,
      signal: options.signal,
    },
  );
}
