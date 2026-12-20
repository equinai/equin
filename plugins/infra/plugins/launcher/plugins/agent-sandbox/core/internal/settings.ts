import type { WritePlace } from "@plugins/infra/plugins/launcher/plugins/agent-write-places/core";

// The CLI's `sandbox` settings for one launch, from the launch's one write
// list. Keys and behaviour measured on macOS with Claude Code 2.1.345
// (task-1797771379-mliv6b; research/2026-12-19-global-agent-output-location.md,
// Part 0).

/**
 * The one command run outside the sandbox: it fast-forwards the main checkout
 * and talks to the remote, and allowing the main checkout would allow every
 * worktree. Matched by the CLI on the exact shape of the call: only
 * `./equin push …` as the WHOLE Bash call runs outside — behind `cd … &&`,
 * with a `$(…)`, a redirection or a full path it stays inside, and fails.
 */
export const SANDBOX_EXCLUDED_COMMANDS: readonly string[] = ["./equin push *"];

/**
 * Where sockets a command must reach live, beyond the write list: the
 * per-user temp dir (the agent browser's socket, which `--attach` dials).
 */
const SOCKET_ONLY_PLACES: readonly string[] = [
  "/var/folders",
  "/private/var/folders",
];

/**
 * Mach services a command must look up, beyond the profile's own: the file
 * events service. Without it no FSEvents stream starts inside ("Error
 * starting FSEvents stream"), which fails every `./equin test` at its
 * temp-dir watch and every file-watcher suite (measured 2026-12-20; a lookup
 * only — it reads file events, it opens no write).
 */
const MACH_LOOKUPS: readonly string[] = ["com.apple.FSEvents"];

/** macOS spells `/tmp` as a link to `/private/tmp`; the profile matches real paths. */
function spellings(path: string): string[] {
  return path === "/tmp" ? ["/tmp", "/private/tmp"] : [path];
}

/** Where the sandbox can run. */
export type AgentSandboxSupport =
  { supported: true } | { supported: false; reason: string };

/**
 * macOS only. On Linux (bubblewrap) each command gets its own loopback, so
 * the gateway on localhost is unreachable from inside and no setting opens it
 * (Claude Code's docs, not measured): build, test and check could not run.
 */
export function agentSandboxSupport(platform: string): AgentSandboxSupport {
  return platform === "darwin"
    ? { supported: true }
    : {
        supported: false,
        reason: `the Agent Bash sandbox runs on macOS only (this is ${platform}): on Linux a sandboxed command cannot reach the gateway on localhost, so build, test and check would fail inside. Turn it off in Settings → Config → Agent Bash sandbox.`,
      };
}

/** Whether one agent start is sandboxed by the switch. */
export type AgentSandboxDecision =
  { kind: "off" } | { kind: "on" } | { kind: "refused"; reason: string };

/**
 * The switch's decision for one start: `off` unless the launch's workspace
 * lets the switch decide (`bySwitch`), the launch brings no `sandbox` of its
 * own (`ownSandbox`: a scratch profile's) and the switch is on; then `on`, or
 * `refused` where the sandbox cannot run — never a quiet unsandboxed start
 * behind a switch that says on.
 */
export function agentSandboxDecision(at: {
  bySwitch: boolean;
  ownSandbox: boolean;
  enabled: boolean;
  platform: string;
}): AgentSandboxDecision {
  if (!at.bySwitch || at.ownSandbox || !at.enabled) return { kind: "off" };
  const support = agentSandboxSupport(at.platform);
  return support.supported
    ? { kind: "on" }
    : { kind: "refused", reason: support.reason };
}

/**
 * The `sandbox` settings object of a launch whose agent may write `places`:
 *
 * - no way out: `allowUnsandboxedCommands: false` makes the
 *   `dangerouslyDisableSandbox` parameter ignored, and repository settings
 *   that would widen the list are dropped; the session refuses to start when
 *   the sandbox cannot (`failIfUnavailable`), never a silent unsandboxed shell;
 * - writes: the list, every place of it (`files` and `tools`: a build or a
 *   commit writes the data root, the git dir and caches);
 * - Unix sockets: the same places (Postgres and PgBouncer in the data root,
 *   git's fsmonitor socket in the git dir) plus the per-user temp dir;
 * - localhost: listen and connect (the gateway, a test's own server). Other
 *   hosts go through the sandbox's proxy, allowed by the bypass permission
 *   mode agents run in;
 * - Mach lookups: the file events service ({@link MACH_LOOKUPS}).
 */
export function agentSandboxSettings(
  places: readonly WritePlace[],
): Record<string, unknown> {
  const allowWrite = places.flatMap((p) => spellings(p.path));
  return {
    enabled: true,
    failIfUnavailable: true,
    autoAllowBashIfSandboxed: true,
    allowUnsandboxedCommands: false,
    excludedCommands: [...SANDBOX_EXCLUDED_COMMANDS],
    filesystem: { allowWrite },
    network: {
      allowLocalBinding: true,
      allowUnixSockets: [...allowWrite, ...SOCKET_ONLY_PLACES],
      allowMachLookup: [...MACH_LOOKUPS],
    },
  };
}
