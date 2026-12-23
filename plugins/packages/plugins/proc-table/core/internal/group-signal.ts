import { readProcessGroup } from "./proc-table";

/**
 * What a signal sent to a whole process group met:
 *
 * - `signalled` — at least one member received it. Not "stopped": a member may
 *   handle or outlive the signal.
 * - `exited` — nobody was left to receive it: the group is empty, or every
 *   member has already exited (a zombie, or one inside its exit).
 *
 * The third case, a live member that may not be signalled, is no outcome a
 * caller can overlook: it throws {@link GroupSignalRefusedError}.
 */
export type GroupSignalOutcome = "signalled" | "exited";

/**
 * The group holds live processes and none of them may be signalled: another
 * account's, or outside this process's OS sandbox. They are still running —
 * or, where the group cannot be listed (`members` null), may be.
 */
export class GroupSignalRefusedError extends Error {
  override readonly name = "GroupSignalRefusedError";
  constructor(
    readonly pgid: number,
    signal: NodeJS.Signals | 0,
    /** The live members, or null where the group cannot be listed. */
    readonly members: readonly { pid: number; command: string }[] | null,
  ) {
    super(
      `process group ${pgid} ${members === null ? "may still be running and cannot" : "is still running and may not"} be signalled (${signal === 0 ? "probe" : signal}: EPERM)` +
        (members === null
          ? ""
          : `: ${members.map((m) => `${m.pid} ${m.command}`).join("; ")}`),
    );
  }
}

/**
 * Signal every process in group `pgid` (signal `0` probes without signalling).
 * The one place a group is signalled (lint `proc-table/no-raw-group-signal`).
 *
 * EPERM is why it is one place. macOS keeps a dead-but-unreaped process in its
 * group yet refuses to signal it, so `kill(-pgid, …)` on a group of only
 * zombies answers EPERM, the same errno as a group that is someone else's
 * (Linux signals our own zombies without complaint, so there EPERM means a
 * member of another account, dead or alive: refused, with no members named,
 * since proc-table cannot list a group there). A run that exits just before its cancel hits exactly that window:
 * `./equin test` on 2026-11-15, the test runner's cancel on 2026-12-23. So
 * EPERM is never passed on: the group is listed, and only members that have
 * all exited read as `exited`.
 *
 * What it cannot tell: whether `pgid` is still the group the caller meant.
 * While a group has a member its id is not handed out again, but an id kept
 * after the group emptied may name a stranger's group of this same account.
 */
export function signalProcessGroup(
  pgid: number,
  signal: NodeJS.Signals | 0,
): GroupSignalOutcome {
  // kill(-1) signals every process of this account, and kill(-0) our own group.
  if (!Number.isSafeInteger(pgid) || pgid <= 1)
    throw new Error(`[proc-table] not a process group to signal: ${pgid}`);
  try {
    process.kill(-pgid, signal);
    return "signalled";
  } catch (err) {
    const code = (err as NodeJS.ErrnoException).code;
    if (code === "ESRCH") return "exited";
    if (code !== "EPERM") throw err;
  }
  // Listed after the refusal: a member seen alive now was alive then.
  const group = readProcessGroup(pgid);
  if (group.kind === "unsupported")
    throw new GroupSignalRefusedError(pgid, signal, null);
  const alive = group.members.filter((m) => !m.zombie);
  if (alive.length === 0) return "exited";
  throw new GroupSignalRefusedError(pgid, signal, alive);
}
