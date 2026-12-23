import { dirname } from "node:path";
import { LSOF, PS } from "@plugins/infra/plugins/paths/server";
import { spawnCaptured } from "@plugins/infra/plugins/spawn/core";
import { insideOsSandbox } from "@plugins/packages/plugins/os-sandbox/core";
import { readProcRusage } from "@plugins/packages/plugins/proc-rusage/core";
import {
  listProcesses,
  processArgv,
  schedulingPriority,
} from "@plugins/packages/plugins/proc-table/core";

/**
 * The socket a builtin fsmonitor daemon listens on, in its checkout's git dir
 * (`<common>/worktrees/<id>/` for a linked worktree). Its name is git's
 * (`fsmonitor_ipc__get_path`); the daemon's cookies sit beside it in
 * `fsmonitor--daemon/`.
 */
export const DAEMON_SOCKET = "fsmonitor--daemon.ipc";

const LIST_TIMEOUT_MS = 30_000;

/** One running `git fsmonitor--daemon`, and the git dir it serves. */
export interface FsmonitorDaemon {
  pid: number;
  /**
   * The git dir whose socket it listens on — null when its socket does not
   * name it (starting up, shutting down, or a path too long to bind whole):
   * such a daemon is left alone.
   */
  gitDir: string | null;
}

// `<exec path>/git fsmonitor--daemon run --detach …` — the daemon itself,
// group 1 its executable. `start`, `stop` and `status` are the short-lived
// clients and do not match.
const DAEMON_COMMAND = /^(\S*?(?:^|\/)git) fsmonitor--daemon run(?:\s|$)/;

/**
 * macOS's scheduling priority of a darwinbg (`taskpolicy -b`) process, as `ps
 * -o pri` shows it (a normal one shows 20 and up — measured on this host,
 * 2026-11-18).
 */
const THROTTLED_PRI = 4;

/** A running daemon, as the process table (or `ps`) shows it. */
export interface PsDaemon {
  /**
   * Started at background priority (darwinbg): a daemon inherits its
   * starter's tier, and a throttled one answers a busy machine's reads
   * slower than a full scan would (one read waited 28 s at load ~100,
   * against 1–9 s without fsmonitor). A git that auto-starts the daemon from
   * a background-tier process (an agent's own git, after a reboot) makes one.
   */
  throttled: boolean;
  /**
   * The git binary it runs (`<exec path>/git`, as `ps` shows it): a daemon
   * not run by the pinned `fsmonitor-git` (one a system git auto-started)
   * has an unbounded cookie wait — see `deps/internal/fsmonitor-git.ts`.
   */
  executable: string;
}

/** A running daemon: what `ps` shows, and the memory it holds. */
export interface RunningDaemon extends PsDaemon {
  /**
   * Its physical footprint (`packages/proc-rusage`), or null when the kernel
   * would not say (it exited after `ps` listed it; a host with no footprint).
   * git's daemon interns every path it is told changed in a string pool it
   * never frees (`strintern`), so a daemon grows with every distinct path its
   * tree ever touched, for its whole life — see `DAEMON_FOOTPRINT_BOUND_BYTES`.
   */
  footprintBytes: number | null;
}

/** The daemons among `ps -axo pid=,pri=,command=` lines, by pid. */
export function parseRunningDaemons(psOutput: string): Map<number, PsDaemon> {
  const out = new Map<number, PsDaemon>();
  for (const line of psOutput.split("\n")) {
    const m = /^\s*(\d+)\s+(\d+)\s+(.*)$/.exec(line);
    const daemon = m ? DAEMON_COMMAND.exec(m[3]!) : null;
    if (m && daemon) {
      out.set(Number(m[1]), {
        throttled: Number(m[2]) <= THROTTLED_PRI,
        executable: daemon[1]!,
      });
    }
  }
  return out;
}

/**
 * Each pid's daemon socket from `lsof -a -U -p <pids> -Fpn` output (`p<pid>`
 * then its `n<name>` lines): the git dir is the socket's directory.
 */
export function parseDaemonSockets(lsofOutput: string): Map<number, string> {
  const out = new Map<number, string>();
  let pid: number | null = null;
  for (const line of lsofOutput.split("\n")) {
    if (line.startsWith("p")) pid = Number(line.slice(1));
    else if (
      line.startsWith("n") &&
      pid !== null &&
      line.endsWith(`/${DAEMON_SOCKET}`)
    ) {
      out.set(pid, dirname(line.slice(1)));
    }
  }
  return out;
}

/**
 * The pid of the daemon that issued an index's fsmonitor token
 * (`builtin:<n>.<pid>.<started>:<seq>`), or null for a token no builtin daemon
 * wrote (a hook's, or none).
 */
export function tokenDaemonPid(token: string | null): number | null {
  if (token === null) return null;
  const m = /^builtin:\d+\.(\d+)\./.exec(token);
  return m ? Number(m[1]) : null;
}

