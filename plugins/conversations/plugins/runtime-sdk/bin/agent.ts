#!/usr/bin/env bun
// First: the data root is declared before any import below can read a path.
import "./declare-data-root";
import {
  asAppPath,
  joinAppPath,
  type AppPath,
} from "@plugins/infra/plugins/host-fs/plugins/user-path/core";
// One SDK agent process: a conversation's Claude Code session, run headless
// through the Agent SDK instead of typed into the interactive UI.
//
//   options   → <dir>/launch.json   (AgentLaunchOptions, written by the backend)
//   commands  → --socket            (newline-delimited JSON, core/protocol.ts)
//   events    ← <dir>/events.jsonl  (every SDK message, numbered, unchanged)
//   partial   ← --socket, `subscribe` (the message being streamed, never on disk)
//   pid       → --pid-file          (pid and account, written at start, removed on exit)
//   account   ← --account           (the Claude account it signs in as)
//   usage     → --usage-file        (that account's limits, last reported; the system account's per login, absent while signed out)
//   stdout    → a human-readable log (the backend points it at `agent.log`)
//
// A dumb relay: it never interprets Claude's messages beyond what it needs for
// the log; the event file is the contract, so a backend that was down replays
// from its cursor. Started detached (its own session and process group), so a
// backend restart or crash does not reach it. It exits through `shutdown`, or
// SIGTERM — and that exit always happens (see `shutdown`).
import type {
  CanUseTool,
  HookCallback,
  HookInput,
  PermissionResult,
  SDKMessage,
  SDKUserMessage,
} from "@anthropic-ai/claude-agent-sdk";
import { spawn, spawnSync, type ChildProcessByStdio } from "node:child_process";
import { mkdirSync, renameSync, rmSync, writeFileSync } from "node:fs";
import {
  existsSync,
  readFileSync,
} from "@plugins/packages/plugins/timed-fs/core";
import { armAwakeDeadline } from "@plugins/packages/plugins/deadline/core";
import {
  clockStampNow,
  readSleepClock,
} from "@plugins/packages/plugins/sleep-clock/core";
import { envEntries } from "@plugins/infra/plugins/launcher/plugins/env-names/core";
import { createServer, type Socket } from "node:net";
import type { Readable, Writable } from "node:stream";
import { defineFileSink } from "@plugins/infra/plugins/file-sink/core";
import {
  transcriptUuidOfTurn,
  turnIdKind,
} from "@plugins/conversations/plugins/turn-ledger/core";
import { LSAPPINFO, SAMPLE, SYSCTL } from "@plugins/infra/plugins/paths/server";
import { provideHostServicesUnbooted } from "@plugins/framework/plugins/server-core/core";
import { SecretStore } from "@plugins/infra/plugins/secrets/server";
import { centralSecretStore } from "@plugins/infra/plugins/secrets/cli";
import { basename, dirname, join } from "node:path";
import { promptContent } from "./prompt-content";
import { checkDisplayName, lsAppInfoAt } from "./display-name";
import { kernelDenialsSince } from "./sandbox-denials";
import { withdrawFromCli } from "./withdraw-queue";
import { startExitWatchdog, type ExitWatchdog } from "./exit-watchdog";
import { parseArgs } from "node:util";
import { ZodError, z } from "zod";
import {
  claudeQuery,
  claudeSessionEnv,
} from "@plugins/infra/plugins/claude-cli/plugins/sdk/server";
import {
  disclaimArgv,
  execNamedArgv,
} from "@plugins/packages/plugins/spawn-disclaim/core";
import {
  claudeCodeBlockMessage,
  statusOfInitialize,
} from "@plugins/infra/plugins/claude-cli/plugins/availability/core";
import {
  PUSH_READY_MARKER,
  oldCheckoutPushRefusal,
  refusalPlaceOf,
  confirmedRefusal,
  isSandboxLimit,
  refusalRecorded,
  sandboxRefusalHint,
  sandboxRefusalOf,
} from "@plugins/infra/plugins/launcher/plugins/agent-sandbox/core";
import { leaveDarwinBackground } from "@plugins/packages/plugins/spawn-priority/core";
import {
  AGENT_EVENTS_FILE,
  AGENT_OPTIONS_FILE,
  AgentCommandSchema,
  AgentLaunchOptionsSchema,
  PROTOCOL_VERSION,
  agentPidFileText,
  claudeUsageOf,
  contextNudgeText,
  mainThreadContextTokens,
  nextNudge,
  applyPartialFrame,
  partialFrameOf,
  type AgentAnswer,
  type AgentCommand,
  type AgentEvent,
  type AgentLifecycle,
  type CommandReply,
  type HelloReply,
  type OpenRequest,
  type PartialFrame,
  type PartialMessage,
} from "../core";
import { releaseAgentBootLeaseSync } from "./agent-boot-lease";

// Every static import above is in: the host loads no more code from its
// checkout, so the boot hold `./agent-host.ts` took on it ends here.
releaseAgentBootLeaseSync();

const { values: args } = parseArgs({
  options: {
    dir: { type: "string" },
    socket: { type: "string" },
    "pid-file": { type: "string" },
    account: { type: "string" },
    "usage-file": { type: "string" },
  },
});
if (!args.dir || !args.socket || !args["pid-file"] || !args.account)
  throw new Error(
    "agent: --dir, --socket, --pid-file and --account are required",
  );

// ── scheduling tier ─────────────────────────────────────────────────────────
// This process and its CLI run in the foreground: they answer the backend's
// socket and the user's turns, and starved in darwinbg under host load (no
// reply to `hello` for ~90 s, 2026-11-04). Whatever tier the launcher had, the
// agent leaves darwinbg itself (only a self write works — spawn-priority), and
// the CLI, spawned after, inherits it. What the CLI launches — every command,
// hook and stdio MCP server — still runs darwinbg, through its shell prefix
// (`spawnClaudeCodeProcess` below).
const tier = leaveDarwinBackground();

const dir = asAppPath(args.dir);
mkdirSync(dir, { recursive: true });
const eventsPath = joinAppPath(dir, AGENT_EVENTS_FILE);
const socketPath = args.socket;
mkdirSync(dirname(socketPath), { recursive: true });
const pidPath = args["pid-file"];
// Absent when the limits are no one's to keep (the computer's account, signed
// out at the start — `claudeUsageFileName`).
const usagePath = args["usage-file"];
const options = AgentLaunchOptionsSchema.parse(
  JSON.parse(readFileSync(join(dir, AGENT_OPTIONS_FILE), "utf8")),
);
// The launch's one settings object, with this start's Agent Bash sandbox
// (`options.bashSandbox`, decided by the switch at every start) when the
// launch carries none of its own (a scratch profile's `sandbox: true`).
const settings: Record<string, unknown> =
  options.bashSandbox !== null && !("sandbox" in options.settings)
    ? { ...options.settings, sandbox: options.bashSandbox.settings }
    : options.settings;
