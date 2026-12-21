import { dlopen, ptr, read } from "bun:ffi";

// Every process on the machine, read through libproc — one proc_listallpids,
// then one proc_pidinfo(PROC_PIDTASKALLINFO) per process. No spawn: `ps` is a
// process to start, and on a machine whose cores are all taken by
// normal-priority work, starting one blocked 12–20 s at 0 CPU (2026-12-01
// 01:05 UTC, minutes before a watchdog panic). Measured 2026-12-01: ~930 pids,
// ~660 readable (the rest are root's), 3.3 ms for the whole table.
//
// PROC_PIDTASKALLINFO fills `struct proc_taskallinfo { proc_bsdinfo pbsd;
// proc_taskinfo ptinfo; }` (sys/proc_info.h), 136 + 96 bytes:
//
//   proc_bsdinfo                     proc_taskinfo (at 136)
//     16 pbi_ppid    u32               16 pti_total_user    u64 (mach ticks)
//     20 pbi_uid     u32               24 pti_total_system  u64 (mach ticks)
//     64 pbi_name    char[32]          88 pti_numrunning    i32
//    120 pbi_start_tvsec  u64
//    128 pbi_start_tvusec u64
//
// pbi_name is the EXECUTABLE's name: an agent's Claude Code process reads
// `claude` (its named launcher execs the bundled binary), its
// `equin · conv-<id> · <title>` is argv[0] only — `processArgv0`.
//
// The task's own base priority (pti_priority) is NOT whether it runs
// darwinbg: a Bun child of a darwinbg process read 31 there while every one of
// its threads ran at base priority 4 (`ps -o pri` 4) — measured 2026-12-01.
// darwinbg lives on the threads, so `schedulingPriority(pid)` reads them
// (PROC_PIDLISTTHREADS + PROC_PIDTHREADINFO's pth_priority): 31 default, 20 for
// a launchd job or an `equin · agent` tree, 4 once darwinbg. Per process, on
// demand — a table of every process's threads would be ~10× the calls.
// `getpriority(PRIO_DARWIN_PROCESS, <other pid>)` does not say it either (0
// for a darwinbg process — packages/spawn-priority measured the same).

const PROC_PIDTASKALLINFO = 2;
const TASKALLINFO_BYTES = 232;
const TASKINFO = 136;
const PPID = 16;
const UID = 20;
const NAME = 64;
const NAME_BYTES = 32;
const START_SEC = 120;
const START_USEC = 128;
const TOTAL_USER = TASKINFO + 16;
const TOTAL_SYSTEM = TASKINFO + 24;
const NUM_RUNNING = TASKINFO + 88;
const PROC_PIDPATHINFO_MAXSIZE = 4096;
const PROC_PIDLISTTHREADS = 6;
const PROC_PIDTHREADINFO = 5;
// struct proc_threadinfo: pth_priority (the thread's base priority) at 40.
const THREADINFO_BYTES = 112;
const PTH_PRIORITY = 40;
/** The most threads read for a priority: a busy process's are all alike in practice. */
const THREADS_READ_MAX = 32;
const CTL_KERN = 1;
const KERN_PROCARGS2 = 49;
const ARGS_BYTES = 16 * 1024;

// sys/resource.h — what `taskpolicy -b -p` sets (packages/spawn-priority).
const PRIO_DARWIN_PROCESS = 4;
const PRIO_DARWIN_BG = 0x1000;

/**
 * The base priority of a darwinbg task. Work at or below it cannot starve
 * darwinbg threads any more than they starve each other.
 */
export const BACKGROUND_PRIORITY = 4;

/** One process, as the kernel describes it. */
export interface ProcessEntry {
  pid: number;
  ppid: number;
  uid: number;
  /** The executable's name, cut by the kernel at 31 bytes. */
  name: string;
  /** Start time, µs since the epoch: with `pid`, the process's identity. */
  startUs: number;
  /** Threads running or runnable now. */
  runningThreads: number;
  /** CPU time so far, user + system, ns (its live threads and those that ended). */
  cpuNs: number;
}

export type ProcessTable =
  | {
      kind: "read";
      processes: ProcessEntry[];
      /** Pids listed but not readable: another account's (root's), or gone since. */
      unreadable: number;
    }
  | { kind: "unsupported"; reason: string };

