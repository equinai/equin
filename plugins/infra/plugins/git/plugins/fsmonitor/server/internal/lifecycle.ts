import { dirname, join, resolve } from "node:path";
import { rm } from "node:fs/promises";
import { readFile, stat } from "@plugins/packages/plugins/timed-fs/core";
import { GIT } from "@plugins/infra/plugins/paths/server";
import {
  spawnCaptured,
  type SpawnResult,
} from "@plugins/infra/plugins/spawn/core";
import type { SpawnTier } from "@plugins/packages/plugins/spawn-priority/core";
import { readIndexFsmonitorToken } from "@plugins/infra/plugins/git/plugins/index-refresh/core";
import {
  refreshCheckoutIndex,
  refreshIndexIfUntrusted,
  type CheckoutTier,
  type IndexTrust,
} from "@plugins/infra/plugins/git/plugins/index-refresh/server";
import type { IndexPublish } from "@plugins/infra/plugins/git/plugins/private-index/core";
import { readyNow } from "@plugins/infra/plugins/deps/deps";
import { fsmonitorGit, fsmonitorGitBinary } from "../../deps";
import {
  DAEMON_SOCKET,
  listFsmonitorDaemons,
  listRunningDaemons,
  tokenDaemonPid,
  type RunningDaemon,
  type RunningDaemons,
} from "./daemons";

// Wedge-breakers, not latency bounds: each is a config write or a daemon's
// start / stop handshake (git waits for the daemon to answer).
const GIT_TIMEOUT_MS = 60_000;

async function git(
  wtPath: string,
  args: string[],
  tier: Exclude<SpawnTier, "inherit">,
  signal?: AbortSignal,
): Promise<SpawnResult> {
  const r = await spawnCaptured([GIT, "-C", wtPath, ...args], {
    timeoutMs: GIT_TIMEOUT_MS,
    tier,
    ...(signal ? { signal } : {}),
  });
  if (r.timedOut) {
    throw new Error(
      `[fsmonitor] git -C ${wtPath} ${args.join(" ")} did not finish within ${GIT_TIMEOUT_MS} ms`,
    );
  }
  return r;
}

function failed(wtPath: string, args: string[], r: SpawnResult): Error {
  return new Error(
    `[fsmonitor] git -C ${wtPath} ${args.join(" ")} failed (${r.ended}): ${r.stderr.trim() || "<no stderr>"}`,
  );
}

/**
 * `extensions.worktreeConfig` on in the repo's shared config: what makes
 * `git config --worktree` write the checkout's own `config.worktree` — without
 * it, in a repo with several worktrees, the write is refused. Turned on once,
 * when off. git's one caveat (git-worktree(1)): a `core.bare = true` or a
 * `core.worktree` in the shared config would then apply to every worktree, so
 * such a repo is refused rather than changed.
 */
async function ensureWorktreeConfig(
  wtPath: string,
  signal?: AbortSignal,
): Promise<void> {
  const get = async (key: string) => {
    const args = ["config", "--get", key];
    const r = await git(wtPath, args, "background", signal);
    // 1: the key is not set.
    if (r.exitCode !== 0 && r.exitCode !== 1) throw failed(wtPath, args, r);
    return r.exitCode === 0 ? r.stdout.trim() : null;
  };
  if ((await get("extensions.worktreeConfig")) === "true") return;
  const bare = await get("core.bare");
  const worktree = await get("core.worktree");
  if (bare === "true" || worktree !== null) {
    throw new Error(
      `[fsmonitor] cannot turn on extensions.worktreeConfig for ${wtPath}: the shared config sets ${bare === "true" ? "core.bare = true" : `core.worktree = ${worktree}`}, which would then apply to every worktree (git-worktree(1)); move it to the main worktree's config.worktree first`,
    );
  }
  const args = ["config", "extensions.worktreeConfig", "true"];
  const r = await git(wtPath, args, "background", signal);
  if (r.exitCode !== 0) throw failed(wtPath, args, r);
}

/**
 * The file holding the MAIN worktree's `core.fsmonitor`, in its git dir,
 * read through an `includeIf "gitdir:<its git dir>"` in the shared config —
 * never its `config.worktree`: `git worktree add` copies the main worktree's
 * `config.worktree` into every checkout it makes (git ≥ 2.36, measured), so a
 * plain add (Claude Code's own `agent-*` worktrees, a human's) would get a
 * daemon nobody owns. The include matches the main worktree's git dir only;
 * a linked checkout's is `<it>/worktrees/<id>`.
 */
const MAIN_FSMONITOR_CONFIG = "equin-fsmonitor.config";

