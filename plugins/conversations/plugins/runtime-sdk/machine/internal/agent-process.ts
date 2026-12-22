import { mkdir, rename, rm, writeFile } from "node:fs/promises";
import { realpath } from "@plugins/packages/plugins/timed-fs/core";
import { armAwakeDeadline } from "@plugins/packages/plugins/deadline/core";
import { openOwnedFd } from "@plugins/packages/plugins/owned-fd/core";
import {
  exists,
  readFile,
  stat,
} from "@plugins/packages/plugins/timed-fs/core";
import { spawnCaptured } from "@plugins/infra/plugins/spawn/core";
import { userInfo } from "node:os";
import { agentScratchDir } from "@plugins/infra/plugins/launcher/plugins/agent-scratch/core";
import {
  agentSandboxConfig,
  agentSandboxSettings,
  agentSandboxDecision,
} from "@plugins/infra/plugins/launcher/plugins/agent-sandbox/core";
import { decodeWritePlaces } from "@plugins/infra/plugins/launcher/plugins/agent-write-places/core";
import {
  folderGrantsPlaces,
  foldersClosedOn,
  grantedFoldersOf,
} from "@plugins/infra/plugins/launcher/plugins/granted-folders/machine";
import type { GrantedFolder } from "@plugins/infra/plugins/launcher/plugins/granted-folders/core";
import { envName } from "@plugins/infra/plugins/launcher/plugins/env-names/core";
import { agentOutputDir } from "@plugins/infra/plugins/launcher/plugins/agent-output/plugins/resolve/machine";
import { dataRoot } from "@plugins/infra/plugins/paths/core";
import { HOME_DIR } from "@plugins/infra/plugins/paths/plugins/data-root-layout/core";
import {
  agentSessionEnv,
  agentSessionLaunch,
  type AgentSessionEnv,
} from "@plugins/conversations/plugins/agent-launch/server";
import {
  defineDaemon,
  readPidFile,
  type DaemonInstance,
} from "@plugins/infra/plugins/spawn/plugins/daemon/server";
import { runtimeNamespace } from "@plugins/infra/plugins/runtime-identity/core";
import {
  readClaudeAccounts,
  readSystemLogin,
} from "@plugins/infra/plugins/claude-cli/plugins/accounts/machine";
import { SYSTEM_ACCOUNT_ID } from "@plugins/infra/plugins/claude-cli/plugins/accounts/core";
import { acquireDirWatch } from "@plugins/infra/plugins/file-watcher/server";
import { GETCONF, GIT, PGREP, PS } from "@plugins/infra/plugins/paths/server";
import { recordReport } from "@plugins/reports/plugins/engine/server";
import { bundledClaudeBin } from "@plugins/infra/plugins/claude-cli/plugins/sdk/machine";
import { getConfig } from "@plugins/config_v2/server";
import {
  AgentLaunchOptionsSchema,
  contextNudgeConfig,
  type AgentLaunchIntent,
  type AgentLaunchOptions,
} from "../../core";
import { currentAgentRow } from "./agent-row-lease";
import { liveAgentIds } from "./agent-processes";
import { sdkConversationIdsOf } from "../../server/internal/rows";
import { resolveDisclaimExec } from "./disclaim";
import { namedLauncher } from "./named-launcher";
import { agentBackgroundShell } from "./background-shell";
import { durableCheckoutRoot } from "@plugins/infra/plugins/git/plugins/main-slots/core";
import {
  cloneSharedBun,
  sharedBunDir,
} from "@plugins/packages/plugins/process-name/machine";
import { processName } from "@plugins/packages/plugins/process-name/core";
import {
  AGENT_SCRIPT,
  agentBinDir,
  agentDir,
  agentLogPath,
  agentOptionsPath,
  agentPidPath,
  agentSocketPath,
  claudeUsagePath,
  ownAgentPidsDir,
} from "./paths";
import { isProcessAlive } from "@plugins/packages/plugins/process-alive/core";

// The agent process itself: started detached — its own session and process
// group, so the backend's restart (which signals the backend's whole group) or
// crash does not reach it — and followed by its pid file. Nothing hosts it: no
// tmux, no supervisor of ours it would die with. Each one is an instance of
// one daemon declaration, so Debug → Background activity lists the agents.
//
// The pid file exists exactly while the agent is alive: the agent removes it
// only as it really exits, and this backend only after killing it. So "alive"
// is always the pid file naming a live pid — never the agent's own `exited`
// line, which it writes before it exits (and on 2026-10-20 did not exit).

