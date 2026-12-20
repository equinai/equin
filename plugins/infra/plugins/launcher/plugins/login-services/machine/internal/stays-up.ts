import { isProcessAlive } from "@plugins/packages/plugins/process-alive/core";
import type { LoginService, LoginServiceState } from "./login-service";

/**
 * How long a started login service must keep the SAME process running before
 * `./equin start` says it is on. A program that cannot start on this machine
 * (the menu-bar helper whose GTK cannot open a display: WSLg, 2026-12-15)
 * dies within a second of every launch; the manager relaunches it every 10 s
 * (`RestartSec` / `ThrottleInterval`) — launchd for ever, systemd five times
 * — and each relaunch looks "started" again. Shorter than that relaunch
 * interval, so a process that died is seen gone or replaced, never mistaken
 * for one that stayed.
 */
export const SERVICE_SETTLE_MS = 5_000;

/** Whether a started service stayed up through {@link SERVICE_SETTLE_MS}. */
export type StaysUp =
  /** `pid` null: a periodic service, held between its runs. */
  | { kind: "up"; pid: number | null }
  | {
      kind: "stopped";
      /** The pid `start` saw it run as (null: it was not running even then). */
      pid: number | null;
      /** What the manager holds for it now: relaunching it, or given up on. */
      now: LoginServiceState;
    };

/**
 * Whether `service`, seen running as `pid` at `sinceMs` (`performance.now()`),
 * is still that process {@link SERVICE_SETTLE_MS} later.
 *
 * No flaw: neither manager says whether a program survived its own start-up
 * — a job is "started" once its process exists (launchd has no readiness
 * signal at all; systemd's `Type=notify` needs every program to speak
 * sd_notify), and a process exit has no event a non-parent can wait on. So
 * this is ONE read after a fixed window, not a watch: the same process still
 * there is the proof it started; gone, or replaced by a relaunch, is a
 * program that stopped by itself.
 */
export async function staysUp(
  service: LoginService,
  pid: number | null,
  sinceMs: number,
  windowMs: number = SERVICE_SETTLE_MS,
): Promise<StaysUp> {
  if (pid === null) return { kind: "stopped", pid, now: await service.state() };
  const left = sinceMs + windowMs - performance.now();
  if (left > 0) await Bun.sleep(left);
  const now = await service.state();
  return judgeStaysUp(pid, now, isProcessAlive(pid));
}

/** The judgment alone, pure: what the manager holds now against the pid seen. */
export function judgeStaysUp(
  pid: number,
  now: LoginServiceState,
  alive: boolean,
): StaysUp {
  if (now.kind === "loaded" && now.pid === pid && alive)
    return { kind: "up", pid };
  return { kind: "stopped", pid, now };
}

/** The raw facts of a stopped service, for a notice's evidence. */
export function stoppedFacts(
  service: LoginService,
  stopped: Extract<StaysUp, { kind: "stopped" }>,
): string[] {
  const { now } = stopped;
  return [
    `${service.id.label} under ${service.manager}: ${
      stopped.pid === null ? "not running" : `PID ${stopped.pid} exited`
    } within ${SERVICE_SETTLE_MS / 1000} s of starting`,
    now.kind === "loaded"
      ? `now: loaded, ${now.pid === null ? "waiting to relaunch" : `relaunched as PID ${now.pid}`}, last exit ${now.lastExit ?? "unknown"}`
      : `now: not running and not relaunching (${service.manager} gave up on it, or it exited cleanly)`,
  ];
}
