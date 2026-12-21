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
 * macOS only. Elsewhere `false`: the Agent Bash sandbox does not run there (a
 * launch with the switch on is refused), and Linux has no one call that says
 * "confined" (a bubblewrap namespace looks like any container).
 */
export function insideOsSandbox(): boolean {
  if (cached !== null) return cached;
  if (process.platform !== "darwin") return (cached = false);
  const { symbols, close } = dlopen("libc.dylib", {
    sandbox_check: { args: ["i32", "ptr", "i32"], returns: "i32" },
  });
  try {
    const answer = symbols.sandbox_check(process.pid, null, 0);
    if (answer !== 0 && answer !== 1)
      throw new Error(
        `[os-sandbox] sandbox_check answered ${answer}, neither 0 nor 1`,
      );
    return (cached = answer === 1);
  } finally {
    close();
  }
}