export const sdkAgentDaemon = defineDaemon({
  name: "runtime-sdk.agent",
  description:
    "One Claude Agent SDK process per running conversation (bin/agent.ts), started detached so it outlives a backend restart; commanded over its socket, followed by its pid file.",
  startedBy: "on-demand",
  where: "every-worktree",
  restart: { kind: "never" },
});

/** This backend's record of each agent it started or re-attached. */
const instances = new Map<string, DaemonInstance>();

async function forget(id: string): Promise<void> {
  const instance = instances.get(id);
  if (!instance) return;
  instances.delete(id);
  await instance.stop();
}

function shellWord(value: string): string {
  return `'${value.replaceAll("'", `'\\''`)}'`;
}

/** One launch of an agent process, as `startAgentProcess` hands it back. */
export interface StartedAgent {
  /**
   * Settles, with the reason, once this launch's process is gone — it exited
   * (a crash on start included) or its record was dropped. Never rejects.
   */
  readonly exited: Promise<string>;
  /** What this launch has written to `agent.log` so far (stdout and stderr). */
  output(): Promise<string>;
}

// The output a failure carries: enough for a stack trace or a usage error,
// bounded however much the process printed.
const MAX_OUTPUT_CHARS = 4_000;

/**
 * The Claude account an agent process started now runs on: the active one, the
 * user's own pick — never another one because a limit was reached (running
 * plan accounts around their limits is against Anthropic's terms;
 * `infra/claude-cli/accounts`). Read at every process start, so a switch
 * reaches an agent at its next start.
 */
export async function nextLaunchAccount(): Promise<string> {
  return (await readClaudeAccounts()).active;
}

/** The granted folders of a launch now, or that their record cannot be read (reported). */
export type LaunchFolders =
  | {
      kind: "read";
      folders: GrantedFolder[];
      /** Folders the user closed on this agent before their time. */
      closed: string[];
    }
  | { kind: "unreadable" };

/** The folders the user granted that an agent of `id` started now may write. */
export async function launchFolders(id: string): Promise<LaunchFolders> {
  try {
    const [folders, closed] = await Promise.all([
      grantedFoldersOf(id),
      foldersClosedOn(id),
    ]);
    return { kind: "read", folders, closed };
  } catch (err) {
    await recordReport({
      kind: "crash",
      source: "server-caught",
      message: `SDK agent ${id}: the folders the user granted could not be read, so a start now has none of them: ${err instanceof Error ? err.message : String(err)}`,
      data: {
        errorType: "GrantedFoldersUnreadable",
        label: "runtime-sdk.granted-folders",
      },
    });
    return { kind: "unreadable" };
  }
}

/**
 * The named launcher the conversation's previous start ran claude through,
 * from the options file it left — so a relaunch keeps the name (and its macOS
 * grants).
 */
async function previousNamedLauncher(id: string): Promise<string | null> {
  const path = agentOptionsPath(id);
  if (!(await exists(path))) return null;
  return (await readAgentOptions(id)).namedLauncher;
}

/** The options file the conversation's last start wrote. */
export async function readAgentOptions(
  id: string,
): Promise<AgentLaunchOptions> {
  return AgentLaunchOptionsSchema.parse(
    JSON.parse(await readFile(agentOptionsPath(id), "utf8")),
  );
}

/**
 * The last event seq this backend applied for `id` — the floor the agent
 * numbers its events past. Every launch prepares the row first (`create`), so
 * a launch without one is a broken caller, not a fresh agent.
 */
async function appliedSeq(id: string): Promise<number> {
  const row = await currentAgentRow(id);
  if (!row) {
    throw new Error(
      `SDK agent ${id}: launched without a conversations_ext_sdk_agent row, so its events would have no cursor to continue from`,
    );
  }
  return row.cursorSeq;
}

/** A file's size, 0 when it does not exist yet. */
async function sizeOrZero(path: string): Promise<number> {
  try {
    return (await stat(path)).size;
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === "ENOENT") return 0;
    throw err;
  }
}

/**
 * Start the agent process for `id` with `options`, written here as its
 * options file — with this start's own `claudeBin` (the Agent SDK's bundled
 * build), `disclaimExec` and named launcher (whatever `options` carried from a
 * previous launch is replaced). Its stdout and stderr (the
 * human log, the SDK's and the CLI's warnings, a crash before the first event)
 * append to `agent.log`.
 */
export async function startAgentProcess(
  id: string,
  intent: AgentLaunchIntent,
): Promise<StartedAgent> {
  // At most one agent per conversation. A caller launches only when no agent
  // answers its socket, so a live predecessor here is one whose exit stalled
  // or that is wedged: it cannot be asked to stop, and is killed.
  const predecessor = await killAgentProcess(id);
  if (predecessor !== null) {
    await recordReport({
      kind: "crash",
      source: "server-caught",
      message: `SDK agent ${id}: a launch found its previous agent (pid ${String(predecessor)}) still alive without answering its socket, and killed it and its CLI first — something let an agent outlive its exit`,
      data: { errorType: "SdkAgentDuplicate", label: "runtime-sdk.exit" },
    });
  }
  // First, before anything is written for this launch: a folder setting that
  // cannot be used refuses the launch with its own message.
  const outputDir = await agentOutputDir();
  await mkdir(agentDir(id), { recursive: true });
  // The session's EQUIN_SCRATCH (agentSessionEnv), there before its first
  // command. Under /tmp, so the OS reclaims it once the conversation is idle.
  await mkdir(agentScratchDir(id), { recursive: true, mode: 0o700 });
  const claudeBin = await bundledClaudeBin();
  const disclaimExec = await resolveDisclaimExec(id);
  const launcher = await namedLauncher({
    conversationId: id,
    disclaimExec,
    previous: await previousNamedLauncher(id),
  });
  // This backend's own bun, by path (the login shell's PATH is the account's),
  // named `equin · agent` — one clone per machine and Bun version, shared by
  // every agent, so only the first agent after a Bun upgrade pays macOS's
  // first-exec scan (~1.7 s; a per-conversation name paid it at every new
  // conversation's first start). Its claude carries the conversation's name.
  const bun = await cloneSharedBun(processName("agent"));
  if (bun.kind === "refused")
    await recordReport({
      kind: "crash",
      source: "server-caught",
      message: `SDK agent ${id}: could not clone bun into ${await sharedBunDir()} (${bun.code}), so Activity Monitor lists the agent as a bare \`bun\``,
      data: { errorType: "SdkAgentBunLink", label: "runtime-sdk.process-name" },
    });
  const namedBun = bun.kind === "cloned" ? bun.path : null;
  const guardsRoot = await durableCheckoutRoot(intent.guardsRoot);
  // An unreadable record grants nothing, and is no reason not to start: the
  // agent works, and can say which folder it is missing.
  const granted = await launchFolders(id);
  const grantedFolders =
    granted.kind === "read" ? granted.folders.map((f) => f.path) : [];
  // The session's environment, built before the options: its write list is
  // the one value the Write/Edit guard reads, and the sandbox below is built
  // from that same value.
  const sessionEnv = agentSessionEnv(id, {
    workspaceRoot: intent.cwd,
    guardsRoot,
    // The main instance's setting, whichever backend launches. Not created
    // here: whoever keeps a file there makes its topic subfolder.
    outputDir,
    dataRoot: dataRoot(),
    home: HOME_DIR,
    repoGitDir: await repoGitDirOf(intent.cwd),
    userTempDir: await userTempDirOf(),
    workspaceToolPlaces: intent.bashSandboxWorkspace.toolPlaces,
    grantedFolders,
  });
  const options: AgentLaunchOptions = {
    ...intent,
    // A main slot becomes main's `current` link (main-slots
    // `durableCheckoutRoot`): the agent may outlive the slot. Resolved at
    // every start, so a relaunch of an older options file gets it too.
    guardsRoot,
    claudeBin,
    disclaimExec,
    namedLauncher: launcher,
    namedBun,
    backgroundShell: await agentBackgroundShell(agentBinDir(id)),
    seqFloor: await appliedSeq(id),
    contextNudge: getConfig(contextNudgeConfig),
    grantedFolders,
    bashSandbox: await bashSandboxOf(id, intent, sessionEnv, outputDir),
  };
  // Whole or not at all: the daily reclaim reads a running agent's file, and
  // a torn one would fail its pass.
  const optionsPath = agentOptionsPath(id);
  const staging = `${optionsPath}.${String(process.pid)}.tmp`;
  await writeFile(staging, JSON.stringify(options, null, 2));
  await rename(staging, optionsPath);
  const account = await nextLaunchAccount();
  // On the computer's own account, the login it starts under: the limits it
  // reports are kept as that login's, so they are never read as another
  // login's after the computer signs in to someone else (`claudeUsageFileName`).
  const login = account === SYSTEM_ACCOUNT_ID ? await readSystemLogin() : null;
  const usagePath = claudeUsagePath(
    account,
    login?.kind === "signed-in" ? login.accountUuid : null,
  );
  // Not demoted: the agent leaves darwinbg itself and demotes only what its
  // CLI launches (bin/agent.ts, scheduling tier).
  const command = [
    namedBun ?? process.execPath,
    AGENT_SCRIPT,
    "--dir",
    agentDir(id),
    "--socket",
    agentSocketPath(id),
    "--pid-file",
    agentPidPath(id),
    "--account",
    account,
    ...(usagePath === null ? [] : ["--usage-file", usagePath]),
  ]
    .map(shellWord)
    .join(" ");
  const launch = agentSessionLaunch({
    env: sessionEnv,
    accountShell: userInfo().shell ?? "/bin/sh",
    claudeBin: options.claudeBin,
    command,
  });
  const logPath = agentLogPath(id);
  // `agent.log` appends across launches: this launch's output starts here.
  const logOffset = await sizeOrZero(logPath);
  let settle!: (reason: string) => void;
  const exited = new Promise<string>((resolve) => {
    settle = resolve;
  });
  const log = await openOwnedFd(logPath, "a");
  try {
    instances.set(
      id,
      sdkAgentDaemon.launchDetached({
        instance: id,
        argv: launch.argv,
        env: launch.env,
        cwd: options.cwd,
        pidFile: agentPidPath(id),
        outputFd: log,
        onState: (t) => {
          if (t.state === "exited") settle(t.lastError ?? "exited");
          else if (t.state === "stopped") settle("stopped");
        },
      }),
    );
  } finally {
    log.close();
  }
  return {
    exited,
    output: async () => {
      const text = (await readFile(logPath))
        .subarray(logOffset)
        .toString("utf8");
      return text.length > MAX_OUTPUT_CHARS
        ? `…${text.slice(-MAX_OUTPUT_CHARS)}`
        : text;
    },
  };
}