// A sandboxed session gets no shell
// prefix: its commands run inside Claude Code's sandbox, which forbids the
// setpriority call `taskpolicy -b` makes, so every command would fail with
// "setpriority(): Operation not permitted". The sandbox already confines them;
// the darwinbg demotion is only a scheduling courtesy.
const sandboxed =
  (settings.sandbox as { enabled?: boolean } | undefined)?.enabled === true;
// The backend's copy of `bin/background-shell` in this agent's own dir
// (`options.backgroundShell`), never the script in the checkout the backend
// runs from: the CLI runs it for every command, long after this process is
// up, and a main slot that checkout is in may be checked out again by then.
const shellPrefix = sandboxed ? null : options.backgroundShell;
// What a sandboxed session's commands cannot do for themselves, delivered in
// their environment instead (the CLI's, which every command inherits):
// - no demotion of the processes repo code spawns (`infra/spawn`'s
//   `taskpolicy -b`): the same setpriority the shell prefix makes, refused
//   the same way, so `./equin build` died at its first background spawn;
// - this boot's id, which packages/sleep-clock reads from a sysctl the
//   sandbox denies (`kern.bootsessionuuid`) — read here, unsandboxed.
// Measured 2026-12-20 (CLI 2.1.345, task-1797771379-mliv6b).
function sandboxedCommandEnv(): Record<string, string> {
  const clock = readSleepClock();
  return envEntries({
    NO_SPAWN_PRIORITY: "1",
    ...(clock.supported ? { BOOT_SESSION: clock.boot } : {}),
  });
}
const commandEnv = sandboxed ? sandboxedCommandEnv() : {};
// The account's environment: this process's own (the agent session's closed
// list) plus the account's token, fetched by the agent itself from the secrets
// store, so it never sits in an argv, the options file or the login shell's
// environment. Only Claude Code's own process gets it (the session below); the
// system account adds nothing — Claude Code's own login.
// This process boots no graph, so it names the one host service it reads
// itself: the secrets store, central's (an added account's token).
provideHostServicesUnbooted([SecretStore.provide(centralSecretStore)]);
const sessionEnv = await claudeSessionEnv(args.account, process.env);

// ── events.jsonl ──────────────────────────────────────────────────────────
// Resumes numbering from the file (or, right after a rotation, its newest
// generation), so a restarted agent keeps the sequence gap-free for readers
// holding a cursor — and never below the backend's own cursor (`seqFloor`),
// which outlives the file: an events file that is gone must not restart the
// numbering under lines the reader already took.
function lastSeqIn(path: AppPath): number | null {
  let text: string;
  try {
    text = readFileSync(path, "utf8");
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === "ENOENT") return null;
    throw err;
  }
  const lines = text.split("\n").filter(Boolean);
  // A torn last line (a crash mid-append) is skipped, never numbered over.
  for (let i = lines.length - 1; i >= 0; i--) {
    try {
      return (JSON.parse(lines[i]!) as AgentEvent).seq;
    } catch (err) {
      if (!(err instanceof SyntaxError)) throw err;
    }
  }
  return null;
}
let seq = Math.max(
  options.seqFloor,
  lastSeqIn(eventsPath) ?? lastSeqIn(asAppPath(`${eventsPath}.1`)) ?? 0,
);
// A bounded sink (rotates at 128 MB, keeps 3). The backend's reader reads the
// rotated generations before the live file, so rotation and replay agree.
const events = defineFileSink({
  id: `sdk-agent-events:${basename(dir)}`,
  description:
    "One SDK agent's numbered event log, replayed by the backend from its cursor",
  path: eventsPath,
});

type EventBody = Omit<AgentEvent, "seq" | "t">;
function emit(body: EventBody): void {
  // A lifecycle line is a launch instant (launch-timeline): stamped on both
  // clocks at once, so a reader takes the machine's sleep out of a stretch
  // ending at it. Other lines are many and judged by no one on awake time.
  const at = body.kind === "agent" ? clockStampNow() : null;
  const line = {
    seq: ++seq,
    t: at?.wallMs ?? Date.now(),
    ...(at === null ? {} : { sleep: at.sleep }),
    ...body,
  } as AgentEvent;
  // Written before anyone is told: a backend that crashes after reading a line
  // finds it on replay (the page cache outlives the process; only a host crash
  // would need an fsync).
  events.appendSync(JSON.stringify(line));
}

// ── usage file ──────────────────────────────────────────────────────────────
// The subscription's limits, from each `rate_limit_event`: one machine-wide
// file every agent overwrites (the limits are the account's), written whole
// through a rename so a reader never sees half of it.
function recordUsage(msg: SDKMessage, t: number): void {
  let usage;
  try {
    usage = claudeUsageOf(msg, t);
  } catch (err) {
    // The CLI changed the event's shape: said in the log, never fatal to the
    // agent's turn — a meter is not worth a conversation.
    if (!(err instanceof ZodError)) throw err;
    log(`rate_limit_event did not parse: ${err.message}`);
    return;
  }
  if (!usage || usagePath === undefined) return;
  mkdirSync(dirname(usagePath), { recursive: true });
  const tmp = `${usagePath}.${process.pid}.tmp`;
  writeFileSync(tmp, JSON.stringify(usage));
  renameSync(tmp, usagePath);
}

// ── context nudge: compact at a clean break ─────────────────────────────────
// Past `contextNudge.firstAt` tokens, and every `contextNudge.every` after,
// the next tool result carries a note asking the agent to call
// `compact_context` once the step it is on ends (core/context-nudge.ts) — so
// the compaction lands between two steps, never mid-step like Claude's
// automatic one. The size is the main thread's last API call (fresh inside a
// long turn); the window is the last `getContextUsage` measure. In memory: a
// restarted agent still past a threshold is nudged once more.
let contextTokens: number | null = null;
let contextWindow: number | null = null;
let lastNudgedBucket = -1;
function trackContextTokens(msg: SDKMessage): void {
  let tokens;
  try {
    tokens = mainThreadContextTokens(msg);
  } catch (err) {
    if (!(err instanceof ZodError)) throw err;
    log(`assistant usage did not parse (context nudge blind): ${err.message}`);
    return;
  }
  if (tokens !== null) contextTokens = tokens;
}
const contextNudgeHook: HookCallback = (input) => {
  const t = options.contextNudge;
  // A subagent's tool result would put the note in the subagent's context.
  if (t === null || contextTokens === null || input.agent_id !== undefined)
    return Promise.resolve({});
  const next = nextNudge(lastNudgedBucket, contextTokens, t);
  lastNudgedBucket = next.lastBucket;
  if (!next.nudge) return Promise.resolve({});
  const text = contextNudgeText(contextTokens, contextWindow);
  log(`● context nudge: ${text}`);
  return Promise.resolve({
    hookSpecificOutput: {
      hookEventName: "PostToolUse" as const,
      additionalContext: text,
    },
  });
};

