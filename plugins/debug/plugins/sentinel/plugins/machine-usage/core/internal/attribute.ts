import { PRODUCT_NAME } from "@plugins/framework/plugins/product-name/core";
import { processKindOf } from "@plugins/packages/plugins/process-name/core";
import {
  MACHINE_USAGE_BUCKETS,
  type MachineUsageBucket,
  type MachineUsageGroup,
} from "./machine-usage";

/** One line of `ps -A -o pid=,ppid=,%cpu=,rss=,time=,args=`. */
export interface PsProcess {
  pid: number;
  ppid: number;
  /** `ps` %cpu: 100 = one core, the kernel's recent decaying average. */
  cpu: number;
  rssBytes: number;
  /** Cumulative CPU time (user + system) since the process started, ms. */
  cpuTimeMs: number;
  /**
   * When it started, epoch ms to the second: `ps`'s elapsed time (`etime`,
   * whole seconds) back from when `ps` returned — never from a later clock
   * read, which would drift with whatever ran in between.
   */
  startedAtMs: number;
  /**
   * CPU time of every child this process reaped (and the grandchildren they
   * reaped), ms — read from the kernel per process, where it answers (this
   * account's processes); absent where it does not. `ps` has no column for it.
   */
  reapedChildrenMs?: number;
  /**
   * The process it works for, where that is not the one that started it
   * (`linkWorkers`). Who a process belongs to follows this edge; what the
   * kernel accounts (a reaped child's CPU, a fork's shared memory) follows
   * `ppid`.
   */
  worksFor?: number;
  args: string;
}

/**
 * Sets `worksFor` on each process a link names, where both ends are listed: a
 * process whose owner is gone is read by its kernel parent again.
 */
export function linkWorkers(
  procs: readonly PsProcess[],
  links: readonly { pid: number; forPid: number }[],
): void {
  const byPid = new Map(procs.map((p) => [p.pid, p]));
  for (const { pid, forPid } of links) {
    const worker = byPid.get(pid);
    if (worker && byPid.has(forPid)) worker.worksFor = forPid;
  }
}

/**
 * Every process's children as owned: the ones it started, less those that work
 * for another, plus those that work for it. The one tree both the owner
 * buckets and a `cpu` holder's measured memory are read from.
 */
export function ownedChildren(
  procs: readonly PsProcess[],
): Map<number, PsProcess[]> {
  const children = new Map<number, PsProcess[]>();
  for (const p of procs) {
    const parent = p.worksFor ?? p.ppid;
    const list = children.get(parent);
    if (list) list.push(p);
    else children.set(parent, [p]);
  }
  return children;
}

/** The `-o` list `parsePs` reads. */
export const PS_COLUMNS = "pid=,ppid=,%cpu=,rss=,time=,etime=,args=";

const LINE =
  /^\s*(\d+)\s+(\d+)\s+([\d.]+)\s+(\d+)\s+((?:\d+-)?(?:\d+:)?\d+:\d+(?:\.\d+)?)\s+((?:\d+-)?(?:\d+:)?\d+:\d+)\s+(.*)$/;

/**
 * `ps`'s `time` (`[[dd-]hh:]mm:ss.cc`, macOS prints unbounded minutes) and
 * `etime` (`[[dd-]hh:]mm:ss`), in ms.
 */
function parseCpuTime(text: string): number {
  const [days, rest] = text.includes("-")
    ? [Number(text.split("-")[0]), text.split("-")[1]!]
    : [0, text];
  const parts = rest.split(":").map(Number);
  const seconds = parts.reduce((acc, p) => acc * 60 + p, 0);
  return Math.round((days * 86_400 + seconds) * 1000);
}

export function parsePs(stdout: string, psAtMs: number): PsProcess[] {
  const procs: PsProcess[] = [];
  for (const line of stdout.split("\n")) {
    if (line.trim() === "") continue;
    const m = LINE.exec(line);
    if (!m) throw new Error(`[machine-usage] unexpected ps line: ${line}`);
    procs.push({
      pid: Number(m[1]),
      ppid: Number(m[2]),
      cpu: Number(m[3]),
      rssBytes: Number(m[4]) * 1024,
      cpuTimeMs: parseCpuTime(m[5]!),
      startedAtMs: Math.round((psAtMs - parseCpuTime(m[6]!)) / 1000) * 1000,
      args: m[7] ?? "",
    });
  }
  return procs;
}

/** The processes a bucket owns along with every descendant. */
export interface UsageRoots {
  /** The agent browser host, when one runs. */
  agentBrowser: number | null;
  /** Every running op's CLI process. */
  agentOps: readonly number[];
}

/**
 * Google Chrome's main process and every helper (renderer, GPU, utility) live
 * inside its app bundle, so the executable path names them all. The agent
 * browser's Chromium (Playwright's build) and a Chrome an e2e run launched are
 * claimed by their roots first.
 */
const CHROME_BUNDLE = "/Google Chrome.app/";

/** The app's own bundle: the gateway (and the native helper beside it). */
const APP_BUNDLE = `/${PRODUCT_NAME}.app/`;

/**
 * Whether the executable is in the app's bundle. Its path may hold spaces, so
 * it is read up to the first argument that is a flag or an absolute path.
 */