/**
 * This start's Agent Bash sandbox, or null: on when the switch is (this
 * backend's setting, read now — so it is the kill switch for the agent's next
 * start), for a launch whose workspace lets the switch decide and that
 * carries no sandbox of its own (a scratch profile's). Its write list is the
 * value the session's environment delivers (`EQUIN_WRITE_PLACES`), decoded
 * back: no second list. Where the sandbox cannot run, the launch is refused
 * with the reason rather than started unsandboxed behind a switch that says
 * on.
 */
async function bashSandboxOf(
  id: string,
  intent: AgentLaunchIntent,
  sessionEnv: AgentSessionEnv,
  outputDir: string,
): Promise<AgentLaunchOptions["bashSandbox"]> {
  const decision = agentSandboxDecision({
    bySwitch: intent.bashSandboxBySwitch,
    ownSandbox: "sandbox" in intent.settings,
    enabled: getConfig(agentSandboxConfig).enabled,
    platform: process.platform,
  });
  if (decision.kind === "off") return null;
  if (decision.kind === "refused")
    throw new Error(`SDK agent ${id} not started: ${decision.reason}`);
  const delivered = sessionEnv[envName("WRITE_PLACES")];
  if (delivered === undefined)
    throw new Error(
      `SDK agent ${id}: its session environment delivers no write list, so its sandbox has nothing to allow`,
    );
  const writePlaces = decodeWritePlaces(delivered);
  return {
    settings: agentSandboxSettings(writePlaces, {
      pushOutside: intent.bashSandboxWorkspace.pushOutside,
      denied: await folderGrantsPlaces(),
    }),
    writePlaces,
    scratchDir: agentScratchDir(id),
    outputDir,
    home: HOME_DIR,
    pushOutside: intent.bashSandboxWorkspace.pushOutside,
  };
}

