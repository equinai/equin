import {
  asAppPath,
  type AppPath,
} from "@plugins/infra/plugins/host-fs/plugins/user-path/core";
import { mkdir, writeFile } from "node:fs/promises";
import { exists, readFile } from "@plugins/packages/plugins/timed-fs/core";
import { dirname } from "node:path";
import {
  holdDep,
  type DepSource,
  type Ready,
} from "@plugins/infra/plugins/deps/deps";
import {
  loginServiceHolder,
  loginServiceId,
  loginServiceJob,
  referredLabels,
  type LoginServiceDeclaration,
} from "./define";
import type { LoginService, LoginServiceManager } from "./login-service";
import { installServiceExecutable, type MacosAppHost } from "./macos-app";
import { SERVICE_STOP_WAIT_MS } from "../../core";
import { awaitProcessGone } from "./process";
import {
  SERVICE_SETTLE_MS,
  staysUp,
  stoppedFacts,
  type StaysUp,
} from "./stays-up";

/**
 * How far a reconcile may go with a declared service:
 *
 * - `start` — `./equin start`: load it when it is not running, reload it when
 *   its job changed.
 * - `force` — `./equin start --force`: always (re)load it.
 * - `follow` — main's boot: only a service that is registered AND loaded is
 *   reloaded, and only when its job changed. Registered but not loaded (a
 *   `stop`) gets its definition rewritten, never loaded — it comes up on the
 *   next login with main's binary. Unregistered (never `start`ed, or
 *   `stop --disable`) is not touched: `start` is the opt-in.
 */
export type ReconcilePolicy = "start" | "force" | "follow";

export type ReconcileOutcome =
  /** No definition, under `follow`: nothing held, written or loaded. */
  | { kind: "unregistered" }
  /** The definition already named this job and nothing asked for a reload. */
  | { kind: "unchanged"; pid: number | null }
  /** The definition was updated but not loaded (`follow`, service stopped). */
  | { kind: "rewritten"; path: string }
  /**
   * Loaded, and still the same process a settle window later
   * (`SERVICE_SETTLE_MS`) — `reloaded` when a running generation was unloaded
   * first. `pid` is null for a periodic service between its runs, and for a
   * `graphical` one loaded outside a desktop session (it starts at the next
   * login: `LoginService.load`).
   */
  | { kind: "started"; pid: number | null; path: string; reloaded: boolean }
  /**
   * It stopped by itself within the settle window of being (re)started — or,
   * under `start`, of being found running — so it was turned off and its
   * definition removed: left loaded, its manager would relaunch it every 10 s
   * (launchd for ever, systemd five times) with nobody told. Off, it no
   * longer follows main either, until a `start` adds it again.
   */
  | {
      kind: "stopped";
      stays: Extract<StaysUp, { kind: "stopped" }>;
      /** `reloaded`: a running generation was swapped for the one that died; null: nothing was (re)loaded (`start` found it running). */
      reloaded: boolean | null;
      /** The manager's facts (`stoppedFacts`): pid, state now, last exit. */
      facts: string[];
      /** The last lines it printed (its stdio log), raw. */
      output: string[];
    };

/** What a reconcile works with besides the manager: the macOS app and its log. */
export interface ReconcileHost {
  host: MacosAppHost;
  log: (line: string) => void;
  /**
   * The settle window, in ms. Tests only (a fake service needs no 5 s); every
   * real caller leaves it at `SERVICE_SETTLE_MS`.
   */
  settleMs?: number;
}

/** What a reconcile did, and the service it did it to (as bound by the manager). */
export interface Reconciled {
  service: LoginService;
  outcome: ReconcileOutcome;
  /** Where the job's output goes (null: `unregistered`, no job rendered) — a stopped service's evidence. */
  stdioLog: AppPath | null;
}

/**
 * Bring one declared login service to `ready`'s job under `policy`: bind it
 * and every service it refers to under `manager`, hold the dependency (off
 * macOS the job names its binary by path long after main moves on), install
 * its executable into the equin app (macOS), write the job, and (re)load it
 * when the policy says so. The one per-service body shared by `./equin start`
 * and main's boot (`follow-main.ts`), so the two cannot disagree on what
 * "changed" means, on the unload → gone → load order, or on which labels the
 * job names.
 *
 * **Started is not up**: every outcome that says the service runs was checked
 * to still be the same process a settle window after it was seen running
 * (`staysUp`) — under every policy, so main's automatic reload after a build
 * cannot skip it. One that stopped is turned off here (`stopped`); the caller
 * says so (`start`: an installer notice; main: a report).
 */