interface Binding {
  listAllPids: (buf: unknown, bytes: number) => number;
  pidInfo: (
    pid: number,
    flavor: number,
    arg: bigint,
    buf: unknown,
    bytes: number,
  ) => number;
  pidPath: (pid: number, buf: unknown, bytes: number) => number;
  setPriority: (which: number, who: number, prio: number) => number;
  sysctl: (
    mib: unknown,
    count: number,
    out: unknown | null,
    size: unknown,
    newp: null,
    newlen: bigint,
  ) => number;
  errnoPtr: () => unknown;
  nsPerTick: number;
}

// Lazily dlopen'd, so the module stays importable where it is never read.
let binding: Binding | null = null;
function bind(): Binding {
  if (!binding) {
    const { symbols } = dlopen("libc.dylib", {
      proc_listallpids: { args: ["ptr", "i32"], returns: "i32" },
      proc_pidinfo: {
        args: ["i32", "i32", "u64", "ptr", "i32"],
        returns: "i32",
      },
      proc_pidpath: { args: ["i32", "ptr", "u32"], returns: "i32" },
      setpriority: { args: ["i32", "u32", "i32"], returns: "i32" },
      sysctl: {
        args: ["ptr", "u32", "ptr", "ptr", "ptr", "u64"],
        returns: "i32",
      },
      __error: { args: [], returns: "ptr" },
      mach_timebase_info: { args: ["ptr"], returns: "i32" },
    });
    const timebase = new Uint32Array(2); // { numer, denom }
    if (symbols.mach_timebase_info(ptr(timebase)) !== 0 || timebase[1] === 0)
      throw new Error("[proc-table] mach_timebase_info failed");
    binding = {
      listAllPids: symbols.proc_listallpids as Binding["listAllPids"],
      pidInfo: symbols.proc_pidinfo as Binding["pidInfo"],
      pidPath: symbols.proc_pidpath as Binding["pidPath"],
      setPriority: symbols.setpriority as Binding["setPriority"],
      sysctl: symbols.sysctl as Binding["sysctl"],
      errnoPtr: symbols.__error as Binding["errnoPtr"],
      nsPerTick: timebase[0]! / timebase[1]!,
    };
  }
  return binding;
}

function unsupported(): { kind: "unsupported"; reason: string } {
  return {
    kind: "unsupported",
    reason: `the process table is read through macOS's libproc; not on ${process.platform}`,
  };
}

const decoder = new TextDecoder();

function cString(bytes: Uint8Array): string {
  const end = bytes.indexOf(0);
  return decoder.decode(end === -1 ? bytes : bytes.subarray(0, end));
}

/** Room for the pid list: the kernel's count now, plus headroom for new ones. */
let pidCapacity = 4096;

/** Every process this account may read, now, on this thread (synchronous syscalls). */
export function readProcessTable(): ProcessTable {
  if (process.platform !== "darwin") return unsupported();
  const b = bind();
  let pids = new Int32Array(pidCapacity);
  let count = b.listAllPids(ptr(pids), pids.byteLength);
  // A full buffer may have cut the list: grow and read again.
  while (count >= pids.length) {
    pidCapacity *= 2;
    pids = new Int32Array(pidCapacity);
    count = b.listAllPids(ptr(pids), pids.byteLength);
  }
  if (count < 0) throw new Error("[proc-table] proc_listallpids failed");
  const buf = new Uint8Array(TASKALLINFO_BYTES);
  const view = new DataView(buf.buffer);
  const u64 = (offset: number) => Number(view.getBigUint64(offset, true));
  const processes: ProcessEntry[] = [];
  let unreadable = 0;
  for (let i = 0; i < count; i++) {
    const pid = pids[i]!;
    if (pid <= 0) continue;
    if (
      b.pidInfo(pid, PROC_PIDTASKALLINFO, 0n, ptr(buf), TASKALLINFO_BYTES) !==
      TASKALLINFO_BYTES
    ) {
      unreadable++;
      continue;
    }
    processes.push({
      pid,
      ppid: view.getUint32(PPID, true),
      uid: view.getUint32(UID, true),
      name: cString(buf.subarray(NAME, NAME + NAME_BYTES)),
      startUs: u64(START_SEC) * 1e6 + u64(START_USEC),
      runningThreads: view.getInt32(NUM_RUNNING, true),
      cpuNs: (u64(TOTAL_USER) + u64(TOTAL_SYSTEM)) * b.nsPerTick,
    });
  }
  return { kind: "read", processes, unreadable };
}

