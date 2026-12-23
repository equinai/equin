import { dlopen } from "bun:ffi";

let cached: boolean | null = null;

/**
 * Whether a Seatbelt profile confines this process — asked of the kernel
 * (`sandbox_check(getpid(), NULL, 0)`, libsystem_sandbox: 1 when sandboxed),
 * never read from an environment variable a spawner may drop or forge. True
 * inside Claude Code's Bash sandbox (the Agent Bash sandbox,
 * `infra/launcher/agent-sandbox`) and for everything started there: a
 * sandbox is inherited and cannot be left, so the answer holds for the
 * process's whole life and is read once.
 *
 * macOS only. Elsewhere `false`: the Agent Bash sandbox does not run
 * there, and Linux has no one call that says
 * "confined" (a bubblewrap namespace looks like any container).
 */
export function insideOsSandbox(): boolean {
  if (cached !== null) return cached;
  if (process.platform !== "darwin") return (cached = false);
  return (cached = check(process.pid));
}

/**
 * Whether `pid` is a running process that no Seatbelt profile confines — from
 * inside a sandbox, one whose every read is refused. Asking this is neither
 * refused nor logged by the kernel, unlike those reads (measured 2026-12-23:
 * 115 pids, 0 records; their argv, 230). False for a confined process and for
 * a pid that names nothing, which the kernel answers alike. macOS only;
 * elsewhere `true`: nothing confines there, as `insideOsSandbox` has it.
 */
export function runsOutsideOsSandbox(pid: number): boolean {
  return process.platform !== "darwin" || !check(pid);
}

let sandboxCheck: ((pid: number) => number) | null = null;
function check(pid: number): boolean {
  if (sandboxCheck === null) {
    const { symbols } = dlopen("libc.dylib", {
      sandbox_check: { args: ["i32", "ptr", "i32"], returns: "i32" },
    });
    sandboxCheck = (p) => symbols.sandbox_check(p, null, 0);
  }
  const answer = sandboxCheck(pid);
  if (answer !== 0 && answer !== 1)
    throw new Error(
      `[os-sandbox] sandbox_check(${pid}) answered ${answer}, neither 0 nor 1`,
    );
  return answer === 1;
}