/**
 * The account's own temp folder on macOS (`/var/folders/…/T`, by real path)
 * — where `mktemp` and the system's frameworks put temp files whatever
 * `TMPDIR` says, so a sandboxed script's `mktemp -d` needs it on the write
 * list — or `null` on another system, whose temp folder is `/tmp`.
 */
function userTempDirOf(): Promise<string | null> {
  // One read per backend: the folder is the account's, fixed for the boot. A
  // failed read is not kept, so the next start asks again.
  userTempDir ??= readUserTempDir().catch((err: unknown) => {
    userTempDir = null;
    throw err;
  });
  return userTempDir;
}
let userTempDir: Promise<string | null> | null = null;

async function readUserTempDir(): Promise<string | null> {
  if (process.platform !== "darwin") return null;
  if (GETCONF === null)
    throw new Error(
      "no getconf on this Mac: the account's temp folder cannot be read",
    );
  const result = await spawnCaptured([GETCONF, "DARWIN_USER_TEMP_DIR"], {
    timeoutMs: PROCESS_QUERY_TIMEOUT_MS,
  });
  const dir = result.stdout.trim().replace(/\/+$/, "");
  if (result.exitCode !== 0 || !dir.startsWith("/"))
    throw new Error(
      `getconf DARWIN_USER_TEMP_DIR failed (exit ${String(result.exitCode)}): ${result.stderr.trim() || result.stdout.trim()}`,
    );
  return realpath(dir);
}