// ── Agent Bash sandbox: a refusal the agent can act on ──────────────────────
// A sandboxed command refused a write shows only its own error ("Operation
// not permitted"), with no note from the CLI. On a Bash result wording one —
// failed (`PostToolUseFailure`, the output in `error`) or not (`mkdir ~/x;
// echo done` exits 0: `PostToolUse`, in `tool_response`) — and
// denied by the kernel's own log, since a printed log words one too, the agent
// is told where the file should go, and the refusal is written as a `sandbox_refused`
// line the backend records as a report. Subagents' calls too: they write
// through the same sandbox. Bounded per process, so a loop cannot flood the
// events file; the hint is still given past the bound.
const MAX_SANDBOX_REFUSAL_EVENTS = 50;
let sandboxRefusalEvents = 0;
function bashOutputOf(input: HookInput): { text: string; failed: boolean } {
  if (input.hook_event_name === "PostToolUseFailure")
    return { text: input.error, failed: true };
  if (input.hook_event_name !== "PostToolUse")
    return { text: "", failed: false };
  const r = input.tool_response as { stdout?: unknown; stderr?: unknown };
  return {
    text: [r.stdout, r.stderr]
      .filter((x): x is string => typeof x === "string")
      .join("\n"),
    failed: false,
  };
}
/** When each running Bash call of a sandboxed session started (wall clock), by tool use id: since when its denials are read. */
const bashStartedAt = new Map<string, number>();
const bashStartHook: HookCallback = (input) => {
  if (
    options.bashSandbox !== null &&
    input.hook_event_name === "PreToolUse" &&
    input.tool_name === "Bash"
  )
    bashStartedAt.set(input.tool_use_id, Date.now());
  return Promise.resolve({});
};
const sandboxRefusalHook: HookCallback = async (input) => {
  const box = options.bashSandbox;
  if (
    box === null ||
    (input.hook_event_name !== "PostToolUse" &&
      input.hook_event_name !== "PostToolUseFailure") ||
    input.tool_name !== "Bash"
  )
    return {};
  const callStartedAt = bashStartedAt.get(input.tool_use_id);
  bashStartedAt.delete(input.tool_use_id);
  const { text, failed } = bashOutputOf(input);
  const worded = sandboxRefusalOf(text, failed);
  if (worded === null) return {};
  const typed = String(
    (input.tool_input as { command?: unknown }).command ?? "",
  );
  const command = clip(typed, 500);
  const call = { refusal: worded, output: text, failed, command: typed };
  // The words may be quoted (a printed log): what the kernel denied during
  // the call decides.
  const startedAt = performance.now();
  const read =
    callStartedAt === undefined
      ? {
          kind: "unreadable" as const,
          why: "the call's start was not seen",
        }
      : await kernelDenialsSince(callStartedAt, (denials) =>
          refusalRecorded({ ...call, denials }),
        );
  const readMs = Math.round(performance.now() - startedAt);
  const refusal =
    read.kind === "unreadable"
      ? worded
      : confirmedRefusal({ ...call, denials: read.denials });
  if (refusal === null) {
    log(`● no sandbox refusal, only its words (${readMs} ms): ${worded.line}`);
    return {};
  }
  const unconfirmed =
    read.kind === "unreadable"
      ? read.why
      : refusal.operation === null
        ? "the kernel's log holds no denial that is surely this one"
        : null;
  log(
    `● sandbox refusal (${unconfirmed === null ? `confirmed: ${refusal.operation ?? ""}` : `not confirmed: ${unconfirmed}`}, ${readMs} ms): ${refusal.line}`,
  );
  // A limit of the sandbox is nothing to correct: the agent is told, no more.
  if (
    !isSandboxLimit(refusal) &&
    sandboxRefusalEvents < MAX_SANDBOX_REFUSAL_EVENTS &&
    !closed
  ) {
    sandboxRefusalEvents++;
    emit({
      kind: "agent",
      payload: {
        event: "sandbox_refused",
        command,
        paths: refusal.paths,
        place: refusalPlaceOf(refusal, box.writePlaces, box.home),
        line: refusal.line,
        unconfirmed,
      },
    });
    if (sandboxRefusalEvents === MAX_SANDBOX_REFUSAL_EVENTS)
      log("● sandbox refusals: no more are recorded for this process");
  }
  return {
    hookSpecificOutput: {
      hookEventName: input.hook_event_name,
      additionalContext: sandboxRefusalHint({
        refusal,
        command,
        places: box.writePlaces,
        scratchDir: box.scratchDir,
        outputDir: box.outputDir,
        pushOutside: box.pushOutside,
      }),
    },
  };
};

/**
 * A push in a checkout older than the sandbox is refused before it runs
 * (`oldCheckoutPushRefusal`). The checkout is looked at on every push: the
 * agent rebases it mid-session.
 */
const oldCheckoutPushHook: HookCallback = (input) => {
  if (
    options.bashSandbox?.pushOutside !== true ||
    input.hook_event_name !== "PreToolUse" ||
    input.tool_name !== "Bash"
  )
    return Promise.resolve({});
  const reason = oldCheckoutPushRefusal(
    String((input.tool_input as { command?: unknown }).command ?? ""),
  );
  if (reason === null || existsSync(join(options.cwd, PUSH_READY_MARKER)))
    return Promise.resolve({});
  log("● push refused: the checkout is older than the sandbox");
  return Promise.resolve({
    hookSpecificOutput: {
      hookEventName: "PreToolUse",
      permissionDecision: "deny",
      permissionDecisionReason: reason,
    },
  });
};