/**
 * Where a checkout's `core.fsmonitor` is written, as `git config` options.
 * `use: "set"` also makes that place read (the repo's
 * `extensions.worktreeConfig`, main's include); an unset only removes.
 */
async function fsmonitorConfigScope(
  wtPath: string,
  use: "set" | "unset",
  signal?: AbortSignal,
): Promise<string[]> {
  const args = [
    "rev-parse",
    "--path-format=absolute",
    "--git-dir",
    "--git-common-dir",
  ];
  const r = await git(wtPath, args, "background", signal);
  if (r.exitCode !== 0) throw failed(wtPath, args, r);
  const [gitDir, commonDir] = r.stdout.trim().split("\n");
  if (gitDir === undefined || commonDir === undefined) {
    throw new Error(
      `[fsmonitor] git -C ${wtPath} ${args.join(" ")} printed ${JSON.stringify(r.stdout)}: expected two lines`,
    );
  }
  if (gitDir !== commonDir) {
    if (use === "set") await ensureWorktreeConfig(wtPath, signal);
    return ["--worktree"];
  }
  if (use === "set") await ensureMainInclude(wtPath, gitDir, signal);
  return ["--file", join(gitDir, MAIN_FSMONITOR_CONFIG)];
}

/** The shared config's include of {@link MAIN_FSMONITOR_CONFIG}, added once. */
async function ensureMainInclude(
  wtPath: string,
  gitDir: string,
  signal?: AbortSignal,
): Promise<void> {
  // A gitdir: pattern is a glob; this one must match exactly one path.
  if (/[*?[\\]/.test(gitDir)) {
    throw new Error(
      `[fsmonitor] cannot scope core.fsmonitor to the main worktree of ${wtPath}: its git dir ${gitDir} holds a glob character, which an includeIf "gitdir:" pattern would read as one`,
    );
  }
  const key = `includeIf.gitdir:${gitDir}.path`;
  const getArgs = ["config", "--local", "--get-all", key];
  const get = await git(wtPath, getArgs, "background", signal);
  // 1: the key is not set.
  if (get.exitCode !== 0 && get.exitCode !== 1) {
    throw failed(wtPath, getArgs, get);
  }
  if (get.stdout.split("\n").includes(MAIN_FSMONITOR_CONFIG)) return;
  const addArgs = ["config", "--local", "--add", key, MAIN_FSMONITOR_CONFIG];
  const add = await git(wtPath, addArgs, "background", signal);
  if (add.exitCode !== 0) throw failed(wtPath, addArgs, add);
}

/**
 * The git a checkout's daemon is started with: the pinned `fsmonitor-git`
 * (its cookie wait bounded at 1 s — `deps/internal/fsmonitor-git.ts`), and
 * `executable`, what `ps` shows a daemon it started run (`RunningDaemon`):
 * a daemon running anything else is restarted, like a throttled one.
 *
 * macOS only: there the system git (Apple's) runs the daemon with an
 * unbounded wait. Elsewhere, and until the install lands (main's reconcile
 * job asks for it — ~1 min of `make`) or while it is failed (that job
 * reports it), the system git with `executable` null: no daemon is restarted
 * for its binary, and the first pass after the install restarts every one.
 * Never a throw — a missing pinned git costs the old unbounded wait, not the
 * reconcile (its stops, renewals and orphan sweep).
 */
export interface DaemonGit {
  git: string;
  executable: string | null;
}

async function daemonGit(): Promise<DaemonGit> {
  if (process.platform !== "darwin") return { git: GIT, executable: null };
  const now = await readyNow(fsmonitorGit);
  if (now.kind !== "ready") return { git: GIT, executable: null };
  const git = fsmonitorGitBinary(now.ready);
  // RUNTIME_PREFIX: `<prefix>/bin/git` runs `<prefix>/libexec/git-core/git`.
  return {
    git,
    executable: join(dirname(dirname(git)), "libexec", "git-core", "git"),
  };
}

/**
 * The footprint past which a daemon is restarted. git's daemon interns every
 * path it hears of in a string pool it never frees (`strintern`, git
 * 2.50–2.56), so it grows with every distinct path its tree ever touched, for
 * as long as it lives. An agent checkout's daemon stays at 3–25 MB; main's
 * watches the repo root, which holds every agent checkout (`.claude/worktrees`,
 * ignored by git but not by FSEvents: each install, build and test temp dir),
 * and grew 0.5–2.4 GB a day until a reboot — 8.5 GB on 2026-12-14, 80 % of it
 * swapped or compressed, the largest single process on a host that paged for
 * hours that day (task-1797271755). A restart costs one token renewal (a full
 * `git status` once); this bound makes it at most about daily for main and
 * never for an agent's.
 *
 * No flaw of ours to design away: the pool is git's, and main's root holds the
 * agent checkouts by layout (D12 keeps main's daemon on).
 */
export const DAEMON_FOOTPRINT_BOUND_BYTES = 512 * 1024 * 1024;

/** Whether a running daemon must be restarted to serve reads well. */
export function mustRestart(d: RunningDaemon, want: DaemonGit): boolean {
  return (
    d.throttled ||
    (want.executable !== null && d.executable !== want.executable) ||
    (d.footprintBytes !== null &&
      d.footprintBytes > DAEMON_FOOTPRINT_BOUND_BYTES)
  );
}

/** What starting a checkout's fsmonitor found. */
export type FsmonitorStart = "started" | "running";

/**
 * Turn git's builtin fsmonitor on for one checkout: `core.fsmonitor=true` in
 * its own `config.worktree` — the main worktree's in
 * {@link MAIN_FSMONITOR_CONFIG} — (so every git in it — the agent's, our
 * reads, a build's tree scans — asks the daemon instead of stat-ing every
 * file), then start the daemon.
 *
 * The daemon is started at `foreground`, whoever asks: it inherits the tier
 * of the `start` that spawns it and lives on, and every read's cookie wait
 * goes through it. It leads no group of ours — `spawnCaptured`'s bounded
 * child leads a group of its own, which the daemon inherits — so a backend
 * restart (a signal to the backend's group) does not take it down.
 */
export async function startCheckoutFsmonitor(
  wtPath: string,
  signal?: AbortSignal,
): Promise<FsmonitorStart> {
  // The pinned git, never the system one: the daemon runs the binary that
  // started it (see daemonGit).
  const { git: daemonBinary } = await daemonGit();
  const scope = await fsmonitorConfigScope(wtPath, "set", signal);
  const setArgs = ["config", ...scope, "core.fsmonitor", "true"];
  const set = await git(wtPath, setArgs, "background", signal);
  if (set.exitCode !== 0) throw failed(wtPath, setArgs, set);
  const startArgs = ["fsmonitor--daemon", "start"];
  const start = await spawnCaptured(
    [daemonBinary, "-C", wtPath, ...startArgs],
    {
      timeoutMs: GIT_TIMEOUT_MS,
      tier: "foreground",
      ...(signal ? { signal } : {}),
    },
  );
  if (start.timedOut) {
    throw new Error(
      `[fsmonitor] ${daemonBinary} -C ${wtPath} ${startArgs.join(" ")} did not finish within ${GIT_TIMEOUT_MS} ms`,
    );
  }
  if (start.exitCode === 0) return "started";
  if (/already running/.test(start.stderr)) return "running";
  throw new Error(
    `[fsmonitor] ${daemonBinary} -C ${wtPath} ${startArgs.join(" ")} failed (${start.ended}): ${start.stderr.trim() || "<no stderr>"}`,
  );
}

/** What stopping a checkout's fsmonitor found. */
export interface FsmonitorStop {
  config: "unset" | "absent";
  daemon: "stopped" | "not-running";
}

/**
 * Turn a checkout's fsmonitor off: unset `core.fsmonitor` FIRST (while it is
 * set, any git in the checkout would start the daemon again), then stop the
 * daemon. The index keeps its token; the next git that writes it drops it.
 */
export async function stopCheckoutFsmonitor(
  wtPath: string,
  signal?: AbortSignal,
): Promise<FsmonitorStop> {
  const scope = await fsmonitorConfigScope(wtPath, "unset", signal);
  const unsetArgs = ["config", ...scope, "--unset-all", "core.fsmonitor"];
  const unset = await git(wtPath, unsetArgs, "background", signal);
  // 5: the key was not set (or, for --file, the file does not exist).
  if (unset.exitCode !== 0 && unset.exitCode !== 5) {
    throw failed(wtPath, unsetArgs, unset);
  }
  const stopArgs = ["fsmonitor--daemon", "stop"];
  const stop = await git(wtPath, stopArgs, "background", signal);
  if (stop.exitCode !== 0 && !/not running/.test(stop.stderr)) {
    throw failed(wtPath, stopArgs, stop);
  }
  return {
    config: unset.exitCode === 0 ? "unset" : "absent",
    daemon: stop.exitCode === 0 ? "stopped" : "not-running",
  };
}

/** Whether the index's token is the running daemon's, or what renewing it did. */
export type FsmonitorToken =
  | { kind: "current" }
  | {
      kind: "renewed";
      /** The daemon pid the old token named (null: no builtin token). */
      was: number | null;
      publish: IndexPublish;
    };

// gitDir → the index's mtime and the daemon pid its token names: an index
// nobody rewrote since need not be read again (~4 MB each). A cache of a
// read, never of a verdict: whether that pid still runs is asked every time.
const tokenPids = new Map<string, { mtimeMs: number; pid: number | null }>();

/** The pid of the daemon that issued the index's token (null: none, or no index). */
async function indexTokenPid(gitDir: string): Promise<number | null> {
  const index = join(gitDir, "index");
  try {
    const { mtimeMs } = await stat(index);
    const seen = tokenPids.get(gitDir);
    if (seen?.mtimeMs === mtimeMs) return seen.pid;
    const pid = tokenDaemonPid(readIndexFsmonitorToken(await readFile(index)));
    tokenPids.set(gitDir, { mtimeMs, pid });
    return pid;
  } catch (err) {
    // No index yet: nothing to vouch for, the refresh writes one.
    if ((err as NodeJS.ErrnoException).code === "ENOENT") return null;
    throw err;
  }
}

async function gitDirOf(wtPath: string, signal?: AbortSignal): Promise<string> {
  const args = ["rev-parse", "--path-format=absolute", "--git-dir"];
  const r = await git(wtPath, args, "background", signal);
  if (r.exitCode !== 0) throw failed(wtPath, args, r);
  return r.stdout.trim();
}

/** Stop the checkout's daemon, leaving its config on (a restart follows). */
async function stopDaemon(wtPath: string, signal?: AbortSignal): Promise<void> {
  const args = ["fsmonitor--daemon", "stop"];
  const r = await git(wtPath, args, "background", signal);
  if (r.exitCode !== 0 && !/not running/.test(r.stderr)) {
    throw failed(wtPath, args, r);
  }
}

/**
 * Whether the checkout's daemon answers its index's token with what changed
 * since — or with "everything" (git's trivial response: the token is not one
 * it issued, a full scan for every read). Asked the way every read asks: one
 * `git diff-files --quiet`, read-only, whose trace2 says
 * `query/trivial-response:1` when it got the trivial answer (measured, git
 * 2.50.1) — a stale token, unless the answer was the pinned daemon's cookie
 * timeout ({@link isStaleTokenAnswer}). With a current token it
 * costs the paths that changed, not the checkout.
 */
async function daemonAnswersToken(
  wtPath: string,
  signal?: AbortSignal,
): Promise<boolean> {
  // Never an inherited GIT_INDEX_FILE or trace target: the checkout's own
  // index, traced to this child's stderr.
  const {
    GIT_INDEX_FILE: _index,
    GIT_TRACE2: _t2,
    GIT_TRACE2_EVENT: _t2e,
    ...env
  } = process.env;
  const argv = [GIT, "-C", wtPath, "diff-files", "--quiet"];
  const r = await spawnCaptured(argv, {
    env: { ...env, GIT_TRACE2_PERF: "1" },
    timeoutMs: GIT_TIMEOUT_MS,
    tier: "background",
    ...(signal ? { signal } : {}),
  });
  if (r.timedOut) {
    throw new Error(
      `[fsmonitor] ${argv.join(" ")} did not finish within ${GIT_TIMEOUT_MS} ms`,
    );
  }
  // 1: the tree differs from the index — an answer like 0.
  if (r.exitCode !== 0 && r.exitCode !== 1) {
    throw failed(wtPath, ["diff-files", "--quiet"], r);
  }
  if (!/fsm_client.*query\/response-length/.test(r.stderr)) {
    throw new Error(
      `[fsmonitor] ${argv.join(" ")} did not ask its fsmonitor (no fsm_client query in its trace) — is core.fsmonitor on?`,
    );
  }
  return !isStaleTokenAnswer(r.stderr);
}

/**
 * The pinned daemon's cookie wait ends after 1 s (git ≥ 2.55), and it runs
 * before the daemon even compares the token: a query whose trivial answer
 * took at least that long was a cookie timeout — FSEvents is behind — whose
 * token may be current or stale, which the client's trace cannot tell (it
 * does not trace the answer's token).
 */
const COOKIE_TIMEOUT_S = 1;

/**
 * Whether a client's `GIT_TRACE2_PERF` output shows its index token stale: a
 * trivial answer given at once (a resync, a token the daemon did not issue).
 * A trivial answer after the cookie wait ({@link COOKIE_TIMEOUT_S}) is
 * UNKNOWN and reads false here — ask again next pass: renewing then would
 * rescan the checkout for a token the next read may answer in full anyway,
 * once FSEvents catches up (and while it is behind every read is a full scan
 * whatever the token).
 */
export function isStaleTokenAnswer(trace: string): boolean {
  if (!/query\/trivial-response:1/.test(trace)) return false;
  // `… | region_leave | | <t_abs> | <t_rel> | fsm_client | label:query`
  const m =
    /region_leave\s*\|[^|]*\|\s*[\d.]+\s*\|\s*([\d.]+)\s*\|\s*fsm_client\s*\|\s*label:query/.exec(
      trace,
    );
  if (m === null) {
    throw new Error(
      `[fsmonitor] a trivial fsmonitor answer with no fsm_client query region in its trace: ${trace.slice(0, 2000)}`,
    );
  }
  return Number(m[1]) < COOKIE_TIMEOUT_S;
}

/**
 * The running daemon that issued the index's token, if one does. Throws when
 * that daemon may be running where this process cannot see (it is inside an
 * OS sandbox, the daemon outside): "none" would start and renew for nothing.
 */
export async function tokenDaemon(
  gitDir: string,
  running: RunningDaemons,
): Promise<RunningDaemon | undefined> {
  const pid = await indexTokenPid(gitDir);
  if (pid === null) return undefined;
  if (running.hidden.has(pid))
    throw new Error(
      `[fsmonitor] cannot tell whether the daemon of ${gitDir} runs: its pid ${pid} is a git outside this process's OS sandbox, which hides what it is. A checkout's fsmonitor is managed by the backend, never from inside a sandbox`,
    );
  return running.daemons.get(pid);
}

/**
 * Where a checkout that should run an fsmonitor stands — read-only, so any
 * number of checkouts can be asked at once:
 *
 * - `current`: configured, its index's token names a running daemon that
 *   needs no restart (not throttled, and run by the pinned git),
 *   and that daemon answers it with what changed (nothing to do);
 * - `resynced`: its daemon runs but answered "everything" — it resynced
 *   (FSEvents dropped events) and issued a new token under the same pid, so
 *   the token needs renewing;
 * - `down`: no running daemon issued its token, or that daemon must be
 *   restarted (throttled, run by another git than the pinned one, or
 *   grown past {@link DAEMON_FOOTPRINT_BOUND_BYTES}),
 *   or it is not configured — start (or restart) it, then renew.
 */
type OnState = "current" | "resynced" | "down";

async function onState(
  wtPath: string,
  gitDir: string,
  live: RunningDaemons,
  want: DaemonGit,
  signal?: AbortSignal,
): Promise<OnState> {
  const before = await tokenDaemon(gitDir, live);
  if (
    before === undefined ||
    mustRestart(before, want) ||
    !(await mayHaveFsmonitorConfig(gitDir))
  ) {
    return "down";
  }
  return (await daemonAnswersToken(wtPath, signal)) ? "current" : "resynced";
}

/** What {@link ensureCheckoutFsmonitor} found and did. */
export interface FsmonitorEnsure {
  /**
   * `restarted`: the daemon ran throttled (started from a background-tier
   * process — see `RunningDaemon.throttled`), had grown past
   * {@link DAEMON_FOOTPRINT_BOUND_BYTES}, or ran on another git than the
   * pinned `fsmonitor-git` (one a system git auto-started: its cookie wait is
   * unbounded), and was started again, pinned, at foreground.
   */
  daemon: FsmonitorStart | "restarted";
  token: FsmonitorToken;
}

/**
 * Converge one checkout that should run an fsmonitor:
 *
 * - **configured, and its index's token names a running, unthrottled daemon**
 *   — nothing to do, no spawn to find that out;
 * - otherwise start it (a no-op when it runs) and renew the token: git stores
 *   the daemon's token in the index (`FSMN`) and asks "what changed since
 *   it?"; a token of a daemon that is gone (a restart, a reboot, a crash) is
 *   answered "everything" — a full scan — and since no read of ours writes the
 *   index (`GIT_OPTIONAL_LOCKS=0`), EVERY read pays it until something
 *   rewrites the index. The renewal is `refreshCheckoutIndex`: a private copy,
 *   whose `git status` runs with the checkout's fsmonitor on and so records
 *   the running daemon's token, published by compare-and-swap — safe beside
 *   an agent working in the checkout.
 * - a THROTTLED daemon (one git auto-started from a background-tier process),
 *   or one run by another git than the pinned `fsmonitor-git` (a system git
 *   auto-starts its own when none listens), is restarted, pinned and at
 *   foreground, then the token renewed. The token names the
 *   daemon's pid, so once renewed it says which process this checkout's
 *   daemon is; one found so only then (its token was stale) is
 *   restarted once more — the restart is ours, at foreground, so it ends
 *   there.
 */
async function convergeOn(
  wtPath: string,
  gitDir: string,
  live: RunningDaemons,
  want: DaemonGit,
  tier: CheckoutTier,
  signal?: AbortSignal,
  /** Its {@link onState}, when the caller already probed it. */
  probed?: OnState,
): Promise<FsmonitorEnsure | null> {
  const state = probed ?? (await onState(wtPath, gitDir, live, want, signal));
  if (state === "current") return null;
  if (state === "resynced") {
    const was = await indexTokenPid(gitDir);
    return {
      daemon: "running",
      token: {
        kind: "renewed",
        was,
        publish: await refreshCheckoutIndex(wtPath, tier, signal),
      },
    };
  }
  const before = await tokenDaemon(gitDir, live);
  let daemon: FsmonitorEnsure["daemon"];
  if (before !== undefined && mustRestart(before, want)) {
    await stopDaemon(wtPath, signal);
    await startCheckoutFsmonitor(wtPath, signal);
    daemon = "restarted";
  } else {
    daemon = await startCheckoutFsmonitor(wtPath, signal);
  }
  const was = await indexTokenPid(gitDir);
  let publish = await refreshCheckoutIndex(wtPath, tier, signal);
  const after = await tokenDaemon(gitDir, await listRunningDaemons(signal));
  if (after !== undefined && mustRestart(after, want)) {
    await stopDaemon(wtPath, signal);
    await startCheckoutFsmonitor(wtPath, signal);
    daemon = "restarted";
    publish = await refreshCheckoutIndex(wtPath, tier, signal);
  }
  return { daemon, token: { kind: "renewed", was, publish } };
}

/**
 * Turn a checkout's fsmonitor on and make it current, for a checkout that may
 * already have been used (a resumed attempt's): started if it is not running,
 * restarted if it runs throttled, its index token renewed if no running
 * daemon issued it.
 */
export async function ensureCheckoutFsmonitor(
  wtPath: string,
  tier: CheckoutTier,
  signal?: AbortSignal,
): Promise<FsmonitorEnsure> {
  const gitDir = await gitDirOf(wtPath, signal);
  return (
    (await convergeOn(
      wtPath,
      gitDir,
      await listRunningDaemons(signal),
      await daemonGit(),
      tier,
      signal,
    )) ?? { daemon: "running", token: { kind: "current" } }
  );
}

// A candidate check, never a verdict: it decides whether a stop is worth its
// two spawns (or a start skipped). The config write and the stop are
// idempotent.
async function mayHaveFsmonitorConfig(gitDir: string): Promise<boolean> {
  for (const file of ["config.worktree", MAIN_FSMONITOR_CONFIG]) {
    try {
      if (/fsmonitor/i.test(await readFile(join(gitDir, file), "utf8"))) {
        return true;
      }
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code !== "ENOENT") throw err;
    }
  }
  return false;
}

