import {
  GroupSignalRefusedError,
  listProcesses,
  type ListedProcess,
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
 * pid; null when there is none. From the listing where there is one (macOS),
 * else asked of the pid (Linux): one source per platform, so the two are never
 * compared.
 */
function startOf(
  pid: number,
  table: ReadonlyMap<number, ListedProcess> | null,
): number | null {
  if (table !== null) return table.get(pid)?.startUs ?? null;
  if (!isProcessAlive(pid)) return null;
  const usage = readProcRusageSync(pid);
  return usage.kind === "read" ? usage.startedNs : null;
}

export function trackDomWorkers(runnerPid: number): DomWorkers {
  // By pid AND start time: a pid is reused, and a worker whose runner died is
  // no longer its child. null: gone when first asked about.
  const known = new Map<number, number | null>();

  const list = (): Map<number, ListedProcess> | null => {
    const table = listProcesses();
    if (table.kind === "unsupported") return null;
    const live = new Map(
      table.processes.filter((p) => !p.zombie).map((p) => [p.pid, p]),
    );
    for (const p of live.values())
      if (!known.has(p.pid) && (p.ppid === runnerPid || p.pid === runnerPid))
        known.set(p.pid, p.startUs);
    return live;
  };

  const live = (): Set<number> => {
    const table = list();
    return new Set(
      [...known]
        .filter(
          ([pid, start]) => start !== null && startOf(pid, table) === start,
        )
        .map(([pid]) => pid),
    );
  };

  const note = (said: readonly number[]): void => {
    if (said.every((pid) => known.has(pid))) return;
    const table = list();
    for (const pid of said)
      if (!known.has(pid)) known.set(pid, startOf(pid, table));
  };
  known.set(runnerPid, startOf(runnerPid, list()));

  return {
    note,
    live,
    killAll() {
      const refused: number[] = [];
      // One that cannot be signalled must not spare the others.
      for (const pid of live())
        try {
          killDomWorker(pid);
        } catch (error) {
          if (!(error instanceof GroupSignalRefusedError)) throw error;
          refused.push(pid);
        }
      return refused;
    },
    endLeftovers() {
      const table = list();
      const left: { pid: number; command: string }[] = [];
      for (const [pgid, start] of known) {
        // The runner's own group is spawn's to end.
        if (pgid === runnerPid) continue;
        const leader = startOf(pgid, table);
        // Another process has the pid now, so the group is its own.
        if (leader !== null && leader !== start) continue;
        const group = readProcessGroup(pgid);
        if (group.kind === "read") {
          const members = group.members.filter((m) => !m.zombie);
          if (members.length === 0) continue;
          left.push(...members.map(({ pid, command }) => ({ pid, command })));
        }
        signalProcessGroup(pgid, "SIGKILL");
      }
      return left;
    },
  };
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