/** What one look at the machine's processes found. */
export interface RunningDaemons {
  /** The daemons, by pid. */
  daemons: ReadonlyMap<number, RunningDaemon>;
  /**
   * This account's git processes the kernel would not describe, so any of
   * them may be a daemon: inside an OS sandbox (Claude Code's Bash sandbox),
   * those started outside it. Always empty outside one.
   */
  hidden: ReadonlySet<number>;
}

/**
 * The daemons among this account's processes, from the kernel's list
 * (`packages/proc-table`): no `ps` to start — it blocks for seconds on
 * a saturated machine, and cannot be started at all inside Claude Code's Bash
 * sandbox. Null where the list has no reader (off macOS).
 */
function runningDaemonsFromKernel(): {
  daemons: Map<number, PsDaemon>;
  hidden: Set<number>;
} | null {
  const list = listProcesses();
  if (list.kind !== "read") return null;
  const uid = process.getuid!();
  const sandboxed = insideOsSandbox();
  const daemons = new Map<number, PsDaemon>();
  const hidden = new Set<number>();
  for (const p of list.processes) {
    // Only a git can be the daemon (`DAEMON_COMMAND` wants an executable
    // named `git`, and the kernel's name is the executable file's): the argv
    // of the ~90 % of processes that are not one is never read. This runs on
    // the backend's event loop.
    if (!p.name.startsWith("git") || p.uid !== uid || p.zombie) continue;
    const argv = processArgv(p.pid);
    if (argv === null) {
      // Refused, or — the only reason outside a sandbox — gone since.
      if (sandboxed) hidden.add(p.pid);
      continue;
    }
    const daemon = DAEMON_COMMAND.exec(argv.join(" "));
    if (!daemon) continue;
    // Gone between the two reads: not a running daemon.
    const priority = schedulingPriority(p.pid);
    if (priority === null) continue;
    daemons.set(p.pid, {
      throttled: priority <= THROTTLED_PRI,
      executable: daemon[1]!,
    });
  }
  return { daemons, hidden };
}

async function runningDaemonsFromPs(
  signal?: AbortSignal,
): Promise<Map<number, PsDaemon>> {
  const ps = await spawnCaptured([PS, "-axo", "pid=,pri=,command="], {
    timeoutMs: LIST_TIMEOUT_MS,
    ...(signal ? { signal } : {}),
  });
  if (ps.timedOut || ps.exitCode !== 0) {
    throw new Error(`[fsmonitor] ps failed (${ps.ended}): ${ps.stderr.trim()}`);
  }
  return parseRunningDaemons(ps.stdout);
}

/**
 * Every builtin fsmonitor daemon of this account running on the machine, by
 * pid: one pass over the kernel's process list (macOS; one `ps` elsewhere),
 * then one usage-record read per daemon (a syscall each on macOS).
 */
export async function listRunningDaemons(
  signal?: AbortSignal,
): Promise<RunningDaemons> {
  signal?.throwIfAborted();
  const { daemons, hidden } = runningDaemonsFromKernel() ?? {
    daemons: await runningDaemonsFromPs(signal),
    hidden: new Set<number>(),
  };
  const out = new Map<number, RunningDaemon>();
  for (const [pid, daemon] of daemons) {
    const usage = await readProcRusage(pid);
    out.set(pid, {
      ...daemon,
      footprintBytes:
        usage.kind === "read" ? usage.memory.physFootprintBytes : null,
    });
  }
  return { daemons: out, hidden };
}

/**
 * Every builtin fsmonitor daemon running on the machine, each with the git dir
 * it serves when its socket names it: the list above, then one `lsof` over its pids
 * (~0.1 s; an `lsof` of one socket PATH scans every process, ~1 s). The
 * daemon's cwd is `$HOME`, so its socket is the only thing that says which
 * checkout it watches — and a socket path past the platform's limit (104
 * bytes on macOS) is bound by a relative name, so its git dir is `null`:
 * best-effort, for the orphan sweep only, which acts on the daemons it sees
 * (inside an OS sandbox, those started in it). Whether a checkout's index token is
 * current is decided from the pid alone (`tokenDaemonPid`).
 */
export async function listFsmonitorDaemons(
  signal?: AbortSignal,
): Promise<FsmonitorDaemon[]> {
  const pids = [...(await listRunningDaemons(signal)).daemons.keys()];
  if (pids.length === 0) return [];
  const lsof = await spawnCaptured(
    [LSOF, "-a", "-U", "-p", pids.join(","), "-Fpn"],
    { timeoutMs: LIST_TIMEOUT_MS, ...(signal ? { signal } : {}) },
  );
  // lsof exits 1 when one of the pids is gone by now (a daemon that stopped
  // between the two reads): that pid simply has no socket below.
  if (lsof.timedOut || (lsof.exitCode !== 0 && lsof.exitCode !== 1)) {
    throw new Error(
      `[fsmonitor] lsof failed (${lsof.ended}): ${lsof.stderr.trim()}`,
    );
  }
  const sockets = parseDaemonSockets(lsof.stdout);
  return pids.map((pid) => ({ pid, gitDir: sockets.get(pid) ?? null }));
}
