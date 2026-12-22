import type { WritePlace } from "@plugins/infra/plugins/launcher/plugins/agent-write-places/core";

// The CLI's `sandbox` settings for one launch, from the launch's one write
// list. Keys and behaviour measured on macOS with Claude Code 2.1.345
// (task-1797771379-mliv6b; research/2026-12-19-global-agent-output-location.md,
// Part 0).

/**
 * The one command run outside the sandbox, in a workspace that lands by push
 * (a worktree): it fast-forwards the main checkout and talks to the remote,
 * and allowing the main checkout would allow every worktree. Matched by the
 * CLI on the exact shape of the call: only `./equin push …` as the WHOLE Bash
 * call runs outside — behind `cd … &&`, with a `$(…)`, a redirection or a
 * full path it stays inside, and fails. No other workspace gets it: a
 * registered repository lands through the `land` tool, and a file named
 * `equin` in its checkout would run outside.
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

/**
 * Every switch that weakens the sandbox, set to its strict value. The
 * launch's settings outrank the user's own settings file for a single value,
 * so set here none of them can be turned on from `~/.claude/settings.json` —
 * which every session loads and re-reads live. Left unset, the user file's
 * value applies: measured with Claude Code 2.1.345 (task-1797786288-aqkydx),
 * `sandbox.filesystem.disabled: true` written there mid-session let the
 * session's next command write anywhere, and no longer once `false` is set
 * here. The others are set on the same rule (accepted by 2.1.345, each one's
 * effect not measured). `enabled` and `allowUnsandboxedCommands` are set
 * below: the user file's values for them were measured to change nothing.
 *
 * Not closable this way: the lists. Claude Code ADDS the user file's
 * `filesystem.allowWrite` and `excludedCommands` to the launch's (measured:
 * both widen a session). Those are the user's to write; an agent cannot,
 * because nothing of `~/.claude` is on its write list (agent-write-places)
 * nor open to its Write/Edit tools (`main-edits`). The settings files of
 * the checkout itself, which an agent can edit, add nothing: measured, their
 * `sandbox` lists and `filesystem.disabled` are dropped under
 * `allowUnsandboxedCommands: false` (their `env` is read).
 */
const STRICT_SWITCHES = {
  enableWeakerNestedSandbox: false,
  enableWeakerNetworkIsolation: false,
  allowAppleEvents: false,
  allowNestedUserNamespaces: false,
  allowNewRepositories: false,
} as const;

/**
 * macOS spells `/tmp` and `/var` as links into `/private`; the profile
 * matches real paths, a command names either.
 */
function spellings(path: string): string[] {
  if (path === "/tmp") return ["/tmp", "/private/tmp"];
  if (path.startsWith("/private/var/"))
    return [path, path.slice("/private".length)];
  // A folder the user declared as they type it (`/var/tmp/x`).
  return path.startsWith("/var/") ? [path, `/private${path}`] : [path];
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
 * - never written, whatever the list holds: the record of the folders the user
 *   granted (`at.denied`) — an agent granted `~/Library` could otherwise
 *   grant itself more;
 * - Unix sockets: the same places (Postgres and PgBouncer in the data root,
 *   git's fsmonitor socket in the git dir) plus the per-user temp dir;
 * - localhost: listen and connect (the gateway, a test's own server). Other
 *   hosts go through the sandbox's proxy, allowed by the bypass permission
 *   mode agents run in;
 * - Mach lookups: the file events service ({@link MACH_LOOKUPS});
 * - nothing weaker from the user's settings file ({@link STRICT_SWITCHES}).
 */
export function agentSandboxSettings(
  places: readonly WritePlace[],
  at: {
    /** The workspace lands by `./equin push` (a worktree): {@link SANDBOX_EXCLUDED_COMMANDS} run outside. */
    pushOutside: boolean;
    /** Never written, whatever `places` holds: the granted folders' record, by every spelling (`folderGrantsPlaces`). */
    denied: readonly string[];
  },
): Record<string, unknown> {
  const allowWrite = places.flatMap((p) => spellings(p.path));
  return {
    enabled: true,
    failIfUnavailable: true,
    autoAllowBashIfSandboxed: true,
    allowUnsandboxedCommands: false,
    ...STRICT_SWITCHES,
    excludedCommands: at.pushOutside ? [...SANDBOX_EXCLUDED_COMMANDS] : [],
    filesystem: {
      allowWrite,
      denyWrite: [...at.denied],
      disabled: false,
    },
    network: {
      allowLocalBinding: true,
      allowAllUnixSockets: false,
      allowUnixSockets: [...allowWrite, ...SOCKET_ONLY_PLACES],
      allowMachLookup: [...MACH_LOOKUPS],
    },
  };
}
