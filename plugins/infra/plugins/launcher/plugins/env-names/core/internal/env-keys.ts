// The app's own environment variables, declared by KEY.
//
// Every variable the app reads or sets is one of two kinds — an installation
// setting the runtime tree must inherit (forwarded), or somebody's own state it
// must never inherit (withheld); `runtime-env.ts` says why the split exists and
// how the gateway enforces it.
//
// A key's one name is `EQUIN_<key>` (`envName`). Code spells only the key
// (`env.ts`): an undeclared one is a type error, and `launcher:env-names`
// rejects a full name in TypeScript code.
//
// Design: research/2026-10-25-global-equin-env-vars.md,
// research/2026-10-28-global-equin-env-vars-drop-legacy.md

import { PRODUCT_NAME } from "@plugins/framework/plugins/product-name/core";

/**
 * Installation settings that must reach the runtime, each with the reason it
 * travels and who reads it there. Most are set by the release launcher
 * (`launcher/bin/launch.ts`) to point the runtime at the bundle's vendored
 * files; the rest are operator knobs an installation may set once.
 */
export const RUNTIME_FORWARDED_ENV = {
  DIR: "the data root every path derives from; a release and a preview re-root their whole install with it (paths/core dataRoot(), gateway/main.go flag defaults)",
  SOCKETS_DIR:
    "short /tmp dir for backend sockets when the data root is too deep for the AF_UNIX cap; the launcher passes it as -sockets-dir and gateway/main.go reads it as that flag's default",
  RELEASE:
    "marks a compiled release, so its single backend takes the host-singleton work (paths/core isRelease())",
  PG_BIN_DIR:
    "vendored Postgres binaries for the supervised start script (database/embedded/scripts/start.ts)",
  PG_PREV_BIN_DIR:
    "vendored server binaries of the previous Postgres major, for the supervised start script on a cluster not upgraded yet (database/embedded/scripts/start.ts) and the release boot's major upgrade (infra/launcher bin/launch.ts)",
  PGBOUNCER_BIN:
    "vendored PgBouncer binary for the supervised start script (database/pgbouncer/scripts/start.ts)",
  PG_PORT:
    "the embedded cluster's port, which a preview moves off the default (database/embedded/shared/internal/paths.ts, database/pgbouncer/scripts/start.ts)",
  PG_SOCKET_DIR:
    "short /tmp dir for the Postgres / PgBouncer sockets under a deep release root (database/embedded/shared/internal/paths.ts, database/pgbouncer/shared/internal/paths.ts)",
  PROFILING:
    "operator kill-switch for the runtime profiler (infra/runtime-profiler/core recorder.ts)",
  NO_SPAWN_PRIORITY:
    "operator escape hatch that turns off darwinbg demotion of background work (packages/spawn-priority background.ts)",
  NO_SIGNAL_ORIGIN:
    "operator escape hatch that turns off the native signal-origin tap (packages/signal-origin signal-origin.ts)",
  NO_SPAWN_DISCLAIM:
    "operator escape hatch that runs agents' claude without the disclaim-exec helper; read by the backend that resolves it (packages/spawn-disclaim disclaim-argv.ts)",
  HEAVY_READ_LOCAL_CONCURRENCY:
    "operator tuning for the per-backend heavy-read gate (infra/host/host-read-pool pool.ts)",
  CODESIGN_IDENTITY:
    "operator-set keychain identity the gateway is code-signed with; a backend's deps.install job can build (and so sign) the gateway too, and must use the same signer as `./equin start` (infra/codesign identity.ts)",
} as const satisfies Record<string, string>;

/**
 * Name PREFIXES that travel: every variable starting with one is forwarded.
 * Passed to the gateway as `<prefix>*`.
 */
export const RUNTIME_FORWARDED_PREFIXES = {
  AUTH_:
    "operator-set OAuth client credentials, EQUIN_AUTH_<PROVIDER>_CLIENT_ID / _CLIENT_SECRET, read by central (auth/google, auth/notion central descriptor.ts)",
} as const satisfies Record<string, string>;

/**
 * Names that exist in the code but must NEVER be inherited by the runtime tree,
 * each with who delivers it instead. A backend that inherited one of these
 * would act as whichever process happened to start the gateway.
 */