/**
 * The git dir of the repository `workspace` is a linked worktree of — where
 * its commits and rebases write — or `null` when there is none outside the
 * workspace: its `.git` is its own directory, or it is no git checkout.
 */
async function repoGitDirOf(workspace: string): Promise<string | null> {
  const result = await spawnCaptured(
    [GIT, "rev-parse", "--path-format=absolute", "--git-common-dir"],
    { cwd: workspace, timeoutMs: PROCESS_QUERY_TIMEOUT_MS },
  );
  // Not a git checkout (a scratch dir, a plain project folder): git's own
  // answer, exit 128. Anything else — a timeout, no git — is a failure.
  if (result.exitCode === 128) return null;
  if (result.exitCode !== 0)
    throw new Error(
      `git rev-parse --git-common-dir failed in ${workspace} (exit ${String(result.exitCode)}): ${result.stderr.trim()}`,
    );
  const common = result.stdout.trim();
  return common === "" || common.startsWith(`${workspace}/`) ? null : common;
}

/**
 * A wedge-breaker for the `ps` / `pgrep` queries below, not a latency bound:
 * each answers in milliseconds, so only a wedged child reaches it.
 */
const PROCESS_QUERY_TIMEOUT_MS = 30_000;

/**
 * The agent's pid, while its pid file names a live process that is this
 * conversation's agent — its argv carries this pid file. A file a killed agent
 * left behind can name a pid the system has since given to another process,
 * which must never be killed for it.
 */
export async function livePid(id: string): Promise<number | null> {
  const pidFile = agentPidPath(id);
  const read = await readPidFile(pidFile);
  if (read.kind !== "pid" || !isProcessAlive(read.pid)) return null;
  const ps = await spawnCaptured(
    [PS, "-ww", "-o", "command=", "-p", String(read.pid)],
    { timeoutMs: PROCESS_QUERY_TIMEOUT_MS },
  );
  // ps exits 1 when the pid is gone (it exited since the liveness check).
  if (ps.exitCode === 1 && !ps.timedOut) return null;
  if (ps.exitCode !== 0 || ps.timedOut) {
    throw new Error(
      `ps -p ${String(read.pid)} failed (${ps.timedOut ? "timed out" : String(ps.signalCode ?? ps.exitCode)}): ${ps.stderr.trim()}`,
    );
  }
  return ps.stdout.includes(`--pid-file ${pidFile}`) ? read.pid : null;
}

/**
 * This backend's running agents whose conversation row is gone: deleted with
 * its task (a task row deleted outright cascades to its conversations, as a
 * decision's side chat goes with its decision), or dropped with the whole
 * database when a worktree's DB is forked from main again (`--replace`).
 * `runningAgentIds` cannot see them (it answers for this DB's rows), so
 * without this no backend would ever stop them: their pid file still names
 * them, so the orphan sweep does not either. Every launch commits its row
 * before its agent starts, so an agent of this namespace with no row is never
 * one still coming up. Decided by `livePid` — the process really is this
 * agent — so a stale pid file whose pid went to another process is not listed
 * (it would be stopped, found already gone, and listed again every minute).
 */