async function exists(path: string): Promise<boolean> {
  try {
    await stat(path);
    return true;
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === "ENOENT") return false;
    throw err;
  }
}

/** Whether a checkout should run an fsmonitor; `unknown` is left as it is. */
export type FsmonitorWant = "on" | "off" | "unknown";

export interface FsmonitorCheckout {
  /** The checkout's root. */
  path: string;
  /** Its git dir (`<common>/worktrees/<id>` for a linked worktree). */
  gitDir: string;
  want: FsmonitorWant;
}

/** What one reconcile pass did. */
export interface FsmonitorReconcile {
  /** Checkouts wanted on (each now configured, with a daemon). */
  on: number;
  /** Started, or restarted (throttled, unpinned or outgrown). */
  started: string[];
  renewed: string[];
  /** Index rebuilt with its token current: git could not trust the rest of it. */
  refreshed: string[];
  /** Index git does not trust, left so: `<path>`: why (the next pass asks again). */
  unrefreshed: { path: string; why: string }[];
  /** Checkouts whose index was not asked: the pass's refresh budget was spent. */
  indexUnasked: number;
  stopped: string[];
  /** Daemons of a git dir that no longer exists, signalled. */
  orphans: number[];
  failures: { path: string; error: string }[];
}

/**
 * How long one pass spends rebuilding indexes git does not trust, one checkout
 * at a time (1–3 s each, the last one started may run past it); the rest wait
 * for the next pass. An edit of the global ignore file asks it of every checkout
 * in use, and the pass's caller holds the lane a checkout just opened waits in
 * for its daemon.
 */