// ── human log (agent.log) ──────────────────────────────────────────────────
const clip = (s: string, n = 200) => (s.length > n ? `${s.slice(0, n)}…` : s);
function log(line: string): void {
  process.stdout.write(`${new Date().toISOString().slice(11, 19)} ${line}\n`);
}
function logMessage(msg: SDKMessage): void {
  switch (msg.type) {
    case "system":
      if (msg.subtype === "init")
        log(
          `● session ${msg.session_id} · ${msg.model} · auth ${msg.apiKeySource}`,
        );
      return;
    case "assistant":
      for (const block of msg.message.content) {
        if (block.type === "text") log(block.text);
        else if (block.type === "tool_use")
          log(`⏺ ${block.name} ${clip(JSON.stringify(block.input))}`);
      }
      return;
    case "user":
      if (Array.isArray(msg.message.content))
        for (const block of msg.message.content)
          if (typeof block === "object" && block.type === "tool_result")
            log(
              `  ⎿ ${clip(typeof block.content === "string" ? block.content : JSON.stringify(block.content), 160)}`,
            );
      return;
    case "result":
      log(
        `● idle · ${msg.subtype} · ${msg.duration_ms} ms · $${msg.total_cost_usd.toFixed(4)}`,
      );
      return;
    case "auth_status":
    case "conversation_reset":
    case "prompt_suggestion":
    case "rate_limit_event":
    case "stream_event": // the partial message, streamed to subscribers
    case "tool_progress":
    case "tool_use_summary":
      // Recorded in events.jsonl; nothing a human reading the pane needs.
      return;
  }
}

// ── partial message: the message being streamed (thinking, text, tool calls), to `subscribe` connections ──
// Never written to events.jsonl: it is useless on replay, and the finished
// message lands in the transcript anyway. Kept in memory so a subscriber
// joining mid-message starts from what is already written.
let partial: PartialMessage | null = null;
// Cleared (interrupted, failed) and not yet followed by a new message: the SDK
// still streams the rest of the cleared message — an interrupt lands mid-block,
// and that block's `content_block_stop` arrives after the `clear`. Those frames
// belong to a message nobody will see, so they are dropped here, before the
// fold: folded, a `close` with no message threw and killed the agent on every
// Stop mid-block (2026-11-22, conv-1795388713-fqba21 — the Stop then waited
// 30 s for a result the dead agent never wrote, and a Rewind queued behind it).
let cleared = false;
const subscribers = new Set<Socket>();
function pushFrame(frame: PartialFrame): void {
  if (frame.type === "start") cleared = false;
  else if (cleared) return;
  if (frame.type === "clear") cleared = true;
  partial = applyPartialFrame(partial, frame);
  const line = JSON.stringify({ frame }) + "\n";
  for (const conn of subscribers) conn.write(line);
}
/** The message will never land (interrupted, failed): drop its blocks. */
function clearPartial(): void {
  if (partial !== null) pushFrame({ type: "clear" });
}

// ── input queue: socket turns → the SDK's streaming input ─────────────────
interface QueuedTurn {
  message: SDKUserMessage;
  turnId: string | null;
  text: string;
}
const pendingInput: QueuedTurn[] = [];
let wakeInput: (() => void) | undefined;
let closed = false;

// Handing a turn to the SDK is not the agent taking it: the SDK writes it to
// the CLI at once, and a busy CLI parks it in its command queue until the next
// tool boundary (folded into the running turn) or the turn's end. The CLI says
// when it really starts one — a `command_lifecycle` message (untyped in the
// SDK) naming our uuid — and only then is the turn `turn_started`. A CLI that
// never sends one (older than the lifecycle; known once its first `init` came
// with none seen) confirms at hand-off, as before.
const inCliQueue = new Map<string, QueuedTurn>();
// Every ledger turn id this process queued, with the uuid it went under: a `turn` is idempotent by its id.
// A backend whose `turn` timed out does not know whether it landed (an agent
// starved of CPU answers late), so it may send the same id again (the user's
// Retry); queueing it twice would type the message twice.
const queuedTurns = new Map<string, string>();
// Turn ids the CLI cancelled unread. It skips a message whose uuid it was
// already sent, silently (measured, SDK 0.3.354), so one sent again here goes
// under a fresh uuid, never its id's own.
const cancelledTurnIds = new Set<string>();
let cliReportsLifecycle: boolean | null = null;

function turnStarted(turn: QueuedTurn): void {
  emit({
    kind: "agent",
    payload: {
      event: "turn_started",
      turnId: turn.turnId,
      promptUuid: turn.message.uuid!,
      text: turn.text,
    },
  });
}

const CommandLifecycleSchema = z.object({
  type: z.literal("command_lifecycle"),
  command_uuid: z.string(),
  state: z.string(),
});

/** Confirms the turns the CLI's queue lifecycle says it took. */
function followCliQueue(msg: SDKMessage): void {
  const lifecycle = CommandLifecycleSchema.safeParse(msg);
  if (lifecycle.success) {
    cliReportsLifecycle = true;
    const { command_uuid: uuid, state } = lifecycle.data;
    const turn = inCliQueue.get(uuid);
    if (!turn) return;
    // `completed` without `started`: a command the CLI ran without a turn.
    if (state === "started" || state === "completed") {
      inCliQueue.delete(uuid);
      turnStarted(turn);
    } else if (state === "cancelled") {
      turnCancelled(turn);
      log(`✕ the CLI cancelled a queued turn: ${clip(turn.text)}`);
    }
    return;
  }
  if (
    cliReportsLifecycle === null &&
    msg.type === "system" &&
    msg.subtype === "init"
  ) {
    cliReportsLifecycle = false;
    log("● this CLI reports no command lifecycle: turns confirm at hand-off");
    for (const turn of inCliQueue.values()) turnStarted(turn);
    inCliQueue.clear();
  }
}

/**
 * The CLI will never take this turn: said to the backend, which sends it again
 * (it must then reach the CLI). Not while exiting, which fails what is queued.
 */
function turnCancelled({ message, turnId }: QueuedTurn): void {
  inCliQueue.delete(message.uuid!);
  if (turnId === null) return;
  queuedTurns.delete(turnId);
  cancelledTurnIds.add(turnId);
  if (closed) return;
  emit({ kind: "agent", payload: { event: "turn_unqueued", turnId } });
}

/** Runs in the SDK's `Query`, but missing from its types (0.3.354). */
interface CancelsQueued {
  /**
   * True: withdrawn unread. False: the CLI took it or is folding it in — or, in
   * rare cases, still drops it, which its `cancelled` lifecycle then says.
   */
  cancelAsyncMessage(uuid: string): Promise<boolean>;
}

/**
 * Take back every turn the CLI has not started. The CLI says of each whether
 * it was still unread; one it is taking stays with it, so no turn is both read
 * here and sent again. One it does not answer for in time may have been read:
 * said as such, never sent again by itself. Newest first: were the CLI to take one meanwhile, it
 * takes the oldest, and the order holds. Asked before the interrupt, never
 * after: the CLI starts the next queued turn in the same millisecond the
 * running one ends.
 */