/** `pid`'s executable path, or null when the kernel will not say (gone, another account's). */
export function processPath(pid: number): string | null {
  if (process.platform !== "darwin") return null;
  const b = bind();
  const buf = new Uint8Array(PROC_PIDPATHINFO_MAXSIZE);
  const n = b.pidPath(pid, ptr(buf), buf.byteLength);
  return n <= 0 ? null : decoder.decode(buf.subarray(0, n));
}

export type Demotion =
  /** It runs darwinbg now (read back). */
  | { kind: "demoted"; priorityBefore: number }
  /** It already did. */
  | { kind: "already-background" }
  /** Exited, or not this account's (the kernel refused the read). */
  | { kind: "gone" }
  /** The write did not take: the errno, and the priority read back. */
  | { kind: "failed"; errno: number; priority: number }
  | { kind: "unsupported"; reason: string };

function readPriority(b: Binding, pid: number): number | null {
  const ids = new BigUint64Array(THREADS_READ_MAX);
  const bytes = b.pidInfo(
    pid,
    PROC_PIDLISTTHREADS,
    0n,
    ptr(ids),
    ids.byteLength,
  );
  if (bytes <= 0) return null;
  const buf = new Uint8Array(THREADINFO_BYTES);
  const view = new DataView(buf.buffer);
  let max: number | null = null;
  for (let i = 0; i < Math.min(bytes / 8, THREADS_READ_MAX); i++) {
    // A thread that ended between the list and the read is skipped.
    if (
      b.pidInfo(pid, PROC_PIDTHREADINFO, ids[i]!, ptr(buf), THREADINFO_BYTES) <=
      0
    )
      continue;
    const p = view.getInt32(PTH_PRIORITY, true);
    if (max === null || p > max) max = p;
  }
  return max;
}

/**
 * The highest base scheduling priority among `pid`'s threads (up to 32 of
 * them): ≤ BACKGROUND_PRIORITY when it runs darwinbg, or null when the kernel
 * will not say (gone, another account's).
 */
export function schedulingPriority(pid: number): number | null {
  if (process.platform !== "darwin") return null;
  return readPriority(bind(), pid);
}

const KERN_ARGMAX = 8;
let argMax: number | null = null;
/** The kernel's bound on a process's argument area (`kern.argmax`, 1 MB). */
function readArgMax(b: Binding): number {
  if (argMax !== null) return argMax;
  const mib = new Int32Array([CTL_KERN, KERN_ARGMAX]);
  const out = new Int32Array(1);
  const size = new BigUint64Array([4n]);
  if (
    b.sysctl(ptr(mib), 2, ptr(out), ptr(size), null, 0n) !== 0 ||
    out[0]! <= 0
  )
    throw new Error("[proc-table] sysctl kern.argmax failed");
  return (argMax = out[0]!);
}

/** One KERN_PROCARGS2 read into `bytes` of room: the filled bytes, or null. */
function readProcArgs(
  b: Binding,
  pid: number,
  bytes: number,
): Uint8Array | null {
  const mib = new Int32Array([CTL_KERN, KERN_PROCARGS2, pid]);
  const buf = new Uint8Array(bytes);
  const size = new BigUint64Array([BigInt(buf.length)]);
  if (b.sysctl(ptr(mib), 3, ptr(buf), ptr(size), null, 0n) !== 0) return null;
  return buf.subarray(0, Number(size[0]));
}

/**
 * `pid`'s whole argv (sysctl KERN_PROCARGS2), or null when the kernel will
 * not say (gone, a zombie, another account's, or — inside an OS sandbox — a
 * process outside it).
 *
 * Read into 16 KB first, which holds nearly every process's arguments; a
 * read that filled it is read again with the kernel's own bound
 * (`kern.argmax`): into too little room the kernel copies other bytes of the
 * area, not a prefix (measured 2026-12-20: a 17 KB command line read as
 * `["t", "", "", ""]`). Never fewer arguments than `argc`: null instead.
 *
 * One ambiguity, which `ps` shares: the area is `argc`, the executable's
 * path, NUL padding, then the strings — so an EMPTY argv[0] cannot be told
 * from the padding, and every argument then reads one place early (the last
 * one being the first environment string).
 */