const REFRESH_BUDGET_MS = 20_000;

/** How many checkouts the reconcile asks at once (background-tier children). */
const PROBE_CONCURRENCY = 4;

/** What asking one checkout found: `null` for one not wanted `on`. */
type Probe = { state: OnState } | { error: string } | null;

/** `fn` over `items`, at most `limit` at a time, results in item order. */
async function mapBounded<T, R>(
  items: readonly T[],
  limit: number,
  fn: (item: T) => Promise<R>,
): Promise<R[]> {
  const out: R[] = new Array<R>(items.length);
  let next = 0;
  const lane = async () => {
    while (next < items.length) {
      const i = next++;
      out[i] = await fn(items[i]!);
    }
  };
  await Promise.all(
    Array.from({ length: Math.min(limit, items.length) }, lane),
  );
  return out;
}

/**
 * Converge the machine's fsmonitor daemons on what the caller wants: every
 * `on` checkout configured, its daemon running and its index token current;
 * every `off` one unconfigured and its daemon stopped; and every daemon whose
 * git dir under `orphanRoot` is gone (a checkout removed under it) signalled.
 * A daemon of a git dir the caller did not name but that still exists is left
 * alone — a checkout made after the caller listed them, or not ours.
 *
 * Per checkout, a failure is collected and the pass goes on; the caller
 * decides how loud the list is.
 */