async function withdrawQueued(): Promise<void> {
  // Not handed to the SDK yet. A turn with no id is nobody's to send again.
  for (const turn of pendingInput.filter((t) => t.turnId !== null)) {
    pendingInput.splice(pendingInput.indexOf(turn), 1);
    turnCancelled(turn);
  }
  const cli = session as typeof session & CancelsQueued;
  // Its lifecycle can come before the answer, and has then said it.
  const undecided = (turn: QueuedTurn) => inCliQueue.has(turn.message.uuid!);
  await withdrawFromCli(
    [...inCliQueue.values()].filter((t) => t.turnId !== null).reverse(),
    {
      cancel: (turn) => cli.cancelAsyncMessage(turn.message.uuid!),
      withdrawn: (turn) => {
        if (undecided(turn)) turnCancelled(turn);
      },
      unanswered: (turn, why) => {
        log(
          `✕ the CLI did not give back a queued turn (${why}): ${clip(turn.text)}`,
        );
        if (closed || turn.turnId === null || !undecided(turn)) return;
        emit({
          kind: "agent",
          payload: { event: "turn_unanswered", turnId: turn.turnId },
        });
      },
    },
  );
}

async function* inputStream(): AsyncGenerator<SDKUserMessage> {
  while (!closed) {
    const next = pendingInput.shift();
    if (next) {
      if (cliReportsLifecycle === false) turnStarted(next);
      else inCliQueue.set(next.message.uuid!, next);
      yield next.message;
      continue;
    }
    await new Promise<void>((resolve) => (wakeInput = resolve));
  }
}
/**
 * Queues a user turn; its uuid is the transcript entry's (rewind targets it).
 * A turn with a ledger id is queued under the id's own uuid
 * (`transcriptUuidOfTurn`), so its line is findable from the id alone — and
 * only once: an id already queued answers the same uuid, queueing nothing. One
 * the CLI cancelled gets a fresh uuid (`cancelledTurnIds`).
 */
function pushInput(text: string, turnId: string | null): string {
  const queued = turnId === null ? undefined : queuedTurns.get(turnId);
  if (queued !== undefined) {
    log(`› ${turnId} already queued, not typed again: ${clip(text)}`);
    return queued;
  }
  const uuid =
    turnId === null || cancelledTurnIds.has(turnId)
      ? crypto.randomUUID()
      : transcriptUuidOfTurn(turnIdKind.parse(turnId));
  if (turnId !== null) queuedTurns.set(turnId, uuid);
  pendingInput.push({
    message: {
      type: "user",
      uuid,
      message: { role: "user", content: promptContent(text) },
      parent_tool_use_id: null,
    },
    turnId,
    text,
  });
  log(`› ${clip(text)}`);
  wakeInput?.();
  return uuid;
}

// ── parked questions: canUseTool waits here for an `answer` or `dismiss` ──
type Verdict = { kind: "answer"; answer: AgentAnswer } | { kind: "dismiss" };
const parked = new Map<string, (verdict: Verdict) => void>();
/** The open requests, for `hello`: a backend that reconnects learns them without replaying. */
const openRequests = new Map<string, OpenRequest>();

function park(
  toolName: string,
  toolUseId: string,
  input: unknown,
  signal: AbortSignal,
): Promise<Verdict | undefined> {
  const requestId = crypto.randomUUID();
  const request: OpenRequest = { requestId, toolUseId, toolName, input };
  emit({ kind: "permission_request", payload: request });
  openRequests.set(requestId, request);
  log(
    `? ${toolName} ${clip(JSON.stringify(input))} — waiting for an answer (${requestId})`,
  );
  return new Promise<Verdict | undefined>((resolve) => {
    const settle = (
      outcome: "answered" | "dismissed" | "aborted",
      verdict: Verdict | undefined,
    ) => {
      if (!openRequests.delete(requestId)) return;
      parked.delete(requestId);
      emit({
        kind: "permission_resolved",
        payload: { requestId, toolUseId, outcome },
      });
      resolve(verdict);
    };
    parked.set(requestId, (verdict) =>
      settle(verdict.kind === "answer" ? "answered" : "dismissed", verdict),
    );
    signal.addEventListener("abort", () => settle("aborted", undefined));
  });
}

// Must stay set even under bypassPermissions: it still fires for
// AskUserQuestion, and without it the CLI removes AskUserQuestion from the
// tool set. Every other tool is allowed (bypass mode).
const canUseTool: CanUseTool = async (
  toolName,
  input,
  { signal, toolUseID },
): Promise<PermissionResult> => {
  if (toolName !== "AskUserQuestion")
    return { behavior: "allow", updatedInput: input };
  const verdict = await park(toolName, toolUseID, input, signal);
  if (!verdict)
    return { behavior: "deny", message: "The question was withdrawn." };
  if (verdict.kind === "dismiss")
    return {
      behavior: "deny",
      message:
        "The user dismissed the question and is sending a message instead.",
      interrupt: true,
    };
  return { behavior: "allow", updatedInput: { ...input, ...verdict.answer } };
};

