import { readProcessGroup } from "@plugins/packages/plugins/proc-table/core";
import { signalProcessGroup } from "./group-signal";
import { spawnCaptured } from "./spawn-captured";
import type { LeftBehindProcess } from "./types";

/**
 * A `processGroup: "own"` child's group, ended: the processes the child left in
 * it (named, so the caller can say who leaked) are SIGKILLed.
 *
 * Called once the leader has been reaped. Its pid cannot have been reused while
 * the group still has members (POSIX never hands out a pid that is a live
 * group's id), so `-pgid` reaches exactly what the child left behind; once the
 * group is empty the kill meets ESRCH and nothing is signalled.
 *
 * A member still inside its exit counts as a zombie here (it is one a moment
 * later, and cannot be signalled either): on 2026-12-20 a test file's
 * `esbuild`, caught between its kill and becoming a zombie, was read as a
 * live process that cannot be signalled, and the whole `./equin test` run
 * ended without a verdict at file 2,000 of 3,298.
 *
 * Zombies are members too (macOS): a descendant that exited while its parent
 * — one that left the group with `setsid`, or one that just died, leaving it to
 * launchd — has not reaped it yet. They are already dead, so they are neither
 * killed nor returned; a group of ONLY zombies answers the probe with EPERM
 * (`none-signallable`), which is how `./equin test` once exited 1 after every
 * test passed. A member that is alive yet cannot be signalled is a leak this
 * call cannot end, and it throws naming it.
 *
 * The listing is one read of the kernel's table (no change signal exists for
 * "a group emptied"; this runs once, after the leader's exit, never in a
 * loop). The kill comes after it and runs whatever the listing did — a listing
 * that failed is thrown only once the group is dead.
 */
export async function endProcessGroup(
  pgid: number,
): Promise<LeftBehindProcess[]> {
  if (signalProcessGroup(pgid, 0) === "empty") return [];
  let listed: GroupMember[] | Error;
  try {
    listed = await listGroup(pgid);
  } catch (err) {
    if (!(err instanceof Error)) throw err;
    listed = err;
  }
  const killed = signalProcessGroup(pgid, "SIGKILL");
  if (listed instanceof Error) throw listed;
  const alive = listed.filter((p) => !p.zombie);
  // Nothing received the kill although the listing saw a live member: either it died
  // between the listing and the kill (a zombie now), or it really cannot be
  // signalled. Look again to tell which.
  if (killed === "none-signallable" && alive.length > 0) {
    const unkillable = (await listGroup(pgid)).filter((p) => !p.zombie);
    if (unkillable.length > 0) {
      throw new Error(
        `process group ${pgid} still holds processes that cannot be signalled (EPERM), so they outlive their spawner: ${unkillable
          .map((p) => `${p.pid} ${p.command}`)
          .join("; ")}`,
      );
    }
  }
  return alive.map(({ pid, command }) => ({ pid, command }));
}

interface GroupMember extends LeftBehindProcess {
  /** Exited (not yet reaped by its parent), or inside its exit. */
  zombie: boolean;
}

/**
 * The group's members. macOS: `packages/proc-table`'s sysctl read — no
 * process to start. `ps -g` was one, and inside Claude Code's Bash sandbox it
 * cannot be started (EPERM: `ps` is setuid), which ended `./equin test` with
 * no verdict whenever a test file left a process behind (3 of 7 sandboxed
 * runs, 2026-12-20). Elsewhere (Linux, where proc-table has no reader yet):
 * `ps`.
 */
async function listGroup(pgid: number): Promise<GroupMember[]> {
  const group = readProcessGroup(pgid);
  if (group.kind === "read")
    return group.members.map(({ pid, zombie, command }) => ({
      pid,
      zombie,
      command,
    }));
  return await listGroupByPs(pgid);
}

async function listGroupByPs(pgid: number): Promise<GroupMember[]> {
  const ps = await spawnCaptured(
    ["ps", "-o", "pid=,stat=,command=", "-g", String(pgid)],
    // A wedge-breaker for one `ps`, far above its milliseconds.
    { timeoutMs: 30_000 },
  );
  // `ps` exits 1 when nothing matched: the group emptied since the probe.
  if (ps.exitCode === 1 && ps.stdout.trim() === "") return [];
  if (ps.exitCode !== 0 || ps.timedOut) {
    throw new Error(
      `ps -g ${pgid} exited ${ps.exitCode}${ps.timedOut ? " (timed out)" : ""}: ${ps.stderr.trim()}`,
    );
  }
  return ps.stdout
    .split("\n")
    .map((line) => line.trim())
    .filter((line) => line !== "")
    .map((line) => {
      const m = /^(\d+)\s+(\S+)\s*(.*)$/.exec(line);
      if (m === null) {
        throw new Error(
          `ps -g ${pgid}: unparseable line ${JSON.stringify(line)}`,
        );
      }
      return {
        pid: Number(m[1]),
        zombie: m[2]!.startsWith("Z"),
        command: m[3]!,
      };
    });
}