export function processArgv(pid: number): string[] | null {
  if (process.platform !== "darwin") return null;
  const b = bind();
  let area = readProcArgs(b, pid, ARGS_BYTES);
  if (area !== null && area.length >= ARGS_BYTES)
    area = readProcArgs(b, pid, readArgMax(b));
  if (area === null || area.length < 4) return null;
  const end = area.length;
  // { int argc; exec path\0; \0 padding; argv[0]\0; argv[1]\0; … env }
  const argc = new DataView(area.buffer, area.byteOffset).getInt32(0, true);
  let i = 4;
  while (i < end && area[i] !== 0) i++;
  while (i < end && area[i] === 0) i++;
  const argv: string[] = [];
  while (argv.length < argc && i < end) {
    let j = i;
    while (j < end && area[j] !== 0) j++;
    argv.push(decoder.decode(area.subarray(i, j)));
    i = j + 1;
  }
  return argc <= 0 || argv.length < argc ? null : argv;
}

/**
 * `pid`'s argv[0], or null when the kernel will not say. The name a process
 * gives itself — an agent's Claude Code process carries its conversation id
 * only here.
 */
export function processArgv0(pid: number): string | null {
  return processArgv(pid)?.[0] ?? null;
}

/** One member of a process group. */
export interface GroupProcess {
  pid: number;
  ppid: number;
  /**
   * Dead or dying: a zombie (exited, not yet reaped by its parent — it holds
   * a pid and nothing else), or still inside its exit (`P_WEXIT`: it runs no
   * more code, and the kernel is taking it apart — 43 ms for a 1.5 GB process,
   * measured 2026-12-20). Neither can be signalled: a group of only such
   * members answers `kill` with EPERM.
   */
  zombie: boolean;
  /** The executable's name, cut by the kernel at 16 bytes. */
  name: string;
  /**
   * Its command line (argv joined by spaces, as `ps -o command=` prints it);
   * `(<name>)` for a zombie or a process whose argv the kernel will not give.
   */
  command: string;
}

export type ProcessGroup =
  | { kind: "read"; members: GroupProcess[] }
  | { kind: "unsupported"; reason: string };

// sysctl kern.proc.pgrp.<pgid> fills an array of `struct kinfo_proc`
// (sys/sysctl.h), 648 bytes each on a 64-bit kernel — what `ps -g` reads:
//   32 kp_proc.p_flag  i32 (P_WEXIT 0x2000: inside its exit)
//   36 kp_proc.p_stat  char (SZOMB 5)     243 kp_proc.p_comm  char[17]
//   40 kp_proc.p_pid   i32                560 kp_eproc.e_ppid i32
// Offsets checked against `ps` and libproc on macOS 27 (arm64), 2026-12-20.
// Unlike libproc's per-pid reads, it lists zombies (proc_pidinfo answers
// ESRCH for one) and it works inside Claude Code's Bash sandbox, where `ps`
// (setuid) cannot be started.
const KERN_PROC = 14;
const KERN_PROC_PGRP = 2;
const KINFO_BYTES = 648;
const KINFO_PGID = 564;
const KINFO_FLAG = 32;
const P_WEXIT = 0x2000;
const KINFO_STAT = 36;
const KINFO_PID = 40;
const KINFO_COMM = 243;
const KINFO_COMM_BYTES = 17;
const KINFO_PPID = 560;
const SZOMB = 5;

/**
 * Every process in group `pgid`, zombies included, in one sysctl — no spawn
 * (`ps -g` is a process to start: slow on a saturated machine, refused inside
 * an OS sandbox). An empty group reads as no members.
 */