// ── the session ───────────────────────────────────────────────────────────
// The CLI child, spawned here rather than by the SDK so the hard exit holds
// its handle: a CLI running a background task keeps going after its stdin
// closes (2026-10-20), so it would outlive an agent that SIGKILLs itself.
let cli: ChildProcessByStdio<Writable, Readable, null> | null = null;
const session = claudeQuery({
  env: sessionEnv,
  // The Agent SDK's bundled Claude Code the backend resolved.
  bin: options.claudeBin,
  prompt: inputStream(),
  options: {
    cwd: options.cwd,
    // Exactly the CLI's harness: its system prompt and the launch's settings
    // sources (CLAUDE.md, hooks, guards, MCP servers). The launch's own
    // instructions (a preprompt) are appended to the preset, never replace it.
    systemPrompt: {
      type: "preset",
      preset: "claude_code",
      ...(options.appendSystemPrompt
        ? { append: options.appendSystemPrompt }
        : {}),
    },
    settingSources: options.settingSources,
    settings,
    ...(options.mcpServers ? { mcpServers: options.mcpServers } : {}),
    ...(options.strictMcpConfig ? { strictMcpConfig: true } : {}),
    permissionMode: "bypassPermissions",
    allowDangerouslySkipPermissions: true,
    canUseTool,
    hooks: {
      PreToolUse: [{ hooks: [oldCheckoutPushHook, bashStartHook] }],
      // Seconds, above the bound of the refusal hook's log read (30 s).
      PostToolUse: [
        { hooks: [contextNudgeHook, sandboxRefusalHook], timeout: 60 },
      ],
      PostToolUseFailure: [{ hooks: [sandboxRefusalHook], timeout: 60 }],
    },
    // Stream events carry the text as the model writes it (the partial
    // message); they are folded here and never written to events.jsonl.
    includePartialMessages: true,
    enableFileCheckpointing: true,
    ...(options.model ? { model: options.model } : {}),
    // Thinking text is requested explicitly: under the SDK the CLI ignores
    // the `showThinkingSummaries` setting (the interactive CLI honours it), so
    // without the flag the API omits it and every thinking block arrives
    // empty. The flag, not `thinking: { display }`, so the CLI still picks
    // the thinking type per model. `chrome`: Claude-in-Chrome, which only the
    // interactive CLI enables by default — under the SDK it is off unless
    // asked for. The `prefer-agent-browser` guard (infra/mcp/browser) steers
    // its first use toward the agent browser.
    extraArgs: {
      "thinking-display": "summarized",
      chrome: null,
      ...(options.effort ? { effort: options.effort } : {}),
    },
    ...(options.resume ? { resume: options.resume } : {}),
    ...(options.resumeAt ? { resumeSessionAt: options.resumeAt } : {}),
    ...(options.resumeDropsTurn
      ? { resumeDropsTurn: options.resumeDropsTurn }
      : {}),
    ...(options.fork ? { forkSession: true } : {}),
    // A new session (fresh or forked) takes the id decided at launch; a
    // resumed one keeps its own (the SDK refuses `sessionId` with a plain
    // `resume`).
    ...(options.resume === null || options.fork
      ? { sessionId: options.sessionId }
      : {}),
    // Same argv, cwd, env and abort signal the SDK would spawn with — run
    // through `disclaim-exec` when the backend resolved it, and through the
    // conversation-named launcher when it made one: the disclaim makes the
    // launcher the responsible process, and the launcher names the process
    // after its own file and becomes the CLI — all in place (same pid, stdio
    // and signals). So a macOS permission prompt and Activity Monitor name
    // this conversation, not the gateway or a bare `claude`. Its stderr goes
    // straight to ours (agent.log).
    spawnClaudeCodeProcess: ({ command, args, cwd, env, signal }) => {
      const [bin, ...argv] = disclaimArgv(
        options.disclaimExec,
        execNamedArgv(options.namedLauncher, [command, ...args]),
      );
      log(
        `● spawning claude: ${[bin, ...argv.slice(0, argv.indexOf(command) + 1)].join(" ")}`,
      );
      cli = spawn(bin, argv, {
        cwd,
        env:
          shellPrefix === null
            ? { ...env, ...commandEnv }
            : { ...env, CLAUDE_CODE_SHELL_PREFIX: shellPrefix },
        signal,
        stdio: ["pipe", "pipe", "inherit"],
      });
      return cli;
    },
  },
});

// Readiness is the CLI's initialize, not `system/init` (which arrives only
// with the first turn).
let cliVersion: string | null = null;
let ready = false;
let markStarted!: () => void;
/**
 * Settles once `started` is written: `ready` is written after it, since
 * `started` resets what `ready` records (the projection's `cliVersion`, which
 * a launch waits on).
 */
const startedWritten = new Promise<void>((resolve) => {
  markStarted = resolve;
});
void Promise.all([session.initializationResult(), startedWritten]).then(
  ([init]) => {
    // The sign-in check of every launch: this initialize is the same answer
    // the availability probe reads (version and account), on the account this
    // agent runs as. Not signed in, the agent ends before `ready`, so the
    // launch waiting on it fails with this sentence (`AgentStartError`) —
    // instead of a first turn the API refuses. The backend's gate trusts its
    // last `ready` rather than starting a second Claude Code to ask the same
    // question (infra/claude-cli/availability § Freshness).
    // An answer without a version (`unreadable`) is no verdict on the sign-in.
    const claudeCode = statusOfInitialize(init);
    if (claudeCode.kind === "signed-out") {
      shutdown(claudeCodeBlockMessage(claudeCode));
      return;
    }
    cliVersion = init.claude_code_version ?? null;
    ready = true;
    emit({ kind: "agent", payload: { event: "ready", cliVersion } });
    log(`● ready · claude ${cliVersion ?? "?"}`);
    measureContext();
    checkOwnDisplayName();
  },
  (err: unknown) => {
    const why = err instanceof Error ? err.message : String(err);
    log(`● initialize failed: ${why}`);
    shutdown(`initialize failed: ${why}`);
  },
);

// ── Activity Monitor name: read back once the CLI is up ────────────────────
// The named launcher set it just before it became the CLI, and can only say
// so on stderr when it could not (bin/display-name.ts). Never awaited by the
// start: a name is cosmetic, so it neither delays nor stops an agent.
function checkOwnDisplayName(): void {
  const launcher = options.namedLauncher;
  const pid = cli?.pid;
  if (launcher === null || pid === undefined) return;
  const startedAt = performance.now();
  void checkDisplayName({
    pid,
    expected: basename(launcher),
    lsappinfo: LSAPPINFO === null ? null : lsAppInfoAt(LSAPPINFO),
  }).then((unset) => {
    const ms = Math.round(performance.now() - startedAt);
    if (unset === null) {
      log(`● display name checked (${String(ms)} ms)`);
      return;
    }
    log(
      `● display name not set: ${unset.cause}${unset.detail === null ? "" : ` — ${unset.detail}`} (${String(ms)} ms)`,
    );
    if (!closed) {
      emit({
        kind: "agent",
        payload: { event: "display_name_unset", ...unset },
      });
    }
  });
}

// ── context window: measured here, written as an event ──────────────────────
// The window moves when a turn ends (a compaction ends one too), so it is
// measured then — and once at ready, the setup a session starts with — and
// written as a `context_usage` line the backend records. No reader asks this
// process: on 2026-11-04 a host under duress starved an agent past the 10 s
// socket bound, and the read that asked it (once a second, per open tab)
// failed every time. Measures run one at a time, so lines land in the order
// they were taken.
let measuring: Promise<void> = Promise.resolve();
function measureContext(): void {
  measuring = measuring.then(async () => {
    if (closed) return;
    let payload: AgentLifecycle;
    try {
      const usage = await session.getContextUsage({ detail: "summary" });
      contextWindow = usage.rawMaxTokens;
      contextTokens = usage.totalTokens;
      payload = { event: "context_usage", usage };
    } catch (err) {
      payload = {
        event: "context_usage_failed",
        error: err instanceof Error ? err.message : String(err),
      };
      log(`context usage: ${payload.error}`);
    }
    // Nothing is numbered after `exited`: a measure the exit overtook is moot.
    if (!closed) emit({ kind: "agent", payload });
  });
}