function runsFromAppBundle(args: string): boolean {
  return args.split(/ [-/]/, 1)[0]!.includes(APP_BUNDLE);
}

/** The executable's file name: the command line up to its first space. */
function executableName(args: string): string {
  const exe = args.split(" ", 1)[0] ?? "";
  return exe.slice(exe.lastIndexOf("/") + 1);
}

/**
 * The bucket a process heads by what it runs — the names the build and the
 * agent runtime give their processes (packages/process-name), the app bundle,
 * Postgres's binaries — or null. Read from the executable alone: a shell whose
 * arguments mention the bundle heads nothing.
 */
function namedRootBucket(args: string): MachineUsageBucket | null {
  const exe = executableName(args);
  if (exe === "postgres" || exe === "pgbouncer") return "postgres";
  if (runsFromAppBundle(args)) return "backends";
  const kind = processKindOf(args);
  if (kind === "server" || kind === "central") return "backends";
  // The SDK agent wrapper, and its Claude Code (named for its conversation),
  // when found without the wrapper above it.
  if (kind === "agent" || kind?.startsWith("conv-")) return "agents";
  return null;
}

/**
 * Which bucket each process belongs to, whatever order they are listed in.
 * The agent browser host, then each running op, claim their whole subtree (so
 * an agent's build is the op's, not the agent's). Everything else goes to its
 * nearest ancestor (itself included) heading a bucket by its name — Postgres,
 * a backend, an agent — so an agent is not its backend's, though the backend
 * started it. The rest is Chrome by its bundle, else other.
 */
export function attributeProcesses(
  procs: readonly PsProcess[],
  roots: UsageRoots,
): Map<number, MachineUsageBucket> {
  const children = ownedChildren(procs);
  const owner = new Map<number, MachineUsageBucket>();
  const named = new Map<number, MachineUsageBucket>();
  for (const p of procs) {
    const bucket = namedRootBucket(p.args);
    if (bucket !== null) named.set(p.pid, bucket);
  }
  const claim = (
    root: number,
    bucket: MachineUsageBucket,
    stopsAt?: ReadonlyMap<number, unknown>,
  ): void => {
    const stack = [root];
    while (stack.length > 0) {
      const pid = stack.pop()!;
      if (owner.has(pid)) continue;
      owner.set(pid, bucket);
      for (const c of children.get(pid) ?? []) {
        if (!stopsAt?.has(c.pid)) stack.push(c.pid);
      }
    }
  };
  const listed = new Set(procs.map((p) => p.pid));
  if (roots.agentBrowser !== null && listed.has(roots.agentBrowser)) {
    claim(roots.agentBrowser, "agent-browser");
  }
  for (const pid of roots.agentOps) {
    if (listed.has(pid)) claim(pid, "agent-ops");
  }
  for (const [pid, bucket] of named) claim(pid, bucket, named);
  for (const p of procs) {
    if (owner.has(p.pid)) continue;
    owner.set(p.pid, p.args.includes(CHROME_BUNDLE) ? "chrome" : "other");
  }
  return owner;
}

/** A process tree of forks sharing memory: its root and every process under it. */
export interface SharedForkTree {
  root: number;
  members: number[];
}

/**
 * Each Postgres cluster as a fork tree: its postmaster (the `postgres`
 * executable whose parent is not one) and every backend and auxiliary process
 * under it. They share the cluster's segment, which each one's physical
 * footprint counts again; the readers measure these trees with the shared
 * memory counted once (machine/internal/fork-memory). The only owner measured
 * to need it: Chrome's and the Bun processes' footprints equal their private
 * memory.
 */
export function postgresForkTrees(
  procs: readonly PsProcess[],
): SharedForkTree[] {
  const byPid = new Map(procs.map((p) => [p.pid, p]));
  const children = new Map<number, number[]>();
  for (const p of procs) {
    const list = children.get(p.ppid);
    if (list) list.push(p.pid);
    else children.set(p.ppid, [p.pid]);
  }
  const trees: SharedForkTree[] = [];
  for (const p of procs) {
    if (executableName(p.args) !== "postgres") continue;
    const parent = byPid.get(p.ppid);
    if (parent && executableName(parent.args) === "postgres") continue;
    const members: number[] = [];
    const stack = [...(children.get(p.pid) ?? [])];
    while (stack.length > 0) {
      const pid = stack.pop()!;
      members.push(pid);
      stack.push(...(children.get(pid) ?? []));
    }
    trees.push({ root: p.pid, members });
  }
  return trees;
}

/** Each bucket's totals, in `MACHINE_USAGE_BUCKETS` order (an empty one too). */
export function sumByBucket(
  procs: readonly PsProcess[],
  owner: ReadonlyMap<number, MachineUsageBucket>,
  memBytesOf: (p: PsProcess) => number,
): MachineUsageGroup[] {
  const groups = new Map<MachineUsageBucket, MachineUsageGroup>(
    MACHINE_USAGE_BUCKETS.map((bucket) => [
      bucket,
      { bucket, processes: 0, cpuPercent: 0, memBytes: 0 },
    ]),
  );
  for (const p of procs) {
    const g = groups.get(owner.get(p.pid) ?? "other")!;
    g.processes++;
    g.cpuPercent += p.cpu;
    g.memBytes += memBytesOf(p);
  }
  return [...groups.values()];
}