export async function reconcileLoginService<S extends DepSource>(
  manager: LoginServiceManager,
  decl: LoginServiceDeclaration<S>,
  ready: Ready<S>,
  policy: ReconcilePolicy,
  app: ReconcileHost,
): Promise<Reconciled> {
  const service = await manager.service(loginServiceId(decl));
  return {
    service,
    ...(await reconcileBound(manager, service, decl, ready, policy, app)),
  };
}

async function reconcileBound<S extends DepSource>(
  manager: LoginServiceManager,
  service: LoginService,
  decl: LoginServiceDeclaration<S>,
  ready: Ready<S>,
  policy: ReconcilePolicy,
  app: ReconcileHost,
): Promise<Omit<Reconciled, "service">> {
  // Decided before holding or writing anything: following main must never
  // register a service the user did not `start`.
  if (policy === "follow" && !(await exists(service.definitionPath())))
    return { outcome: { kind: "unregistered" }, stdioLog: null };

  await holdDep(ready, loginServiceHolder(decl));
  const before = await service.state();
  // Swapped in under a running generation, which keeps its own executable
  // until the reload below (measured: its grants hold meanwhile).
  const executable = await installServiceExecutable(
    app.host,
    decl.executable,
    decl.executable.build(ready),
    app.log,
  );
  const job = loginServiceJob(
    decl,
    ready,
    executable,
    await referredLabels(manager, decl),
    await app.host.signer(),
  );
  const written = await service.write(job);
  const done = (outcome: ReconcileOutcome) => ({
    outcome,
    stdioLog: job.stdioLog,
  });
  const runningPid = before.kind === "loaded" ? before.pid : null;
  // An always-running service runs while it has a pid; a periodic one while
  // the manager holds it (it has a pid only mid-run).
  const running =
    service.id.schedule === undefined
      ? runningPid !== null
      : before.kind === "loaded";

  if (policy === "follow") {
    if (before.kind !== "loaded")
      return done(
        written.changed
          ? { kind: "rewritten", path: written.path }
          : { kind: "unchanged", pid: null },
      );
    if (!written.changed) return done({ kind: "unchanged", pid: runningPid });
  } else if (policy === "start" && running && !written.changed) {
    // `start` says it is on: it must be, not merely loaded and relaunching.
    return done(
      await settle(
        service,
        runningPid,
        performance.now(),
        { kind: "unchanged", pid: runningPid },
        null,
        job.stdioLog,
        app,
      ),
    );
  }

  // The manager appends; truncate so the log holds this start's output. Its
  // folder may not exist yet (a declaration's first start), and neither
  // launchd nor systemd creates it — the job would fail to spawn.
  const truncateLog = async () => {
    await mkdir(asAppPath(dirname(job.stdioLog)), { recursive: true });
    await writeFile(job.stdioLog, "");
  };
  // Neither manager re-reads a loaded job: a rewritten one takes effect only
  // through a reload.
  let pid: number | null;
  if (before.kind === "loaded") {
    pid = await reloadService(service, runningPid, truncateLog);
  } else {
    await truncateLog();
    pid = await service.load();
  }
  const reloaded = before.kind === "loaded";
  return done(
    await settle(
      service,
      pid,
      performance.now(),
      { kind: "started", pid, path: written.path, reloaded },
      reloaded,
      job.stdioLog,
      app,
    ),
  );
}

/**
 * `up` when `service`, seen running as `pid` at `sinceMs`, is still that
 * process a settle window later; otherwise it is turned off — unloaded (one
 * systemd gave up on is no longer loaded, and launchd's bootout of a job it
 * does not hold fails) and its definition removed — and answered `stopped`.
 * A periodic service has no process to watch (each run exits by itself): held
 * is on. A `graphical` one loaded with no process waits for the next desktop
 * session (`LoginService.load`).
 */
