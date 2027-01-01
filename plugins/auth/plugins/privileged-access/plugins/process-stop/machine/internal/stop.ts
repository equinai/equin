import type { ListedProcess } from "@plugins/packages/plugins/proc-table/core";
import type { StopTarget } from "./processes";

/** What became of one process. */
export type StopOutcome =
  /** It ended on SIGTERM, or on SIGKILL after ignoring that. */
  | "stopped"
  | "killed"
  /** It had ended before this looked. */
  | "already-ended"
  /** Its number now belongs to a process started at another time: left alone. */
  | "another-process"
  /** Still there after SIGKILL, or the system refused the signal. */
  | "still-running";

export interface StopPorts {
  list(): ListedProcess[];
  signal(pid: number, signal: NodeJS.Signals): void;
  sleep(ms: number): Promise<void>;
}

const TERM_GRACE_MS = 5_000;
const KILL_GRACE_MS = 2_000;
const LOOK_EVERY_MS = 250;

type Standing = "alive" | "ended" | "another";

function standingOf(t: StopTarget, all: readonly ListedProcess[]): Standing {
  const now = all.find((p) => p.pid === t.pid);
  if (now === undefined) return "ended";
  if (now.startUs !== t.startUs) return "another";
  return now.zombie ? "ended" : "alive";
}

/** Send `signal` to every target still the process that was approved. One that ended meanwhile, or that refuses, is read on the next look. */
function signalAll(
  targets: readonly StopTarget[],
  signal: NodeJS.Signals,
  ports: StopPorts,
): void {
  const all = ports.list();
  for (const t of targets) {
    if (standingOf(t, all) !== "alive") continue;
    try {
      ports.signal(t.pid, signal);
    } catch (err) {
      const { code } = err as NodeJS.ErrnoException;
      if (code !== "ESRCH" && code !== "EPERM") throw err;
    }
  }
}

/**
 * Those of `targets` still alive once `graceMs` passed, or as soon as none is.
 * Looked at on a short timer: these are not this process's children, and the
 * wait is bounded to seconds.
 */
async function aliveAfter(
  targets: readonly StopTarget[],
  graceMs: number,
  ports: StopPorts,
): Promise<StopTarget[]> {
  for (let waited = 0; ; waited += LOOK_EVERY_MS) {
    const all = ports.list();
    const alive = targets.filter((t) => standingOf(t, all) === "alive");
    if (alive.length === 0 || waited >= graceMs) return alive;
    await ports.sleep(LOOK_EVERY_MS);
  }
}

/** Stop each of `targets` that is still the process the user approved: SIGTERM, then SIGKILL for what is left. */
export async function stopProcesses(
  targets: readonly StopTarget[],
  ports: StopPorts,
): Promise<Map<number, StopOutcome>> {
  const before = ports.list();
  const outcomes = new Map<number, StopOutcome>();
  const approved: StopTarget[] = [];
  for (const t of targets) {
    const standing = standingOf(t, before);
    if (standing === "alive") approved.push(t);
    else
      outcomes.set(
        t.pid,
        standing === "ended" ? "already-ended" : "another-process",
      );
  }
  signalAll(approved, "SIGTERM", ports);
  const stubborn = await aliveAfter(approved, TERM_GRACE_MS, ports);
  signalAll(stubborn, "SIGKILL", ports);
  const left = await aliveAfter(stubborn, KILL_GRACE_MS, ports);
  for (const t of approved)
    outcomes.set(
      t.pid,
      left.includes(t)
        ? "still-running"
        : stubborn.includes(t)
          ? "killed"
          : "stopped",
    );
  return outcomes;
}

const SAID: Record<StopOutcome, string> = {
  stopped: "stopped",
  killed: "stopped by force (it ignored the request to end)",
  "already-ended": "had already ended",
  "another-process":
    "left alone: that number now belongs to another process, the one approved has ended",
  "still-running": "STILL RUNNING: the system did not let equin stop it",
};

/** What the agent is told, a line per process. */
export function stopResult(outcomes: ReadonlyMap<number, StopOutcome>): string {
  return [...outcomes].map(([pid, o]) => `${pid}: ${SAID[o]}`).join("\n");
}
