import {
  openOwnedFd,
  type OwnedFd,
} from "@plugins/packages/plugins/owned-fd/core";
import { spawnAtTier } from "@plugins/packages/plugins/spawn-priority/core";
import { noteChildEnded } from "./kill-watch";
import { childEnv } from "./child-env";
import { trackLiveChild } from "./live-children";
import { killProcessGroup } from "./kill-process-group";
import { endProcessGroup } from "./process-group";
import { peakFootprintRequest, readResourceUsage } from "./resource-usage";
import { signalName } from "./signal-code";
import { claimSpawnFiles } from "./spawn-scratch";
import type {
  SpawnGroupResult,
  SpawnPassthroughOptions,
  SpawnPassthroughResult,
  SpawnToFileOptions,
} from "./types";

/**
 * Run a child to completion with stdout/stderr INHERITED (the child writes
 * straight to the parent's terminal — no JS streams, nothing to wedge) and
 * stdin ignored unless `stdin: "inherit"` is asked for. For the exec-shaped
 * sites: build steps and the push flow's subprocesses.
 *
 * A non-zero exit is a RESULT — callers branch (most `process.exit(1)`).
 * `onSpawn` exposes `{ pid, kill }` synchronously for signal forwarding
 * (relaying SIGINT/SIGTERM from the parent so a kill never strands the child).
 */
export function spawnPassthrough(
  argv: string[],
  opts: SpawnPassthroughOptions & { processGroup: "own" },
): Promise<SpawnGroupResult>;
export function spawnPassthrough(
  argv: string[],
  opts?: SpawnPassthroughOptions,
): Promise<SpawnPassthroughResult>;
export function spawnPassthrough(
  argv: string[],
  opts: SpawnPassthroughOptions = {},
): Promise<SpawnPassthroughResult | SpawnGroupResult> {
  return runToCompletion(argv, opts, "inherit");
}

/**
 * {@link spawnPassthrough}, with the child's stdout AND stderr appended to one
 * file instead of inherited (`>> path 2>&1`): an owned kernel fd, so — like every
 * spawn here — there is no JS stream to wedge, and stdout/stderr keep their
 * interleaving in the file. The file is created when missing.
 *
 * For a child whose output is a RECORD — a run transcript a reader follows from
 * the file while it grows (supervised-job's attached runs), or one of several
 * concurrent children whose outputs must not interleave (`./equin test`'s
 * per-file bun:test processes, with `processGroup: "own"`: what each left
 * behind is named and SIGKILLed, as for `spawnPassthrough`). The parent's handle
 * on the descriptor is closed once the child holds its own.
 */
export function spawnToFile(
  argv: string[],
  opts: SpawnToFileOptions & { processGroup: "own" },
): Promise<SpawnGroupResult>;
export function spawnToFile(
  argv: string[],
  opts: SpawnToFileOptions,
): Promise<SpawnPassthroughResult>;
export async function spawnToFile(
  argv: string[],
  opts: SpawnToFileOptions,
): Promise<SpawnPassthroughResult | SpawnGroupResult> {
  const fd = await openOwnedFd(opts.outputPath, "a");
  let open = true;
  const close = (): void => {
    if (!open) return;
    open = false;
    fd.close();
  };
  try {
    // The child holds its own duplicate once spawned, so the parent's copy is
    // closed right then — a long run must not pin it in the parent too.
    return await runToCompletion(argv, opts, fd, close);
  } finally {
    // A spawn that threw before it returned leaves the fd to this close.
    close();
  }
}

async function runToCompletion(
  argv: string[],
  opts: SpawnPassthroughOptions,
  output: "inherit" | OwnedFd,
  afterSpawn?: () => void,
): Promise<SpawnPassthroughResult | SpawnGroupResult> {
  const ownGroup = opts.processGroup === "own";
  // The same two guarantees `spawnCaptured` gives: the child is SIGTERMed if
  // we exit first (live-children), and dies on its own if we are SIGKILLed and
  // it called `exitWithParent()` (the lifeline: a slot of the process's spawn
  // scratch, whose out file nothing writes here — only its lock is used).
  const files = await claimSpawnFiles();
  files.out.close();
  try {
    const lifeline = files.lifeline;
    const peak = peakFootprintRequest(
      files.peakPath,
      opts.peakFootprint,
      opts.env,
    );
    const proc = spawnAtTier(opts.tier ?? "inherit", argv, (tiered) =>
      Bun.spawn(tiered, {
        cwd: opts.cwd,
        env: childEnv(opts.env, lifeline, undefined, peak.env),
        stdin: opts.stdin ?? "ignore",
        stdout: output === "inherit" ? output : output.fd,
        stderr: output === "inherit" ? output : output.fd,
        // A new process group led by the child (pgid = its pid).
        detached: ownGroup,
      }),
    );
    afterSpawn?.();
    // An own-group child takes its group with it when we exit first:
    // SIGKILL, because what it left in there is nobody's to wind down.
    const untrack = trackLiveChild(
      ownGroup ? { kill: () => killProcessGroup(proc.pid, "SIGKILL") } : proc,
    );
    let exitCode: number | null = null;
    try {
      opts.onSpawn?.({ pid: proc.pid, kill: (signal) => proc.kill(signal) });
      exitCode = await proc.exited;
    } finally {
      if (!ownGroup) untrack();
      // Never reaped (`onSpawn` threw): the group dies now, not at our exit.
      else if (exitCode === null) {
        killProcessGroup(proc.pid, "SIGKILL");
        untrack();
      }
      // Otherwise the exit reaper still covers the group until it is ended below.
    }
    const signalCode = signalName(proc.signalCode);
    // No bound of ours ends a passthrough child: any signal is a kill.
    noteChildEnded(argv, { signalCode, timedOut: false });
    const result: SpawnPassthroughResult = {
      exitCode,
      signalCode,
      resourceUsage: await readResourceUsage(proc, peak),
    };
    if (!ownGroup) return result;
    try {
      return { ...result, leftBehind: await endProcessGroup(proc.pid) };
    } finally {
      untrack();
    }
  } finally {
    await files.release();
  }
}