export async function rowlessAgentIds(): Promise<string[]> {
  const alive = await liveAgentIds(runtimeNamespace());
  const owned = new Set(await sdkConversationIdsOf(alive));
  const rowless = alive.filter((id) => !owned.has(id));
  const verified = await Promise.all(
    rowless.map(async (id) => ((await livePid(id)) === null ? null : id)),
  );
  return verified.filter((id): id is string => id !== null);
}

/** The direct children of `pid` — an agent's CLI. */
async function childPids(pid: number): Promise<number[]> {
  const r = await spawnCaptured([PGREP, "-P", String(pid)], {
    timeoutMs: PROCESS_QUERY_TIMEOUT_MS,
  });
  // pgrep exits 1 when nothing matches.
  if (r.exitCode === 1 && !r.timedOut) return [];
  if (r.exitCode !== 0 || r.timedOut) {
    throw new Error(
      `pgrep -P ${String(pid)} failed (${r.timedOut ? "timed out" : String(r.signalCode ?? r.exitCode)}): ${r.stderr.trim()}`,
    );
  }
  return r.stdout.split("\n").filter(Boolean).map(Number);
}

/** SIGKILL `pid`; one that exited since it was looked up is the goal too. */
function sigkill(pid: number): void {
  try {
    process.kill(pid, "SIGKILL");
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code !== "ESRCH") throw err;
  }
}

/**
 * SIGKILL the agent process `pid` — its CLI first, which would otherwise
 * outlive it holding the session. The caller has established `pid` is an
 * agent (its pid file, or its argv).
 */
export async function killAgentPid(pid: number): Promise<void> {
  for (const child of await childPids(pid)) sigkill(child);
  sigkill(pid);
}

/**
 * Kill an agent that would not stop on its own (it does not answer its socket,
 * or did not exit after `shutdown`) — its CLI first, which would otherwise
 * outlive it holding the session — then drop its record. Idempotent: an agent
 * already gone is the goal. Returns the pid it killed, or null when none was
 * alive.
 */
export async function killAgentProcess(id: string): Promise<number | null> {
  const pid = await livePid(id);
  if (pid !== null) await killAgentPid(pid);
  // What it would have removed on a clean exit.
  await rm(agentPidPath(id), { force: true });
  await rm(agentSocketPath(id), { force: true });
  await forget(id);
  return pid;
}

/**
 * Wait until `id`'s agent is gone — its pid file removed (it does so only as
 * it really exits) or naming a dead pid — or `timeoutMs` of AWAKE time passes
 * (`armAwakeDeadline`: an agent stopping across a sleep is not killed and
 * reported at the wake). Woken by the watch on the pid files' directory.
 * With `signal`, it answers `aborted` as soon as it aborts.
 */
export async function awaitAgentExit(
  id: string,
  timeoutMs: number,
  /** Stop watching: answers `aborted` (a caller whose other wait won the race). */
  signal?: AbortSignal,
): Promise<"exited" | "timeout" | "aborted"> {
  if ((await livePid(id)) === null) return "exited";
  const { promise, resolve } = Promise.withResolvers<
    "exited" | "timeout" | "aborted"
  >();
  const cancelTimer = armAwakeDeadline(timeoutMs, () => resolve("timeout"));
  const onAbort = () => resolve("aborted");
  if (signal?.aborted) onAbort();
  signal?.addEventListener("abort", onAbort, { once: true });
  const release = await acquireDirWatch({
    dir: ownAgentPidsDir(),
    scope: "children",
    onChange: async () => {
      if ((await livePid(id)) === null) resolve("exited");
    },
  });
  // An exit between the first look and the watch opening sent no event.
  if ((await livePid(id)) === null) resolve("exited");
  try {
    return await promise;
  } finally {
    cancelTimer();
    signal?.removeEventListener("abort", onAbort);
    release();
  }
}

/** Drop the record of an agent that exited by itself (`shutdown`). */
export async function forgetAgentProcess(id: string): Promise<void> {
  await forget(id);
}

/** After a restart: follow every agent of this namespace that is still running. */
export async function attachRunningAgents(): Promise<void> {
  for (const id of await liveAgentIds(runtimeNamespace())) {
    if (instances.has(id)) continue;
    instances.set(
      id,
      sdkAgentDaemon.attach({ instance: id, pidFile: agentPidPath(id) }),
    );
  }
}