export function readProcessGroup(pgid: number): ProcessGroup {
  if (process.platform !== "darwin") return unsupported();
  if (!Number.isInteger(pgid) || pgid <= 0)
    throw new Error(`[proc-table] not a process group id: ${pgid}`);
  const b = bind();
  const mib = new Int32Array([CTL_KERN, KERN_PROC, KERN_PROC_PGRP, pgid]);
  const size = new BigUint64Array(1);
  // The size is asked first (no buffer), then read into that plus headroom.
  // A group that outgrew the headroom between the two calls fails the read
  // (ENOMEM) and is asked again; a group cannot keep doing that.
  for (let attempt = 0; ; attempt++) {
    size[0] = 0n;
    if (b.sysctl(ptr(mib), 4, null, ptr(size), null, 0n) !== 0)
      throw new Error(
        `[proc-table] sysctl kern.proc.pgrp.${pgid} (size) failed`,
      );
    const buf = new Uint8Array(Number(size[0]) + 16 * KINFO_BYTES);
    size[0] = BigInt(buf.length);
    if (b.sysctl(ptr(mib), 4, ptr(buf), ptr(size), null, 0n) !== 0) {
      const errno = read.i32(b.errnoPtr() as number, 0);
      if (attempt < 8) continue;
      throw new Error(
        `[proc-table] sysctl kern.proc.pgrp.${pgid} failed ${attempt + 1} times (last errno ${errno})`,
      );
    }
    const bytes = Number(size[0]);
    // The offsets below are this kernel ABI's: a layout that moved is said,
    // never read as other pids.
    if (bytes % KINFO_BYTES !== 0)
      throw new Error(
        `[proc-table] kern.proc.pgrp.${pgid} answered ${bytes} bytes, not a multiple of kinfo_proc (${KINFO_BYTES})`,
      );
    const view = new DataView(buf.buffer);
    const members: GroupProcess[] = [];
    for (let o = 0; o + KINFO_BYTES <= bytes; o += KINFO_BYTES) {
      const pid = view.getInt32(o + KINFO_PID, true);
      const entryPgid = view.getInt32(o + KINFO_PGID, true);
      if (entryPgid !== pgid)
        throw new Error(
          `[proc-table] kern.proc.pgrp.${pgid} listed pid ${pid} with group ${entryPgid}: the kinfo_proc layout is not the one this reads`,
        );
      const zombie =
        buf[o + KINFO_STAT] === SZOMB ||
        (view.getInt32(o + KINFO_FLAG, true) & P_WEXIT) !== 0;
      const name = cString(
        buf.subarray(o + KINFO_COMM, o + KINFO_COMM + KINFO_COMM_BYTES),
      );
      const argv = zombie ? null : processArgv(pid);
      members.push({
        pid,
        ppid: view.getInt32(o + KINFO_PPID, true),
        zombie,
        name,
        command: argv === null ? `(${name})` : argv.join(" "),
      });
    }
    return { kind: "read", members };
  }
}

/**
 * Put another process of this account in darwinbg — what `taskpolicy -b -p`
 * does, without spawning it. Its threads then run below every
 * normal-priority thread, on the efficiency cores, and the children it starts
 * from now on inherit it. Verified by reading its base priority back, never
 * trusted from setpriority's return; "already background" and the read back
 * are its threads' priority (`schedulingPriority`), not the task's (packages/spawn-priority measured a
 * write that returned 0 and changed nothing).
 *
 * The one-way direction only: lifting a process out of darwinbg from outside
 * does not work from an agent's session (spawn-priority, measured 2026-10-15),
 * and nothing here needs it.
 */
export function demoteToBackground(pid: number): Demotion {
  if (process.platform !== "darwin") return unsupported();
  const b = bind();
  const before = readPriority(b, pid);
  if (before === null) return { kind: "gone" };
  if (before <= BACKGROUND_PRIORITY) return { kind: "already-background" };
  const rc = b.setPriority(PRIO_DARWIN_PROCESS, pid, PRIO_DARWIN_BG);
  // Read at once, before any other libc call on this thread can overwrite it.
  const errno = rc === 0 ? 0 : read.i32(b.errnoPtr() as number, 0);
  const after = readPriority(b, pid);
  if (after === null) return { kind: "gone" };
  if (after <= BACKGROUND_PRIORITY)
    return { kind: "demoted", priorityBefore: before };
  return { kind: "failed", errno, priority: after };
}