export const RUNTIME_WITHHELD_ENV = {
  INSTALL_DRY_RUN_PACE:
    "seconds between the lines of `install.sh --dry-run` (installer), set by `./equin installer window` for that one run",
  INSTALL_DRY_RUN_FAIL:
    "the step `install.sh --dry-run` fails once (installer), set by `./equin installer window --fail` and the stream test for that one run",
  INSTALL_DRY_RUN_OPTIONAL:
    "the step `install.sh --dry-run` treats as optional, so a pause on it offers Skip (installer), set by the stream test for that one run",
  INSTALL_DRY_RUN_VIEW_EXIT:
    "the step at whose start `install.sh --dry-run`'s terminal view exits (installer), set by the stream test to prove a view that dies stops the install loudly",
  INSTALL_DRY_RUN_NOTICE:
    "makes `install.sh --dry-run`'s start step report a part left out (the login services macOS refused), as `./equin start` does (installer), set by the stream test and `./equin installer window` for that one run",
  INSTALL_SYS_ROOT:
    "the root install.sh reads the system's own state under (/proc, /run, /etc/wsl.conf, /mnt — how it tells Windows' WSL and its version), set by the stream test to a stand-in tree that fakes WSL for that one run",
  INSTALL_STALL_S:
    "seconds without output or progress before install.sh's watchdog says a step is stuck (installer; default 10 minutes, or 3 × the step's median), set by the stream test to reproduce a stall",
  INSTALLER_ASKPASS:
    "the installer window's password socket (installer/window askpass.rs), set by the window for its install so sudo's askpass reaches it",
  INSTALLER_BIN:
    "the installer window's own binary (installer/window), set by the window for its install: install.sh's askpass wrapper runs it as `--askpass`",
  RELEASES_URL:
    "where install.sh's stage 0 and the installer window's self-bootstrap download releases from (installer/release-assets; default the canonical repo's GitHub Releases), set by the stage-0 test to a local server for that one run",
  INSTALL_EVENTS:
    "the FIFO an install's events go to (installer), set by install.sh for the `./equin` commands it runs as steps, which report their sub-steps, progress and waits through it (installer/cli emitInstallEvent)",
  INSTALL_STEP:
    "the install step a command runs as (installer: tools, start, build…), set by install.sh beside INSTALL_EVENTS so what the command reports is filed under that step",
  INSTALL_DIAGNOSIS:
    "the file a command run as an install step writes its own diagnosis of a failure to (installer: title, text, whether it is optional and which parts a Skip leaves out), set by install.sh beside INSTALL_EVENTS and read by its pause when the step fails",
  INSTALL_INTERNAL_ARGS:
    "the install's internal arguments (--release, --checkout, --attach, --mode, --since, one per line), set by install.sh for the next install.sh it starts (stage 0 → a release's script, an install → the checkout's) so they stay off the command line a terminal shows in its title; read and unset at that script's start",
  INSTALL_LEFT_OUT:
    "the optional parts (login service ids, comma-separated) the person chose to Skip during an install, set by install.sh for the start step so `./equin start` runs without them",
  INSTALLER_PAGE:
    "the bundled installer page the installer window's crate compiles in (installer/window rust/build.rs), set by its dependency build for that one cargo run",
  PEAK_FOOTPRINT_REPORT:
    "the file one bun script child writes its peak physical footprint to at exit; set by infra/spawn for that one child (peakFootprint: \"report\") and removed by the child's preload (packages/proc-rusage bin/peak-footprint-preload.ts), never a backend's",
  PEAK_FOOTPRINT_BASE_BUN_OPTIONS:
    "the BUN_OPTIONS a peak-footprint child had before infra/spawn added its preload, restored by the preload for the child's own children (packages/proc-rusage)",
  CONVERSATION_ID:
    "agent-session identity; the agent launcher delivers it into that agent's own process environment, where the commit hook and op-log read it",
  DATA_ROOT_LAYOUT:
    "the home data root's layout (current | current-legacy-link | legacy), decided from the disk once at the root of each process tree and inherited by its descendants (paths/data-root-layout dataRootLayout); the gateway decides its own and sets it for every child (gateway/dataroot.go), so a starter's value never reaches it",
  DATA_DIR_MOVES:
    "where each declared data-dir move (movedFrom) stands on the data root, settled by a backend's boot before it listens and inherited by its workers and children (paths/core settleDataDirMoves); each backend settles its own, so a starter's value never reaches it",
  TOOL_USE_ID:
    "the Bash tool call an e2e script was launched by; a PreToolUse guard exports it into that one command, never a backend's",
  AGENT_BROWSER_MARK:
    "the agent mark (request-origin agentBrowserMark: headers + page-mark init script, as JSON) every browser context a Playwright in one agent's process tree creates is stamped with, by the repo's playwright-core patch (patches/playwright-core@*.patch); delivered into that agent's own process environment by the agent launcher, so an agent script that launches its own browser is never read as the user",
  PARENT_URL:
    "the origin (namespaceUrl) an agent's MCP client and hooks dial back to; delivered into that agent's own process environment by the agent launcher. Inside the Agent Bash sandbox the sealed test environment passes it on by name (framework/cli/test sealed-env.ts): a suite's browser is asked of that backend (agent-sandbox/outside-browser)",
  PARENT_HOST:
    "TEMPORARY, two readers: (1) a checkout branched before EQUIN_PARENT_URL (dfa921078f, 2026-10-31) whose .mcp.json builds its MCP host from EQUIN_PARENT_HOST — the launcher still delivers it, as the host LABEL (namespaceLabel); (2) the stop-gate and compaction-context hooks' fallback for an agent launched before EQUIN_PARENT_URL. Delete it, the launcher's value and the hooks' fallback once no checkout's .mcp.json names it and no running agent lacks EQUIN_PARENT_URL (rename track, Step 9)",
  GUARDS_ROOT:
    "the checkout one agent's policy hooks run their guards from (guards/agent-policy); delivered into that agent's own process environment by the agent launcher",
  WORKSPACE_ROOT:
    "the workspace one agent runs in, its write guards' boundary (guards/agent-policy); delivered into that agent's own process environment by the agent launcher",
  BOOT_SESSION:
    "this boot's id (kern.bootsessionuuid), for a process that cannot read it: Claude Code's Bash sandbox denies that sysctl, so a sandboxed agent's process, unsandboxed itself, delivers the id to its CLI and so to every command it runs (conversations/runtime-sdk bin/agent.ts → packages/sleep-clock). Withheld: a gateway started from such a shell would write it into its launchd plist and hand a past boot's id to every backend. The sealed test environment passes it on by name (framework/cli/test sealed-env.ts), its suites reading the sleep clock",
  SCRATCH:
    "one agent session's private scratch directory (/tmp/equin-scratch/<conversation id>, launcher/agent-scratch), so a fixed scratch name is that session's alone; delivered into that agent's own process environment by the agent launcher, and read by its guard hook",
  OUTPUT:
    "the Agent output folder, where files meant to last go (launcher/agent-output: the main instance's setting, one folder for the whole machine); delivered into each agent's own process environment by the agent launcher, and read by its guard hook for the refusal's hint",
  WRITE_PLACES:
    "every place one agent may write (launcher/agent-write-places agentWritePlaces, a JSON list of absolute paths), computed once by the agent launcher and delivered into that agent's own process environment; read by its guard hook as the Write/Edit boundary",
  PARENT_LIFELINE:
    "the lock file one spawn holds for the child it starts, set by infra/spawn for that child only (packages/flock lifeline.ts)",
  HOST_GRANT:
    "a host CPU admission grant, set by a grant holder for the subprocess it spawns (infra/host/host-admission grant.ts)",
  LANE: "the admission lane of a CLI op, set by the op for the subprocesses it spawns (cli/op-runtime lane.ts)",
  BROWSER_SLOT:
    "the unix socket `./equin run` serves its run's browser slot on, set for the script it starts and whatever that starts (infra/host/browser-slot)",
  OP_WAITS:
    "the unix socket a running operation hears its child processes on (their waits, a check pass's count and slow checks), set by that operation in its own env for the processes it starts (packages/wait-record serveChildReports) and gone with it",
  OP_STARTED_BY:
    "who started this process (an agent, the user or equin) and the job run or operation it is part of, set for the process it spawns by the supervised-job supervisor, by main's convergence run and by a running operation (packages/started-by), and recorded on the operation that reads it",
  BUILD_ID:
    "the build_runs row a build writes to, set for the build it spawns by whoever claimed that row: the backend (build/machine run-build.ts) or main's convergence run (cli/build converge.ts)",
  BUILD_SLOT:
    "the main slot a build is handed to build in, set by whoever prepared it (infra/git/main-slots runInBuildSlot) for that build: the build takes the slot's exclusive lease itself, and the CLI bootstrap takes no shared one there (main-slots/boot-lease); its descendants inherit it, covered by the build's lease",
  SLOT_OUTLIVES_SWITCH:
    "marks the child of a supervised job that declared `acrossSwitch: { finish }` (infra/jobs/supervised-job): its work stays valid when main's code moves on, so the CLI bootstrap marks its main slot hold `outlives` — draining past the switch by design, never reported as a slow drain (main-slots/boot-lease); set by the supervisor for that child, inherited by its descendants (they are the run)",
  BUILD_SLOT_HANDOFF:
    "the handoff id a main slot was marked handed to, set beside BUILD_SLOT by whoever prepared it (infra/git/main-slots runInBuildSlot): the build claims the slot only if its mark names this id (claimHandedBuildSlot), so no other build can have taken it in between",
  BUILD_RELAYED:
    "marks a hand-run build re-run under its own attached supervision (transcript + exit marker), so it mints its own build_runs row; set by that build for its child (cli/build run.ts)",
  BUILD_DETACHED:
    "marks a build that must outlive the process that started it: set by the backend for the build it spawns (build/machine run-build.ts), and by the gateway for main's convergence run, which a gateway restart must not end (gateway/main_deploy.go)",
  OP_SCOPE_REEXEC:
    "`<pid>:<unit>` — a heavy command re-executed (same pid) into its own op scope, set for that re-exec only, so the new image can tell it already entered one and never loops; read only when the pid is the reader's own (cli/bin register-commands.ts, packages/systemd-scope heavyCommandScope)",
  CALL_DEADLINE:
    "the instant (epoch ms) an agent's Bash call — foreground or background — is cut off at its time limit; the call-deadline PreToolUse guard exports it into that one command, every `./equin` command takes it out of its own env as it starts (takeCallDeadline), so nothing it spawns inherits it, and the CLI mapper runs a top-level hand-off op off the call when it was set (cli/call-handoff)",
  TEST_HEARTBEAT:
    "the file a bun:test process stamps with its awake clock every 30 s, set by `./equin test` for the runner it spawns so it can tell a run whose event loop stopped (cli/test run.ts, test/bun-preload.ts)",
  TEST_DATA_ROOT:
    "the data root of its own a test process runs on, set beside DIR (same value) by `./equin test` for the runners it spawns, so a suite that repoints DIR is told apart (paths/core test-data-root.ts); both runners refuse to start without it",
  TEST_HOST_DATA_ROOT:
    "the machine's data root, for a test process running on a root of its own: where the directories declared `inTests` resolve; set by `./equin test` for the runners it spawns (paths/core test-data-root.ts)",
  TEST_DOM_DONE:
    "the file a `./equin test` vitest run marks each finished test file in, one byte each, for the run's live count (test/vitest-file-count.ts)",
  TEST_DOM_PROGRESS:
    "the file the workers of a `./equin test` DOM run under bun append a line per step to (a file taken, loaded, over, a beat), set by the run so it can count files done and end a stuck worker (cli/test dom-watch.ts, test/bun-dom-preload.ts)",
  TEST_DOM_FILES:
    "the list file naming exactly the jsdom test files one vitest run executes, set by `./equin test` for the vitest it spawns and read by vitest.config.ts as its `include` — vitest has no exact-path argument (cli/test run.ts, test-layout core)",
  TEST_NO_STANDING:
    "marks a `./equin test` run whose caller judges each failure against main itself (`1`): the run skips printing each failing file's standing on main; set by the push test gate for the runs it spawns (cli/push test-gate), read by cli/test run.ts",
  RESULT:
    "the file a registered project's command MAY write its structured result to (JSON: summary, steps, tests, artifacts), set by `./equin project-exec` for the command it runs (conversations/workspace/repo/project-runs cli/run.ts) — part of the protocol a foreign repository's scripts read",
  TEST_ORIGIN:
    "who started one `./equin test` run (agent | run-now | idle | push), stamped into the run's harvest record; set by the backend for the run it supervises (debug/tests) and by the push test gate for its runs (cli/push test-gate), read by cli/test run.ts — unset means an agent typed it",
  OP_OPPORTUNISTIC:
    "marks an op that runs only because the host is idle and yields to any other work (`1`): it acquires its grant on the background lane at low priority and is stamped opportunistic on its marker and op-log record, so the idle signal does not count it as work; set by the backend for the idle test batch it supervises (debug/tests/idle-runner), read by cli/op-runtime direct-op.ts",
  OP_HANDED_OFF:
    "the pid of the agent that owns an op run off an agent's call by the call hand-off — the op outlives the call that started it, never that agent; set by the hand-off for that one op (cli/call-handoff handoff.ts), read by its orphan guard (cli/bootstrap orphan-guard.ts), which ends the op once that pid is gone",
  BUILD_IN_PROGRESS:
    "marks the check pass a build spawns, set by that build (tooling/checks/core run-context.ts)",
  CHECK_JOBS:
    "check fan-out width for one check run, typed by whoever runs it; reaches that run's subprocesses, never a backend",
  CHECK_NO_CACHE:
    "cache bypass for one check run, typed by whoever runs it; reaches that run's subprocesses, never a backend",
  CHECK_SHADOW:
    "shadow-mode switch for one check run, typed by whoever runs it; reaches that run's subprocesses, never a backend",
  TYPE_CHECK_KEEP_BATCHES:
    "directory a type-check run copies its batches' spool (job files and .d.ts) into before deleting it, typed by whoever measures a batch (type-check scripts/batch-memory-bench.ts); reaches that run's subprocesses, never a backend",
  DEPS_REEXEC:
    "re-exec budget the CLI carries across its own dependency-install re-exec; taken out of the env by the bootstrap, so it never reaches a descendant (cli/bootstrap reexec.ts)",
  FROZEN_LOCKFILE:
    "asks the CLI bootstrap's dependency install for `bun install --frozen-lockfile`, set by infra/worktree for the `./equin install` it runs in a checkout it just created (worktree/server install-checkout.ts, cli/bin/index.ts), and by `push` for its land phase and by `./equin` for the push it re-execs after the pre-rebase stub, whose trees are mid-push (cli/push handoff.ts, scripts/rebase-first.sh)",
  PUSH_STARTED_AT:
    "when a `push` was typed (epoch seconds), set by `./equin` before its pre-rebase stub and kept across its re-exec, so the push's op record starts there; taken out of the env by the push driver, so it never reaches a descendant (`./equin`, cli/push started-at.ts)",
  PUSH_LAND:
    "the hand-off a `push` gives the land phase it runs on the rebased code, under its mutex and grant; set by that push for that one child, and taken out of the env by the child, so it never reaches a descendant (cli/push handoff.ts)",
  HEAP_PACED:
    "marks a BUN_JSC_forceRAMSize this repo set for the process it was chosen for (a check pass, a type-check worker), so a child spawned with a pace of its own replaces it; a process's own pacing, never an installation setting (packages/heap-pacing)",
  LOCKED_BUN_REEXEC:
    "marks the CLI's own re-exec under the mise.lock Bun so it never re-execs twice; taken out of the env by the bootstrap, so it never reaches a descendant (cli/bootstrap locked-bun.ts)",
  SKIP_POST_REWRITE:
    "recursion guard the post-rewrite git hook sets for the command it runs (.githooks/post-rewrite)",
  LISTEN:
    "a launcher input; the launcher reads it and passes the gateway -listen",
  GATEWAY_PORT:
    "the port of the gateway this process runs under (launcher/gateway-port servedGatewayPort, which throws when it is unset): the gateway sets it from its own -listen for every child it spawns (gateway/env.go), so a backend always dials the gateway it runs under, and, from the account's port record, `./equin run` for the script it runs (cli/run) and `runExec` for an exec-mode command (server-core/cli); never inherited from a starter",
  GATEWAY_PORT_FILE:
    "where this account's gateway port is recorded (launcher/gateway-port), written into the menu-bar helper's own job by its login-service declaration so the helper reads the port at every show; never inherited from a starter",
  APP_COMPONENT:
    "the bundled component a login-service job runs as, written into that job's own definition by login-services (app-component.ts); never inherited from a starter",
  GATEWAY_LABEL:
    "the gateway's login-service label, written into the menu-bar helper's own job by its login-service declaration (menu-bar/login-services) for its Start button; never inherited from a starter",
  SHIM_SIGNER:
    "how the menu-bar helper signs the installed apps' shims with this machine's code-signing identity (infra/codesign bundleSigner, as JSON), written into the helper's own job by its login-service declaration (menu-bar/login-services); never inherited from a starter",
  PUBLIC_HOSTS:
    "a deployed site's public hostnames, comma-separated, written into the install's env file by `deploy converge`; the release launcher reads it and passes the gateway -public-hosts, so the gateway counts them as its own hosts (gateway/principal.go)",
  RELEASE_DIR:
    "the release self-extractor's cache root, set by the systemd unit and read before the launcher runs (release/cli self-extractor); no runtime reads it",
  RELEASE_EXTRACT_ONLY:
    "asks the release self-extractor to extract its bundle, print the extracted dir and exit; set by ship's activate script for that one call (deploy/cli activate-script.ts, release/cli self-extractor); no runtime reads it",
  // ── Per release: what ONE backend's own bundle holds. Delivered by that
  //    backend's spec.json `env` (launcher releaseBackendEnv), written from the
  //    bundle the backend runs — never inherited: the gateway outlives a
  //    backend swap, so an inherited value would run the next release's backend
  //    against the previous release's files.
  RELEASE_RUN_ID:
    "per release, delivered by the backend's spec env: which release run a backend serves, for /api/health (paths/core releaseIdentity())",
  RELEASE_COMPOSITION:
    "per release, delivered by the backend's spec env: which composition a backend serves, for /api/health (paths/core releaseIdentity())",
  PG_CLIENT_BIN_DIR:
    "per release, delivered by the backend's spec env: the vendored pg_dump / pg_restore a backend spawns for DB forks and backups (database/client-tools server/internal/bin.ts)",
  MIGRATIONS_DIR:
    "per release, delivered by the backend's spec env: the vendored .sql tree, since a compiled backend cannot read its own (database/migrations/server/internal/runner.ts)",
  PARCEL_WATCHER_NODE:
    "per release, delivered by the backend's spec env: the vendored @parcel/watcher addon, which `bun --compile` cannot embed (infra/file-watcher shared/engine.ts)",
  SENTINEL_WORKER_JS:
    "per release, delivered by the backend's spec env: the vendored cluster-sentinel worker, which `bun --compile` does not trace (debug/sentinel worker-host.ts)",
  FORK_MEMORY_WORKER_JS:
    "per release, delivered by the backend's spec env: the vendored machine-usage fork-memory worker, which `bun --compile` does not trace (debug/sentinel/machine-usage fork-memory/host.ts)",
  REPO_CONFIG_DIR:
    "per release, delivered by the backend's spec env: the vendored git-layer config tree for a compiled backend (paths/core repoConfigDir())",
  WEB_DIST:
    "per release, delivered by the backend's spec env: the namespace's served dist the launcher published the release's web bundle into, which the backend reads its build pins from and touches an open tab's graph record beside (paths/core webDistDir())",
} as const satisfies Record<string, string>;