export async function reconcileCheckoutFsmonitors(
  checkouts: readonly FsmonitorCheckout[],
  opts: {
    /**
     * Where the repo's linked worktrees' git dirs live: a daemon of one gone
     * from there is signalled. Null skips that sweep (one `lsof`) — a caller
     * converging one checkout leaves orphans to the pass over all of them.
     */
    orphanRoot: string | null;
    tier: CheckoutTier;
    /**
     * Asked again just before an `off` checkout is stopped: its owner may
     * have taken it back since the caller decided (a resume ensures its
     * fsmonitor). False leaves it running.
     */
    stillOff: (c: FsmonitorCheckout) => Promise<boolean>;
    signal?: AbortSignal;
  },
): Promise<FsmonitorReconcile> {
  const { orphanRoot, tier, stillOff, signal } = opts;
  let live = await listRunningDaemons(signal);
  // Resolved once per pass.
  const want = checkouts.some((c) => c.want === "on")
    ? await daemonGit()
    : { git: GIT, executable: null };
  // Every `on` checkout is asked where it stands first, several at once: the
  // ask is read-only (one `git diff-files` per checkout, ~0.2 s for an
  // index of ~26k entries), and nearly every pass finds every checkout
  // current. One after the other, ~45 retained checkouts held a job slot
  // 7–10 s per pass (2026-11-19). Whatever must change — a start, a restart,
  // a renewal, a stop — still runs one checkout at a time below.
  // A daemon that dies after its checkout was asked is caught next pass.
  const probes = await mapBounded(
    checkouts,
    PROBE_CONCURRENCY,
    async (c): Promise<Probe> => {
      if (c.want !== "on") return null;
      signal?.throwIfAborted();
      try {
        return {
          state: await onState(c.path, c.gitDir, live, want, signal),
        };
      } catch (err) {
        if (signal?.aborted) throw err;
        return { error: err instanceof Error ? err.message : String(err) };
      }
    },
  );
  const out: FsmonitorReconcile = {
    on: 0,
    started: [],
    renewed: [],
    refreshed: [],
    unrefreshed: [],
    indexUnasked: 0,
    stopped: [],
    orphans: [],
    failures: [],
  };
  let refreshedMs = 0;
  for (const [i, c] of checkouts.entries()) {
    signal?.throwIfAborted();
    try {
      if (c.want === "on") {
        out.on++;
        const probe = probes[i]!;
        if ("error" in probe) {
          out.failures.push({ path: c.path, error: probe.error });
          continue;
        }
        const done = await convergeOn(
          c.path,
          c.gitDir,
          live,
          want,
          tier,
          signal,
          probe.state,
        );
        if (done !== null) {
          if (done.daemon !== "running") out.started.push(c.path);
          if (done.token.kind === "renewed") out.renewed.push(c.path);
          live = await listRunningDaemons(signal);
        } else if (refreshedMs < REFRESH_BUDGET_MS) {
          const startedAt = performance.now();
          try {
            const refresh = await refreshUntrusted(c, signal);
            if (refresh === "published") out.refreshed.push(c.path);
            else if (refresh !== null) {
              out.unrefreshed.push({ path: c.path, why: refresh });
            }
          } finally {
            refreshedMs += performance.now() - startedAt;
          }
        } else {
          out.indexUnasked++;
        }
      } else if (c.want === "off") {
        const socket = join(c.gitDir, DAEMON_SOCKET);
        if (
          (await exists(socket)) ||
          (await mayHaveFsmonitorConfig(c.gitDir))
        ) {
          if (!(await stillOff(c))) continue;
          const stop = await stopCheckoutFsmonitor(c.path, signal);
          // A socket no daemon listens on (one killed outright): git leaves
          // it, and it would make this checkout a candidate every pass.
          if (stop.daemon === "not-running") await rm(socket, { force: true });
          out.stopped.push(c.path);
        }
      }
    } catch (err) {
      if (signal?.aborted) throw err;
      out.failures.push({
        path: c.path,
        error: err instanceof Error ? err.message : String(err),
      });
    }
  }
  // Best-effort backstop: a daemon also exits by itself once its checkout's
  // directory is deleted (measured), so this only catches one whose checkout
  // was moved away (the reap renames it into the trash) and its registration
  // pruned. A daemon whose socket does not name its git dir is left alone.
  if (orphanRoot === null) return out;
  const named = new Set(checkouts.map((c) => c.gitDir));
  for (const d of await listFsmonitorDaemons(signal)) {
    if (d.gitDir === null || named.has(d.gitDir)) continue;
    if (!d.gitDir.startsWith(`${orphanRoot}/`)) continue;
    // The admin dir's `gitdir` file goes with its registration (a prune).
    if (await exists(join(d.gitDir, "gitdir"))) continue;
    try {
      process.kill(d.pid, "SIGTERM");
      out.orphans.push(d.pid);
    } catch (err) {
      // Exited between the listing and the signal.
      if ((err as NodeJS.ErrnoException).code !== "ESRCH") throw err;
    }
  }
  return out;
}