// ── command socket ────────────────────────────────────────────────────────
async function run(cmd: AgentCommand): Promise<unknown> {
  switch (cmd.type) {
    case "hello": {
      if (cmd.version !== PROTOCOL_VERSION)
        throw new Error(
          `protocol mismatch: agent speaks ${PROTOCOL_VERSION}, backend ${cmd.version}`,
        );
      const reply: HelloReply = {
        version: PROTOCOL_VERSION,
        pid: process.pid,
        seq,
        ready,
        cliVersion,
        openRequests: [...openRequests.values()],
        stream: true,
        turnIds: true,
        mcpReconnect: true,
        effortLive: true,
      };
      return reply;
    }
    case "turn":
      return { promptUuid: pushInput(cmd.text, cmd.turnId) };
    case "interrupt":
      try {
        if (cmd.withdrawQueued) await withdrawQueued();
      } finally {
        // A withdrawal that throws does not cost the interrupt, nor does one
        // the CLI never answers (withdrawFromCli's bound).
        clearPartial();
        await session.interrupt();
      }
      return;
    case "answer": {
      const resolve = parked.get(cmd.requestId);
      if (!resolve) throw new Error(`no open request ${cmd.requestId}`);
      resolve({ kind: "answer", answer: cmd.answer });
      return;
    }
    case "dismiss": {
      const resolve = parked.get(cmd.requestId);
      resolve?.({ kind: "dismiss" });
      return { dismissed: resolve !== undefined };
    }
    case "setModel":
      return session.setModel(cmd.model);
    case "rewindFiles":
      return session.rewindFiles(cmd.userMessageId);
    case "reconnectMcp":
      return session.reconnectMcpServer(cmd.server);
    case "setEffort":
      return session.applyFlagSettings({
        effortLevel: cmd.effortLevel,
        ultracode: cmd.ultracode,
      });
    case "shutdown":
      setTimeout(() => shutdown("shutdown command"), 0);
      return;
    case "subscribe":
      throw new Error("subscribe is answered by the connection, not run");
  }
}

function serve(conn: Socket): void {
  let buf = "";
  // Replies go out in command order — the backend matches the n-th reply to
  // its n-th command — so each command waits for the one before it. A
  // `subscribe` joins the stream at its turn in that order: its snapshot
  // follows every earlier reply, and every frame follows the snapshot.
  let previous: Promise<void> = Promise.resolve();
  const reply = (r: CommandReply) => conn.write(JSON.stringify(r) + "\n");
  async function answer(line: string): Promise<void> {
    let json: unknown;
    try {
      json = JSON.parse(line);
    } catch (err) {
      if (!(err instanceof SyntaxError)) throw err;
      reply({ ok: false, error: `not JSON: ${err.message}` });
      return;
    }
    const parsed = AgentCommandSchema.safeParse(json);
    if (!parsed.success) {
      reply({ ok: false, error: parsed.error.message });
      return;
    }
    if (parsed.data.type === "subscribe") {
      reply({ ok: true, result: partial });
      subscribers.add(conn);
      return;
    }
    try {
      reply({ ok: true, result: await run(parsed.data) });
    } catch (err) {
      reply({
        ok: false,
        error: err instanceof Error ? err.message : String(err),
      });
    }
  }
  conn.on("data", (chunk) => {
    buf += chunk.toString();
    for (let nl = buf.indexOf("\n"); nl >= 0; nl = buf.indexOf("\n")) {
      const line = buf.slice(0, nl);
      buf = buf.slice(nl + 1);
      previous = previous.then(() => answer(line));
    }
  });
  conn.on("close", () => subscribers.delete(conn));
  conn.on("error", (err) => log(`socket client error: ${err.message}`));
}

rmSync(socketPath, { force: true });
const server = createServer(serve).listen(socketPath);
// `started` is written once the socket answers: the backend reads that line as
// "the agent is up" and asks it `hello` straight after. A failed listen is an
// `error` event with no listener — a crash, loud.
const listening = new Promise<void>((resolve) => {
  server.once("listening", () => resolve());
});

// ── exit ──────────────────────────────────────────────────────────────────
// The pid file says "this process is alive" to every backend, so it goes
// last: removed inside process.exit (its `exit` listeners are the point of no
// return), or by the hard exit just before its self-SIGKILL — never earlier.
//
// On 2026-10-20 one agent logged "exiting", reached process.exit(0) and kept
// running (no error, its read loop still relaying) — with its socket and pid
// file already gone, so no backend could see or stop it. The cause did not
// reproduce, so the exit cannot depend on it: a stalled exit is ended here, and
// reported with what it takes to find the cause.
//
// The hard exit below is JavaScript, so it cannot end an exit that wedged the
// JavaScript thread itself — inside process.exit, after the `exit` listener
// removed the pid file (conv-1794147656-9o6et2, 2026-11-08: ten days alive,
// invisible to every backend). That case is the exit watchdog's, a helper
// process armed before the pid file can go (`exit-watchdog.ts`): past
// WEDGED_EXIT_GRACE_S it samples this process, writes `exit_stalled`
// (`wedged`) and SIGKILLs the CLI and it.

/** How long (awake) process.exit may take before the hard exit ends the process. */
const EXIT_GRACE_MS = 5_000;
// `sample` records for 1 s, then symbolicates.
const SAMPLE_TIMEOUT_MS = 5_000;
/** The shutdown step reached, for an `exit_stalled` report. */
let stage = "running";
let exitReason = "";
/**
 * How long the exit watchdog waits once armed: past the in-process watchdog
 * and its sample (EXIT_GRACE_MS + SAMPLE_TIMEOUT_MS), so the hard exit, with
 * its fuller report, always gets the first try.
 */
const WEDGED_EXIT_GRACE_S = 30;
/** Started before the pid file is written; null until then. */
let exitWatchdog: ExitWatchdog | null = null;

/**
 * Arm the exit watchdog: from here, this process is gone within
 * WEDGED_EXIT_GRACE_S whatever its JavaScript does. Its stall line is
 * rendered now, since by the time it is needed nothing here may run.
 */
function armExitWatchdog(armedAt: string, reason: string): void {
  if (!exitWatchdog) return;
  const samplePath = join(dir, `exit-stall-wedged-${Date.now()}.txt`);
  const tail = (sampled: boolean): string =>
    JSON.stringify({
      t: Date.now(),
      kind: "agent",
      payload: {
        event: "exit_stalled",
        trigger: "wedged",
        reason,
        stage: armedAt,
        runtime: `bun ${process.versions.bun ?? "?"}`,
        cli: cli && {
          pid: cli.pid ?? null,
          exitCode: cli.exitCode,
          signalCode: cli.signalCode,
        },
        samplePath: sampled ? samplePath : null,
        sampleError: sampled ? null : "the exit watchdog's sample failed",
      },
    } satisfies EventBody & { t: number }).slice(1);
  exitWatchdog.arm({
    eventsPath,
    seqFloor: seq,
    samplePath,
    sampledTail: tail(true),
    unsampledTail: tail(false),
  });
}