type ForwardedKey = keyof typeof RUNTIME_FORWARDED_ENV;
type WithheldKey = keyof typeof RUNTIME_WITHHELD_ENV;
type PrefixKey = keyof typeof RUNTIME_FORWARDED_PREFIXES;

/**
 * One of the app's own environment variables, by key: a declared name, or a
 * declared prefix followed by the rest of the name (`AUTH_GOOGLE_CLIENT_ID`).
 */
export type EnvKey = ForwardedKey | WithheldKey | `${PrefixKey}${string}`;

/** What every name of the app's own variables starts with. */
export const ENV_PREFIX = `${PRODUCT_NAME.toUpperCase()}_`;

/** The name of a key: `EQUIN_<key>`. */
export function envName(key: EnvKey): string {
  return `${ENV_PREFIX}${key}`;
}

/** The key a full name spells, or undefined when it is not one of the app's. */
export function envKeyOf(name: string): string | undefined {
  return name.startsWith(ENV_PREFIX)
    ? name.slice(ENV_PREFIX.length)
    : undefined;
}

/** Every declared key, then every declared prefix — what `launcher:env-names` checks names against. */
export const DECLARED_ENV_KEYS: readonly string[] = [
  ...Object.keys(RUNTIME_FORWARDED_ENV),
  ...Object.keys(RUNTIME_WITHHELD_ENV),
];
export const DECLARED_ENV_PREFIXES: readonly string[] = Object.keys(
  RUNTIME_FORWARDED_PREFIXES,
);

/** True when `name` is a declared key's name, or starts with a declared prefix's. */
export function isDeclaredEnvName(name: string): boolean {
  const key = envKeyOf(name);
  if (key === undefined) return false;
  if (DECLARED_ENV_KEYS.includes(key)) return true;
  return DECLARED_ENV_PREFIXES.some((p) => key.startsWith(p));
}