async function settle(
  service: LoginService,
  pid: number | null,
  sinceMs: number,
  up: ReconcileOutcome,
  reloaded: boolean | null,
  stdioLog: AppPath,
  app: ReconcileHost,
): Promise<ReconcileOutcome> {
  if (service.id.schedule !== undefined) return up;
  if (pid === null && service.id.session === "graphical" && reloaded !== null)
    return up;
  app.log(
    `checking it is still PID ${pid ?? "none"} in ${(app.settleMs ?? SERVICE_SETTLE_MS) / 1000} s`,
  );
  const stays = await staysUp(service, pid, sinceMs, app.settleMs);
  if (stays.kind === "up") return up;
  if ((await service.state()).kind === "loaded") await service.unload();
  await service.remove();
  const facts = stoppedFacts(service, stays);
  app.log(
    `stopped right after starting; turned off and removed: ${facts.join("; ")}`,
  );
  return {
    kind: "stopped",
    stays,
    reloaded,
    facts,
    output: await outputTail(stdioLog),
  };
}

/**
 * Take a declared service off this machine: stopped, its process gone, its
 * definition removed. Whether there was anything to take off.
 */
export async function turnOffLoginService(
  manager: LoginServiceManager,
  decl: LoginServiceDeclaration,
): Promise<boolean> {
  const service = await manager.service(loginServiceId(decl));
  const state = await service.state();
  if (state.kind === "loaded") {
    await service.unload();
    if (state.pid !== null) await awaitProcessGone(state.pid);
  }
  return (await service.remove()) || state.kind === "loaded";
}

/** The last non-empty lines a service printed — empty when it printed nothing. */
async function outputTail(stdioLog: AppPath): Promise<string[]> {
  const text = await readFile(stdioLog, "utf8").catch((err: unknown) => {
    if ((err as NodeJS.ErrnoException).code === "ENOENT") return "";
    throw err;
  });
  return text
    .split("\n")
    .filter((l) => l.trim() !== "")
    .slice(-20);
}

/**
 * Swap a loaded service for its written job: unload it, wait for the running
 * generation (`runningPid`) to be gone, run `beforeLoad` (skipped when the wait
 * gave up), load. The one reload
 * body — `reconcileLoginService` and the gateway's `./equin start --force`
 * both go through it.
 *
 * **Once `unload` has run, the load is always attempted.** The unload has
 * already taken the service down, so a reload that stops there leaves the
 * machine without it — for the gateway, without every backend and every tab
 * (2026-11-08: the wait gave up, the command aborted, no gateway for minutes).
 * So a wait that gives up does not skip the load; it is reported with it:
 *
 * - The load succeeds → the old process is gone after all: the manager runs
 *   one instance of a job and refuses to load it while the old one is still
 *   being stopped (launchd's bootstrap fails with EIO), so a load that went
 *   through is itself the proof. No overlap of generations is possible.
 * - The load fails → both errors are thrown together: the old process
 *   survived its manager's SIGKILL (a process stuck in the kernel) and the
 *   manager will not start a second one. Nothing here can fix that; it is
 *   said, not hidden.
 *
 * Resolves with the loaded pid ({@link LoginService.load}). `stopWaitMs`
 * bounds the wait (default: past the manager's own kill).
 */
export async function reloadService(
  service: LoginService,
  runningPid: number | null,
  beforeLoad: () => Promise<void> | void,
  stopWaitMs: number = SERVICE_STOP_WAIT_MS,
): Promise<number | null> {
  await service.unload();
  let notGone: unknown = null;
  if (runningPid !== null) {
    try {
      await awaitProcessGone(runningPid, stopWaitMs);
    } catch (err) {
      notGone = err;
    }
  }
  // A process that outlived its stop keeps its output: beforeLoad truncates
  // the stdio log, which is then the one record of what it was stuck in.
  if (notGone === null) await beforeLoad();
  try {
    return await service.load();
  } catch (loadErr) {
    if (notGone === null) throw loadErr;
    throw new AggregateError(
      [notGone, loadErr],
      `${service.id.label}: the old process (PID ${runningPid}) outlived its stop and ${service.manager} would not load the new one: ${String(loadErr)}`,
    );
  }
}