/**
 * A checkout in use whose token is current can still hold an index git does
 * not trust, and every `git status` there re-reads ~11k directories: one edit of
 * the global ignore file does it to every checkout at once, and only a watched
 * one was cured, by whoever opened it (1.6–3.2 s; 34 of 115 checkouts in use
 * still waited for that viewer three days after the edit of 2026-12-20). The
 * check reads the index and two small files; when all is well nothing is spawned
 * (one `git config` per repo aside). A renewal needs none: it is the same refresh.
 * Null: nothing to refresh.
 */
async function refreshUntrusted(
  c: FsmonitorCheckout,
  signal?: AbortSignal,
): Promise<Extract<IndexTrust, { kind: "refreshed" }>["publish"] | null> {
  try {
    const trust = await refreshIndexIfUntrusted(
      c.path,
      join(c.gitDir, "index"),
      await commonDirOf(c.gitDir),
      signal,
    );
    return trust.kind === "refreshed" ? trust.publish : null;
  } catch (err) {
    // Reaped since the caller listed it: no index to keep.
    if (!(await exists(c.path))) return null;
    throw err;
  }
}

/** The repo's common dir, as a linked worktree's git dir names it. */
async function commonDirOf(gitDir: string): Promise<string> {
  try {
    return resolve(
      gitDir,
      (await readFile(join(gitDir, "commondir"), "utf8")).trim(),
    );
  } catch (err) {
    // The main worktree's git dir is the common one.
    if ((err as NodeJS.ErrnoException).code === "ENOENT") return gitDir;
    throw err;
  }
}

/** One line for a log. */
export function describeFsmonitorReconcile(r: FsmonitorReconcile): string {
  const names = (paths: string[]) =>
    paths.map((p) => p.slice(p.lastIndexOf("/") + 1)).join(", ");
  return [
    `${r.on} on`,
    `started ${r.started.length}${r.started.length ? ` (${names(r.started)})` : ""}`,
    `token renewed ${r.renewed.length}${r.renewed.length ? ` (${names(r.renewed)})` : ""}`,
    `index refreshed ${r.refreshed.length}${r.refreshed.length ? ` (${names(r.refreshed)})` : ""}`,
    ...(r.unrefreshed.length
      ? [
          `index still untrusted ${r.unrefreshed.length} (${r.unrefreshed.map((u) => `${names([u.path])}: ${u.why}`).join(", ")})`,
        ]
      : []),
    ...(r.indexUnasked
      ? [`index left to the next pass ${r.indexUnasked}`]
      : []),
    `stopped ${r.stopped.length}${r.stopped.length ? ` (${names(r.stopped)})` : ""}`,
    `orphans signalled ${r.orphans.length}`,
    `failures ${r.failures.length}`,
  ].join("; ");
}