function shutdown(reason: string): void {
  if (closed) return;
  closed = true;
  exitReason = reason;
  armExitWatchdog("shutdown began", reason);
  // Awake time: an exit the machine slept through is not a stalled one.
  armAwakeDeadline(EXIT_GRACE_MS, () => hardExit("watchdog", reason));
  stage = "log";
  log(`● exiting: ${reason}`);
  stage = "emit exited";
  emit({ kind: "agent", payload: { event: "exited", reason } });
  stage = "close socket";
  server.close();
  rmSync(socketPath, { force: true });
  stage = "close session";
  session.close();
  stage = "process.exit";
  // Typed `never`; on 2026-10-20 it returned.
  (process.exit as (code: number) => void)(0);
  hardExit("exit-returned", reason);
}
// A SIGTERM while exiting means the exit is taking too long: end it now. Not
// the default action — that would leave the CLI running, orphaned. (JS too
// stuck to run this is killed by the backend, CLI first.)
process.on("SIGTERM", () =>
  closed ? hardExit("sigterm", exitReason) : shutdown("SIGTERM"),
);
// Armed before the pid file goes: an exit that did not come through
// `shutdown` (an uncaught throw) is bounded too.
process.on("exit", () => {
  armExitWatchdog("exit listeners", exitReason || "exit without shutdown");
  removeExitFiles();
});

/**
 * What the agent leaves only while it lives: its pid file. The named launcher
 * its claude runs through stays, for the conversation's next start: it is a
 * file macOS scans on its first exec (syspolicyd, ~0.15 s for the helper's
 * 35 KB), and a copy the next start finds current is not re-made
 * (`cloneNamedBinary`). A copy a helper rebuild left behind is the reclaim job's
 * (`agent-dirs-reclaim.ts`, `pruneStaleClones`), as is the whole folder once
 * the conversation's workspace goes.
 */
function removeExitFiles(): void {
  rmSync(pidPath, { force: true });
}

/**
 * End a process whose exit stalled — loudly: capture what it was doing, write
 * an `exit_stalled` event (the backend reports it), then SIGKILL the CLI and
 * this process. Whatever the capture does, the kill runs.
 */
function hardExit(
  trigger: "exit-returned" | "watchdog" | "sigterm",
  reason: string,
): never {
  try {
    // A native stack sample of every thread, taken while still stalled.
    const samplePath = join(dir, `exit-stall-${Date.now()}.txt`);
    const sample = spawnSync(
      SAMPLE,
      [String(process.pid), "1", "-file", samplePath],
      { timeout: SAMPLE_TIMEOUT_MS, encoding: "utf8" },
    );
    const sampleError = sample.error
      ? sample.error.message
      : sample.status !== 0
        ? `sample exited ${String(sample.status ?? sample.signal)}: ${sample.stderr.trim()}`
        : null;
    const stalled = {
      event: "exit_stalled" as const,
      trigger,
      reason,
      stage,
      runtime: `bun ${process.versions.bun ?? "?"}`,
      cli: cli && {
        pid: cli.pid ?? null,
        exitCode: cli.exitCode,
        signalCode: cli.signalCode,
      },
      samplePath: sampleError ? null : samplePath,
      sampleError,
    };
    emit({ kind: "agent", payload: stalled });
    log(
      `● exit stalled (${trigger}, at ${stage}) — killing · ${sampleError ?? samplePath}`,
    );
  } finally {
    try {
      cli?.kill("SIGKILL");
      removeExitFiles();
    } finally {
      process.kill(process.pid, "SIGKILL");
    }
  }
  throw new Error("SIGKILL did not end the agent process");
}

await listening;
emit({
  kind: "agent",
  payload: {
    event: "started",
    pid: process.pid,
    resume: options.resume,
    resumeAt: options.resumeAt,
    fork: options.fork,
    account: args.account,
    turnIds: true,
  },
});
markStarted();
// The pid file is what says "running" to every backend counting agents (and
// on which account); a crash leaves it behind, so readers check the pid is
// alive.
// Before the pid file: whenever it is gone, the exit was armed first.
exitWatchdog = startExitWatchdog({
  graceSeconds: WEDGED_EXIT_GRACE_S,
  sampleBin: SAMPLE,
  sysctlBin: SYSCTL,
});
mkdirSync(dirname(pidPath), { recursive: true });
writeFileSync(pidPath, agentPidFileText(process.pid, args.account));
log(`● agent ${process.pid} · ${dir} · exit watchdog ${exitWatchdog.pid}`);
log(
  `● scheduling tier: ${tier.kind}${tier.kind === "unsupported" ? ` (${tier.reason})` : ""} · commands ${shellPrefix === null ? "inherit it" : "run darwinbg"}`,
);
if (options.prompt !== null)
  pushInput(options.prompt.text, options.prompt.turnId);

// The launch's last two instants (launch-timeline), once per process: its
// first streamed content — never on disk otherwise — and its first complete
// top-level reply (a failed request's synthetic message is not one).
let firstToken = false;
let firstMessage = false;
for await (const msg of session) {
  // Nothing is numbered after `exited`.
  if (closed) break;
  if (msg.type === "stream_event") {
    const frame = partialFrameOf(msg);
    if (frame) {
      // Content, not the `message_start` header that precedes it.
      if (!firstToken && frame.type !== "start") {
        firstToken = true;
        emit({ kind: "agent", payload: { event: "first_token" } });
      }
      pushFrame(frame);
    }
    continue;
  }
  emit({ kind: "sdk", payload: msg });
  if (
    !firstMessage &&
    msg.type === "assistant" &&
    msg.parent_tool_use_id === null &&
    msg.error === undefined
  ) {
    firstMessage = true;
    emit({ kind: "agent", payload: { event: "first_message" } });
  }
  followCliQueue(msg);
  recordUsage(msg, Date.now());
  trackContextTokens(msg);
  logMessage(msg);
  // A failed turn's message never lands in the transcript. A successful one
  // does, a few ms later: its text stays until the page sees it there.
  if (msg.type === "result" && msg.is_error) clearPartial();
  if (msg.type === "result") measureContext();
}
shutdown("SDK stream ended");
