import {
  GroupSignalRefusedError,
  listProcesses,
  readProcessGroup,
  signalProcessGroup,
} from "@plugins/packages/plugins/proc-table/core";
import { readProcRusageSync } from "@plugins/packages/plugins/proc-rusage/core";
import { isProcessAlive } from "@plugins/packages/plugins/process-alive/core";

/**
 * The runner and the worker processes of one `bun test --parallel`.
 *
 * bun starts each worker as the leader of a process group of its OWN, so the
 * runner's group holds the runner alone: killing it leaves the workers, and
 * one in an endless loop never notices that its parent is gone (measured on
 * bun 1.5.0, 2026-12-23: it spun on, reparented to pid 1). So whoever ends the
 * run ends each worker's group.
 */
export interface DomWorkers {
  /** Remember the workers these pids name (their own lines do). */
  note(said: readonly number[]): void;
  /** Those of the run still alive, the runner included. */
  live(): Set<number>;
  /** SIGKILL every process of the run; answers those the system refused. */
  killAll(): number[];
  /**
   * What is still in the workers' groups once the runner has exited, killed
   * and (macOS) named. bun ends what a test started itself; this is the
   * rest (what a shell of the test's started, for one).
   */
  endLeftovers(): { pid: number; command: string }[];
}

/**
 * When the live process `pid` started, to tell it from a later one of the same
 * pid; null when there is none. Asked of the pid, never of a listing.
 */
function startOf(pid: number): number | null {
  if (!isProcessAlive(pid)) return null;
  const usage = readProcRusageSync(pid);
  return usage.kind === "read" ? usage.startedNs : null;
}

export function trackDomWorkers(runnerPid: number): DomWorkers {
  // By pid AND start time: a pid is reused, and a worker whose runner died is
  // no longer its child. null: gone when first asked about.
  const known = new Map<number, number | null>();
  const note = (pids: readonly number[]): void => {
    for (const pid of pids) if (!known.has(pid)) known.set(pid, startOf(pid));
  };

  /** Add the workers that have not written a line, where processes can be listed. */
  const discover = (): void => {
    const table = listProcesses();
    if (table.kind === "unsupported") return;
    note(
      table.processes
        .filter((p) => !p.zombie && p.ppid === runnerPid)
        .map((p) => p.pid),
    );
  };

  const knownLive = (): Set<number> =>
    new Set(
      [...known]
        .filter(([pid, start]) => start !== null && startOf(pid) === start)
        .map(([pid]) => pid),
    );
  note([runnerPid]);

  return {
    note,
    live() {
      discover();
      return knownLive();
    },
    killAll() {
      const refused: number[] = [];
      const steps = [discover];
      // Known without the listing: the lines the workers wrote name them.
      steps.push(() =>
        runAll(
          [...knownLive()].map((pid) => () => {
            try {
              killDomWorker(pid);
            } catch (error) {
              if (!(error instanceof GroupSignalRefusedError)) throw error;
              refused.push(pid);
            }
          }),
        ),
      );
      runAll(steps);
      return refused;
    },
    endLeftovers() {
      const left: { pid: number; command: string }[] = [];
      runAll(
        // The runner's own group is spawn's to end.
        [...known]
          .filter(([pgid]) => pgid !== runnerPid)
          .map(([pgid, start]) => () => {
            const leader = startOf(pgid);
            // Another process has the pid now, so the group is its own.
            if (leader !== null && leader !== start) return;
            // Named first, while they are there to be; killed even if that
            // fails.
            runAll([
              () => left.push(...liveMembers(pgid)),
              () => void signalProcessGroup(pgid, "SIGKILL"),
            ]);
          }),
      );
      return left;
    },
  };
}

function liveMembers(pgid: number): { pid: number; command: string }[] {
  const group = readProcessGroup(pgid);
  if (group.kind !== "read") return [];
  return group.members
    .filter((m) => !m.zombie)
    .map(({ pid, command }) => ({ pid, command }));
}

/**
 * Every step, whatever the ones before it met; then throws what failed. Ending
 * one worker must never be skipped because of another: a looping one spins for
 * good.
 */
function runAll(steps: readonly (() => unknown)[]): void {
  const errors: unknown[] = [];
  for (const step of steps)
    try {
      step();
    } catch (error) {
      errors.push(error);
    }
  if (errors.length === 1) throw errors[0];
  if (errors.length > 1)
    throw new AggregateError(
      errors,
      `ending the DOM workers: ${errors.map(String).join("; ")}`,
    );
}

/** SIGKILL one worker and whatever its files started. */
export function killDomWorker(pid: number): void {
  signalProcessGroup(pid, "SIGKILL");
  // Where a worker does not lead a group, the line above met nobody.
  if (!isProcessAlive(pid)) return;
  try {
    process.kill(pid, "SIGKILL");
  } catch (err) {
    // Exited meanwhile, or exiting (macOS refuses to signal a zombie).
    const { code } = err as NodeJS.ErrnoException;
    if (code !== "ESRCH" && code !== "EPERM") throw err;
  }
}
