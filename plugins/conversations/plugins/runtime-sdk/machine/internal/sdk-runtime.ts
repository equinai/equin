import { z } from "zod";
import { LiveEffortSchema, type LiveEffort } from "@plugins/conversations/core";
import type { BootStep } from "@plugins/framework/plugins/server-core/core";
import { awakeClock } from "@plugins/packages/plugins/deadline/core";
import type {
  AnswerPromptOptions,
  ConversationRuntime,
  OutgoingTurn,
  RuntimeInspection,
  StopResult,
  MayTakeBack,
  RuntimeSignal,
} from "@plugins/conversations/server";
import type { LaunchFragment } from "@plugins/conversations/plugins/workspace/server";
import {
  cliFlagFor,
  type ConversationModel,
} from "@plugins/conversations/plugins/model-provider/core";
import { getConversationRuntime } from "@plugins/tasks/plugins/tasks-core/server";
import type { EffortLevel } from "@plugins/conversations/plugins/effort-provider/core";
import { compactionHookEntry } from "@plugins/conversations/plugins/compaction-context/machine";
import { stopGateHookEntry } from "@plugins/conversations/plugins/stop-gate/machine";
import { recordReport } from "@plugins/reports/plugins/engine/server";
import { crashFieldsOf } from "@plugins/packages/plugins/error-subject/core";
import { noteClaudeCodeFailure } from "@plugins/infra/plugins/claude-cli/plugins/availability/server";
import {
  type AgentLaunchIntent,
  DismissReplySchema,
  type HelloReply,
  TurnReplySchema,
} from "../../core";
import {
  type LaunchSession,
  relaunchOptions,
  sdkLaunchOptions,
} from "../../server/internal/launch-options";
import { currentAgentRow, currentAgentRows } from "./agent-row-lease";
import { recordLostTurns } from "./lost-turns";
import { runningAgentIds } from "./agent-processes";
import { rowlessAgentIds } from "./agent-process";
import {
  followLaunch,
  catchUpNow,
  catchUpWithin,
  onEventsAppended,
  prepareLaunchRow,
  recordLaunchSession,
  signalNextBatch,
  startConsumer,
  waitForProjection,
} from "./consumer";
import { agentEventsExist } from "./paths";
import { readPromptLine } from "./rewind-anchor";
import {
  assertTranscriptGone,
  isUnwrittenFreshSession,
  setTranscriptAside,
} from "./start-over";
import {
  clearPendingRewind,
  readPendingRewind,
  writePendingRewind,
  type PendingRewind,
} from "./pending-rewind";
import type { AgentProjection } from "../../server/internal/reducer";
import {
  ProjectionTimeoutError,
  ProjectionWaitAbortedError,
} from "./projection-waits";
import {
  attachRunningAgents,
  awaitAgentExit,
  forgetAgentProcess,
  killAgentProcess,
  livePid,
  launchFolders,
  nextLaunchAccount,
  readAgentOptions,
  startAgentProcess,
  type StartedAgent,
} from "./agent-process";
import { recountAgentProcesses, runningAgentAccount } from "./agent-processes";
import {
  AgentNotRunningError,
  AgentUnresponsiveError,
  commandAgent,
  helloAgent,
} from "./socket-client";
import { watchPartialMessage } from "./partial-stream";
import { startOutcome, type StartOutcome } from "./start-outcome";
import { createUnresponsiveTracker } from "./unresponsive";
import { infoOf } from "./runtime-info";
import { withQuestionWithdrawnNote } from "@plugins/conversations/plugins/turn-ledger/core";

// The sdk runtime: one Agent SDK process per conversation (bin/agent.ts),
// started detached (agent-process.ts), so it outlives a backend restart.
// Commands go over the agent's socket; everything it does comes back as lines
// of its events.jsonl, which the consumer applies to the conversation's
// `conversations_ext_sdk_agent` row. Liveness is "does the socket answer
// `hello`?"; status is that row.

// The projection waits' bounds count awake time (projection-waits.ts).
// The agent answers `hello` within a second of starting; its CLI's initialize
// (readiness) takes a few more — far more under load, or on a cold cache.
const READY_TIMEOUT_MS = 60_000;
// Interrupt → the turn's `result`.
const INTERRUPT_SETTLE_MS = 30_000;
// `shutdown` → the agent process gone. Above the agent's own hard exit (5 s),
// so a kill here means even that did not run.
const EXIT_TIMEOUT_MS = 15_000;

// How long an inspect lets a projection behind the agent's head catch up
// before calling that conversation's state unverified.
const INSPECT_CATCH_UP_MS = 5_000;
// How long a launch lets a catch-up the agent's first appends woke settle
// before calling the consumer stalled — instead of sitting out
// READY_TIMEOUT_MS beside an agent that is up.
const LAUNCH_CATCH_UP_MS = 10_000;

const UnknownReplySchema = z.unknown();

// How long an agent may go without answering any `hello` before it is
// reported, in awake time (`awakeClock`: a stretch that began before a sleep
// is not 5 min old at the first miss after the wake). Above a host-duress spike (2026-10-30: ~4 min of load 180 on 18
// CPUs starved healthy agents past the 10 s bound); the reconcile sweep runs
// every minute, so a wedged agent is seen several times before this.
const UNRESPONSIVE_REPORT_MS = 5 * 60_000;
const unresponsive = createUnresponsiveTracker(UNRESPONSIVE_REPORT_MS);

/** The agent's `hello`, or `not-running`. Any other failure throws (state unknown). */
async function helloOf(id: string): Promise<HelloReply | "not-running"> {
  try {
    return await helloAgent(id);
  } catch (err) {
    if (err instanceof AgentNotRunningError) return "not-running";
    throw err;
  }
}

/** Whether the agent answers on its socket. Any other failure throws (state unknown). */
async function answersHello(id: string): Promise<boolean> {
  return (await helloOf(id)) !== "not-running";
}

/**
 * Ask the agent to exit and wait for the process to be gone; kill it when it
 * is not — and report the kill, which the agent's own exit should have made
 * unnecessary.
 */
async function stopAgent(id: string): Promise<void> {
  try {
    await commandAgent(id, { type: "shutdown" }, UnknownReplySchema);
  } catch (err) {
    // No socket (gone, or already exiting) or no reply (exiting, or wedged):
    // the wait below tells them apart.
    if (
      !(err instanceof AgentNotRunningError) &&
      !(err instanceof AgentUnresponsiveError)
    )
      throw err;
  }
  // Waits for the process, not its `exited` line: the agent writes that before
  // it exits — and on 2026-10-20 one never did.
  if ((await awaitAgentExit(id, EXIT_TIMEOUT_MS)) === "timeout") {
    await reportKill(
      id,
      await killAgentProcess(id),
      `it was still running ${String(EXIT_TIMEOUT_MS / 1000)} s after being told to stop`,
    );
    return;
  }
  await forgetAgentProcess(id);
}

async function reportKill(
  id: string,
  pid: number | null,
  why: string,
): Promise<void> {
  // Nothing alive: it was already gone, the normal case for "not answering".
  if (pid === null) return;
  await recordReport({
    kind: "crash",
    source: "server-caught",
    message: `SDK agent ${id}: stopping it took a SIGKILL of pid ${String(pid)} and its CLI — ${why}. Its own exit (shutdown, then the hard exit) should have ended it; its agent.log may say where it stopped`,
    data: { errorType: "SdkAgentKilled", label: "runtime-sdk.exit" },
  });
}

type AgentRow = NonNullable<Awaited<ReturnType<typeof currentAgentRow>>>;

/**
 * The live state of each of `ids` that is this DB's sdk conversation — read
 * at the agent's own head, or not at all. The projection is checked against
 * the seq the agent answers `hello` with; one behind it gets a bounded
 * catch-up, and one still behind after it is `unverified`: this backend is
 * not applying the agent's events (2026-10-25: a stalled consumer showed
 * `waiting` beside an agent running a build), so its row says nothing current.
 */
async function inspectAgents(
  ids: readonly string[],
): Promise<Map<string, RuntimeInspection>> {
  const out = new Map<string, RuntimeInspection>();
  const mine = await runningAgentIds(ids);
  if (mine.length === 0) return out;
  // Hello first, the rows after: a row read before the agent answered could
  // lag it by the lines written in between, and look behind when it is not.
  const hellos = await Promise.all(
    mine.map(async (id) => ({ id, hello: await probeHello(id) })),
  );
  for (const { id, hello } of hellos) await noteUnresponsive(id, hello);
  const rows = await currentAgentRows(mine);
  const inspected = await Promise.all(
    hellos.map(async ({ id, hello }) => ({
      id,
      inspection: await inspectAgent(id, rows.get(id), hello),
    })),
  );
  for (const { id, inspection } of inspected) {
    if (!inspection) continue;
    out.set(id, inspection);
    // The consumer signals only a batch that moves the reported state; the
    // batch that brings this one current must signal anyway, so the
    // reconciler clears its unverified mark then rather than at the sweep.
    if (inspection.kind === "unverified") signalNextBatch(id);
  }
  return out;
}

/**
 * One agent's `hello` for an inspect: its reply, `not-running`, or the
 * {@link AgentUnresponsiveError} of an agent that holds its socket but did not
 * reply — that one conversation's state is unknown, never the runtime's: a
 * throw here would mark every sdk conversation unverified and fail the pass
 * (2026-10-30: one agent starved by host duress did exactly that). Any other
 * failure throws.
 */
async function probeHello(
  id: string,
): Promise<HelloReply | "not-running" | AgentUnresponsiveError> {
  try {
    return await helloOf(id);
  } catch (err) {
    if (err instanceof AgentUnresponsiveError) return err;
    throw err;
  }
}

/** Track the agent's unanswered stretch; report it once it reaches the bound. */
async function noteUnresponsive(
  id: string,
  hello: HelloReply | "not-running" | AgentUnresponsiveError,
): Promise<void> {
  const now = awakeClock();
  const detail = hello instanceof AgentUnresponsiveError ? hello.message : null;
  const stretch = unresponsive.observe(id, now, detail);
  if (!stretch) return;
  await recordReport({
    kind: "sdk-agent-unresponsive",
    source: "server-caught",
    message: `SDK agent ${id}: no answer to hello for ${String(Math.round((now - stretch.since) / 1000))} s awake — ${stretch.detail}`,
    data: {
      conversationId: id,
      elapsedMs: now - stretch.since,
      detail: stretch.detail,
    },
  });
}

async function inspectAgent(
  id: string,
  row: AgentRow | undefined,
  hello: HelloReply | "not-running" | AgentUnresponsiveError,
): Promise<RuntimeInspection | null> {
  if (hello === "not-running" || !row) return null;
  if (hello instanceof AgentUnresponsiveError)
    return {
      kind: "unverified",
      reason: `the agent did not answer (${hello.message})`,
    };
  if (row.cursorSeq >= hello.seq) return { kind: "live", info: infoOf(row) };
  const behind = (cursorSeq: number): RuntimeInspection => ({
    kind: "unverified",
    reason: `the agent is at event ${String(hello.seq)}, but this backend has applied only up to ${String(cursorSeq)}`,
  });
  if ((await catchUpWithin(id, INSPECT_CATCH_UP_MS)) === "overdue")
    return behind(row.cursorSeq);
  const caughtUp = await currentAgentRow(id);
  if (!caughtUp) return null;
  return caughtUp.cursorSeq >= hello.seq
    ? { kind: "live", info: infoOf(caughtUp) }
    : behind(caughtUp.cursorSeq);
}

/**
 * Wait for the consumer to apply the agent's `started` line — the push that
 * the agent is up — then ask it `hello` once. `launchedAt` is when this launch
 * began: a projection still showing a predecessor's pid (its `exited` line not
 * applied yet) is not this start. Null when no launch is in hand (the readiness
 * waiters): any started agent counts.
 *
 * Every outcome is decided by one `hello` at the end, never by the projection
 * alone: on 2026-10-25 a stalled consumer never applied `started`, and the old
 * wait — which asked `hello` again only when the projection moved — sat out
 * its whole bound beside an agent that had answered all along. And the wait
 * itself ends early when catch-up is wedged: each append the watch hears gets
 * a bounded catch-up ({@link LAUNCH_CATCH_UP_MS}); one that does not settle
 * ends the wait, and the `hello` names the consumer behind.
 */
async function waitForStart(
  id: string,
  signal: AbortSignal,
  launchedAt: Date | null,
): Promise<StartOutcome> {
  // The probe: every append the agent makes (heard straight from the watch)
  // gets a bounded catch-up. One that does not settle means this backend is
  // not applying the agent's events — the wait stops there, in seconds, rather
  // than sitting out READY_TIMEOUT_MS. A push per append, never a poll.
  const wait = new AbortController();
  const callOff = () => wait.abort();
  if (signal.aborted) wait.abort();
  signal.addEventListener("abort", callOff);
  let stalled = false;
  let probeError: Error | null = null;
  let probing = false;
  const stopProbing = onEventsAppended(id, () => {
    if (probing) return;
    probing = true;
    void catchUpWithin(id, LAUNCH_CATCH_UP_MS).then(
      (r) => {
        probing = false;
        if (r === "overdue") {
          stalled = true;
          wait.abort();
        }
      },
      (err: unknown) => {
        probeError = err instanceof Error ? err : new Error(String(err));
        wait.abort();
      },
    );
  });
  let applied: boolean;
  try {
    await waitForProjection(
      id,
      (s) =>
        s.agentPid !== null &&
        (launchedAt === null ||
          (s.statusAt !== null && s.statusAt >= launchedAt)),
      READY_TIMEOUT_MS,
      "the agent's start",
      wait.signal,
    );
    applied = true;
  } catch (err) {
    if (!(err instanceof ProjectionWaitAbortedError)) {
      if (!(err instanceof ProjectionTimeoutError)) throw err;
      applied = false;
    } else if (probeError !== null) {
      throw probeError;
    } else if (stalled) {
      applied = false;
    } else {
      return { kind: "slow" };
    }
  } finally {
    stopProbing();
    signal.removeEventListener("abort", callOff);
  }
  let agentSeq: number | null;
  try {
    agentSeq = (await helloAgent(id)).seq;
  } catch (err) {
    if (!(err instanceof AgentNotRunningError)) throw err;
    agentSeq = null;
  }
  const cursorSeq = (await currentAgentRow(id))?.cursorSeq ?? 0;
  const outcome = startOutcome({ applied, agentSeq, cursorSeq });
  if (outcome.kind === "consumer-behind") {
    await recordReport({
      kind: "sdk-consumer-stalled",
      source: "server-caught",
      message: `SDK agent ${id}: it answers at seq ${String(outcome.agentSeq)}, but its row has applied only up to seq ${String(outcome.cursorSeq)} — this backend is not applying its events`,
      data: {
        conversationId: id,
        cursorSeq: outcome.cursorSeq,
        agentSeq: outcome.agentSeq,
      },
    });
  }
  return outcome;
}

/**
 * Ready = the agent's socket answers: it queues turns from then on, so nothing
 * waits on the CLI's initialize. A consumer behind the agent is reported (by
 * {@link waitForStart}) and still ready — the agent takes the turn.
 */
async function waitUntilReady(
  id: string,
  signal: AbortSignal,
): Promise<"ready" | "timeout"> {
  const outcome = await waitForStart(id, signal, null);
  return outcome.kind === "slow" ? "timeout" : "ready";
}

/** The agent process exited before it answered on its socket. */
class AgentStartError extends Error {
  constructor(
    readonly conversationId: string,
    readonly exitReason: string,
    readonly output: string,
  ) {
    super(
      `The agent process exited during startup (${exitReason})` +
        (output.trim() ? `: ${lastErrorLine(output)}` : " without any output"),
    );
    this.name = "AgentStartError";
  }
}

/**
 * The line that says what went wrong: Bun prints a crash as a code frame and
 * then `error: <message>`, so the last line naming an error, else the last line.
 */
function lastErrorLine(output: string): string {
  const lines = output
    .split("\n")
    .map((l) => l.trim())
    .filter(Boolean);
  const named = lines.findLast((l) => /^(\w*error\b|uncaught\b)/i.test(l));
  return named ?? lines.at(-1) ?? "";
}

/**
 * Start the agent and hold the launch until it is up, so an agent that dies on
 * start fails it with its own output, rather than leaving the row `starting`
 * for the status sweep to call stuck. A slow start is not a failure: one still
 * coming up at the deadline is left to the readiness waiters, as before. Nor is
 * a consumer behind the agent (reported by {@link waitForStart}): the agent is
 * up and took the launch prompt, and failing the launch would hand the turn
 * back to be sent a second time.
 */
async function launchAgent(
  id: string,
  options: AgentLaunchIntent,
): Promise<void> {
  const launchedAt = new Date();
  // Its directory is watched before the process starts: the agent writes its
  // first events before its pid file says it runs.
  await followLaunch(id, async () => {
    const started = await startAgentProcess(id, options);
    const stopWaiting = new AbortController();
    const outcome = await Promise.race([
      waitForStart(id, stopWaiting.signal, launchedAt),
      started.exited.then((reason) => ({ kind: "exited" as const, reason })),
    ]);
    stopWaiting.abort();
    if (outcome.kind === "exited") {
      throw new AgentStartError(id, outcome.reason, await started.output());
    }
    // Answering on its socket is not running: the agent then spawns its
    // Claude Code, which can die before its initialize answers (2026-11-10: a
    // clone named for a title ending in ".ts" was run by Bun as TypeScript).
    // The agent then exits, so the launch fails here, with its output — the
    // conversation reads "Failed to start" and the task's watcher hears why,
    // instead of a launch that "succeeded" and an agent that silently ended.
    // A slow start or a consumer behind is decided above; only a ready one
    // waits on its CLI.
    if (outcome.kind !== "ready") return;
    const cli = await waitForCliInitialize(id, started);
    // An agent can initialize and exit before this backend applied its
    // `ready` (closed at once): applied now, it ran.
    if (cli.kind === "exited" && !(await initializedAfterAll(id))) {
      // Its Claude Code died or found itself signed out (the agent's own
      // sign-in check): what the app last knew about Claude Code is older
      // than this evidence, so the status is re-asked — off this launch.
      noteClaudeCodeFailure();
      throw new AgentStartError(id, cli.reason, await started.output());
    }
  });
}

/** Every line the exited agent wrote is applied, and its CLI had initialized. */
async function initializedAfterAll(id: string): Promise<boolean> {
  await catchUpNow(id);
  return (await currentAgentRow(id))?.cliReady === true;
}

/**
 * This start's Claude Code answered its initialize (the agent's `ready`,
 * which the reducer records as the projection's `cliReady` — reset by every
 * `started`), or the agent process ended first. Still initializing at
 * {@link READY_TIMEOUT_MS} is `slow`: not a failure, as for the socket.
 */
async function waitForCliInitialize(
  id: string,
  started: StartedAgent,
): Promise<{ kind: "ready" | "slow" } | { kind: "exited"; reason: string }> {
  const stop = new AbortController();
  try {
    return await Promise.race([
      waitForProjection(
        id,
        (s) => s.cliReady,
        READY_TIMEOUT_MS,
        "its Claude Code's initialize",
        stop.signal,
      ).then(
        () => ({ kind: "ready" as const }),
        (err: unknown) => {
          if (
            err instanceof ProjectionTimeoutError ||
            err instanceof ProjectionWaitAbortedError
          )
            return { kind: "slow" as const };
          throw err;
        },
      ),
      started.exited.then((reason) => ({ kind: "exited" as const, reason })),
    ]);
  } finally {
    stop.abort();
  }
}

/**
 * The interrupted turn's `result` applied — or the agent gone first: an agent
 * that dies after the interrupt (2026-11-22: conv-1795388713-fqba21 crashed on
 * the interrupt's stream frames) never writes a result, and waiting out
 * {@link INTERRUPT_SETTLE_MS} held the conversation's lifecycle lock for 30 s —
 * the Stop failed, and a Rewind clicked meanwhile queued behind it for 25 s.
 * Gone, the projection is read as every line it wrote is applied: what Stop
 * decides from it (did the turn get a reply, which prompt to take back) is as
 * true of a dead agent as of one at rest.
 */
async function interruptSettled(
  id: string,
  interruptedAt: number,
): Promise<AgentProjection> {
  const stop = new AbortController();
  // Its outcome is always held, so the rejection the abort below causes when
  // the exit wins is consumed here, never unhandled.
  const settled = waitForProjection(
    id,
    (s) => s.cursorSeq > interruptedAt && !s.working,
    INTERRUPT_SETTLE_MS,
    "the interrupted turn's result",
    stop.signal,
  ).then(
    (s) => ({ kind: "settled" as const, s }),
    (err: unknown) => ({ kind: "failed" as const, err }),
  );
  let first;
  try {
    first = await Promise.race([
      settled,
      awaitAgentExit(id, INTERRUPT_SETTLE_MS, stop.signal).then((r) => ({
        kind: r,
      })),
    ]);
    // The exit watch's own bound ran out: the projection's bound, as long,
    // decides — it fails with the timeout, as before.
    if (first.kind === "timeout" || first.kind === "aborted")
      first = await settled;
  } finally {
    stop.abort();
  }
  if (first.kind === "settled") return first.s;
  if (first.kind === "failed") throw first.err;
  await catchUpNow(id);
  const row = await currentAgentRow(id);
  if (!row) throw new Error(`SDK agent ${id}: no agent row after its exit`);
  return row;
}

/**
 * The launch a running agent is relaunched with: its last one, on the model
 * its conversation is set to now. The row is the one authority on the model
 * (the user can switch it while the agent runs); the options file only says
 * what the running process was started with.
 */
async function nextLaunchOptions(id: string): Promise<AgentLaunchIntent> {
  const [previous, row] = await Promise.all([
    readAgentOptions(id),
    getConversationRuntime(id),
  ]);
  if (!row)
    throw new Error(`SDK agent ${id}: relaunched without a conversation row`);
  return { ...previous, model: cliFlagFor(row.model) };
}

/**
 * Before a turn reaches a running idle agent (no turn, no background tasks):
 * restart it on its session's end when a launch now would run it differently
 * — on another account (the user switched account), on another model (the
 * user switched the conversation's) or with other granted folders (the user
 * answered a request, removed an always-allowed one, a grant ended: an agent
 * reads its write list once, as it starts) — so every turn (typed, Resume,
 * Resume all) runs as a launch runs now.
 *
 * Two things are worth ending its background tasks for, and the turn telling
 * the agent says so: a folder it asked for (it waits on that answer), and one
 * the user closed on it (Close now: what it left running still writes there).
 * Everything else waits until they end.
 * When no account has room, the launch account is the agent's own: the turn
 * goes to it as is and the CLI answers with its limit notice.
 *
 * Not only after the agent's own turn hit the limit: an agent idle since
 * before its account ran out (waiting on the user) would otherwise take the
 * user's next message on the spent account, answer with the limit notice, and
 * move only on Resume (2026-11-11). An agent mid-turn or with background
 * tasks in flight is never restarted under them; the turn goes to it as is,
 * and the first turn after they end moves it.
 *
 * A model is moved by a restart, not the SDK's live `setModel`: a process
 * keeps the Claude Code build it started with, which may predate the model.
 *
 * Which account the agent is on is read from its own pid file, never from the
 * stop row's copy: a stale copy naming the launch account would keep the
 * agent on its spent one, every Resume answered by the limit notice again
 * (conv-1793965643-wr9rnk, 2026-11-10). An agent not running has nothing to
 * move — its next launch picks both.
 */
async function moveToNextLaunch(id: string): Promise<void> {
  await catchUpNow(id);
  const row = await currentAgentRow(id);
  if (!row?.sessionId || row.working) return;
  const agent = await runningAgentAccount(id);
  if (agent.kind === "not-running") return;
  const [running, granted] = await Promise.all([
    readAgentOptions(id),
    launchFolders(id),
  ]);
  const has = (path: string) => running.grantedFolders.includes(path);
  // Unreadable is not "none": the agent keeps the folders it has.
  const folders =
    granted.kind === "read"
      ? granted.folders
      : running.grantedFolders.map((path) => ({ path, asked: false }));
  const closed =
    granted.kind === "read" &&
    granted.closed.some((p) => has(p) && !folders.some((f) => f.path === p));
  const asked = folders.some((f) => f.asked && !has(f.path));
  if (row.backgroundTasks > 0 && !asked && !closed) return;
  const [next, account] = await Promise.all([
    nextLaunchOptions(id),
    nextLaunchAccount(),
  ]);
  const sameFolders =
    folders.length === running.grantedFolders.length &&
    folders.every((f) => has(f.path));
  if (account === agent.account && next.model === running.model && sameFolders)
    return;
  // A session the agent started fresh that has written nothing yet is started
  // over again, never resumed: Claude Code has no conversation under it, and a
  // failed `--resume` here would also leave launch.json naming a resume of it.
  const relaunch = relaunchOptions(next, {
    kind: (await isUnwrittenFreshSession(id, next.cwd, row.sessionId))
      ? "start-over"
      : "resume",
    id: row.sessionId,
  });
  await stopAgent(id);
  await recordLaunchSession(id, relaunch.sessionId);
  await launchAgent(id, relaunch);
}

type CreateOptions = NonNullable<Parameters<ConversationRuntime["create"]>[3]>;

/**
 * A turn to drop that is not its session's first: there is a message to resume
 * at. A first turn is no rewind — its session starts over
 * ({@link takeBackFirstTurn}).
 */
type AnchoredRewind = PendingRewind & { anchorUuid: string };

type RewoundLaunch =
  /** The agent runs, the turn dropped from its session. */
  | { kind: "dropped" }
  /**
   * The rewound start failed (`err`) but the session resumed plainly: the
   * agent runs with the turn KEPT in its session, the drop no longer owed.
   */
  | { kind: "kept"; err: Error }
  /**
   * Neither start ran (`err`, then `plain`): the agent is down and the drop
   * stays owed to the next start of the session (pending-rewind.ts).
   */
  | { kind: "owed"; err: Error; plain: Error };

/**
 * Start `id` with `rewind`'s turn dropped from its session (`rewound`), owed
 * as its pending rewind until a start settles it. When that start fails the
 * session is resumed plainly (`plain`), as the SDK asks of a refused drop —
 * and of any other failure too: a drop that keeps failing while Claude Code
 * itself starts must not keep the conversation from ever resuming. Only when
 * nothing starts is the drop left owed.
 */
async function launchRewound(
  id: string,
  rewind: AnchoredRewind,
  previous: AgentLaunchIntent,
  // A `create` carries its own first prompt to either start; a Stop has none.
  prompt: AgentLaunchIntent["prompt"] = null,
): Promise<RewoundLaunch> {
  const rewound = {
    ...relaunchOptions(previous, {
      kind: "rewind",
      id: rewind.sessionId,
      anchorUuid: rewind.anchorUuid,
      promptUuid: rewind.promptUuid,
    }),
    prompt,
  };
  const plain = {
    ...relaunchOptions(previous, { kind: "resume", id: rewind.sessionId }),
    prompt,
  };
  await writePendingRewind(id, rewind);
  await recordLaunchSession(id, rewound.sessionId);
  try {
    // The same launch wait as every start: a projection still showing the
    // predecessor's pid (its `exited` line not applied yet) is not this start.
    await launchAgent(id, rewound);
    await clearPendingRewind(id);
    return { kind: "dropped" };
  } catch (err) {
    if (!(err instanceof Error)) throw err;
    try {
      await launchAgent(id, plain);
    } catch (plainErr) {
      if (!(plainErr instanceof Error)) throw plainErr;
      return { kind: "owed", err, plain: plainErr };
    }
    await clearPendingRewind(id);
    // The evidence the SDK asks to keep: the CLI's own words.
    await recordReport({
      kind: "crash",
      source: "server-caught",
      message: `SDK agent ${id}: dropping turn ${rewind.promptUuid} from session ${rewind.sessionId} (resumed at ${String(rewind.anchorUuid)}) failed, so the session was resumed with the turn kept — ${err.message}`,
      data: { ...crashFieldsOf(err), label: "runtime-sdk.rewind" },
    });
    return { kind: "kept", err };
  }
}

/**
 * Stop taking back the turn that opened its session, once its transcript is set
 * aside (by `stop`, before the agent stops): the agent is stopped and nothing in
 * the session is kept, so it starts over under its own id — the move IS the
 * drop, so nothing is owed whether the start runs or not. A new id would leave
 * the conversation's row on the old one until the new session wrote a line,
 * and a close and resume before that resumed the old transcript with the
 * taken-back turn in it. Failed, the agent is down and the next start starts
 * the same session over ({@link isUnwrittenFreshSession}: the set-aside copy).
 */
async function takeBackFirstTurn(
  id: string,
  previous: AgentLaunchIntent,
  turn: { sessionId: string; promptUuid: string; sends: readonly string[] },
): Promise<StopResult> {
  try {
    // The move is done: from here every failure still hands the turn back.
    await stopAgent(id);
    // An owed drop of an earlier turn of this session went with its file.
    await clearPendingRewind(id);
    await recordLaunchSession(id, turn.sessionId);
    await assertTranscriptGone(id, previous.cwd, turn.sessionId);
    await launchAgent(
      id,
      relaunchOptions(previous, { kind: "start-over", id: turn.sessionId }),
    );
  } catch (err) {
    if (!(err instanceof Error)) throw err;
    await recordReport({
      kind: "crash",
      source: "server-caught",
      message: `SDK agent ${id}: Stop took turn ${turn.promptUuid} back (the first of session ${turn.sessionId}, set aside), but the agent could not be started over — ${err.message}`,
      data: { ...crashFieldsOf(err), label: "runtime-sdk.stop" },
    });
    return {
      returnedPromptUuids: turn.sends,
      relaunchFailure: `The agent could not be restarted: ${err.message}. The stopped message is out of the conversation.`,
    };
  }
  return { returnedPromptUuids: turn.sends, relaunchFailure: null };
}

/**
 * The session a `create` launches, from the server's options: a fork, a resume,
 * a start-over (asked for, or a resume of a session that has nothing to
 * resume), or a conversation's first start.
 */
async function createSession(
  id: string,
  cwd: string,
  opts: CreateOptions | undefined,
  pending: PendingRewind | null,
): Promise<LaunchSession> {
  const { resumeSessionId, forkSession, freshSessionId } = opts ?? {};
  if (freshSessionId !== undefined) {
    if (resumeSessionId !== undefined)
      throw new Error(
        `SDK agent ${id}: a start-over of session ${freshSessionId} cannot also resume ${resumeSessionId}`,
      );
    return { kind: "start-over", id: freshSessionId };
  }
  if (resumeSessionId === undefined) {
    if (forkSession)
      throw new Error(`SDK agent ${id}: a fork names no session to fork`);
    return { kind: "new" };
  }
  if (forkSession) return { kind: "fork", from: resumeSessionId };
  // A session this agent last started fresh and that never wrote a line is
  // started over, not resumed: Claude Code has no conversation under it.
  if (await isUnwrittenFreshSession(id, cwd, resumeSessionId))
    return { kind: "start-over", id: resumeSessionId };
  // An owed drop of the session's FIRST turn (a Stop before first turns
  // started over, task-1797609981): nothing in the session is kept.
  if (pending?.sessionId === resumeSessionId && pending.anchorUuid === null) {
    await setTranscriptAside(id, cwd, resumeSessionId);
    // The move is the drop; a retry of this start finds the set-aside copy.
    await clearPendingRewind(id);
    return { kind: "start-over", id: resumeSessionId };
  }
  return { kind: "resume", id: resumeSessionId };
}

async function sendTurn(id: string, turn: OutgoingTurn): Promise<void> {
  await moveToNextLaunch(id);
  await commandAgent(
    id,
    { type: "turn", turnId: turn.turnId, text: turn.text },
    TurnReplySchema,
  );
  // The agent queued it; the ledger confirms it on the `turn_started` event.
}

/**
 * The launch's `--effort` value as a live level: null (the model's default)
 * when it was launched without one. A value the CLI would not take is a
 * broken options file, not a level to guess.
 */
function launchEffortLevel(
  effort: string | null,
): Exclude<LiveEffort, "as-launched"> | null {
  if (effort === null) return null;
  const level = LiveEffortSchema.exclude(["as-launched"]).safeParse(effort);
  if (!level.success)
    throw new Error(
      `SDK agent: launch effort ${JSON.stringify(effort)} is not a level`,
    );
  return level.data;
}

export const sdkRuntime: ConversationRuntime = {
  id: "sdk",

  async list() {
    const running = await runningAgentIds();
    unresponsive.retain(running);
    const live = await inspectAgents(running);
    // An agent whose row is gone is listed too, so the reconciler's sweep —
    // which stops every listed agent no active row claims — stops it.
    for (const id of await rowlessAgentIds())
      live.set(id, {
        kind: "unverified",
        reason: "its conversation row is gone",
      });
    // An agent gone mid-turn without exiting: its turn is recorded stopped.
    await recordLostTurns(running);
    // The reconciler's pass is also what notices an agent killed outright (its
    // pid file left behind, no watch event).
    recountAgentProcesses();
    return live;
  },

  async inspect(ids) {
    try {
      return await inspectAgents(ids);
    } catch (err) {
      // The reconciler marks every one of them unverified: their next applied
      // batch must wake it to clear that, whatever the batch moves.
      for (const id of ids) signalNextBatch(id);
      throw err;
    }
  },

  async subscribe(onSignal: (signal: RuntimeSignal) => void, step: BootStep) {
    await step("attach", () => attachRunningAgents());
    const stop = await startConsumer(onSignal, step);
    return () => void stop();
  },

  async isRunning(id: string) {
    return answersHello(id);
  },

  async create(
    id: string,
    cwd: string,
    launch: LaunchFragment,
    opts?: {
      prompt?: OutgoingTurn;
      appendSystemPrompt?: string;
      model?: ConversationModel;
      effort?: EffortLevel;
      resumeSessionId?: string;
      forkSession?: boolean;
      freshSessionId?: string;
    },
  ): Promise<void> {
    // Idempotent under durable-job retry: a live agent already took the launch.
    if (await this.isRunning(id)) return;
    // A Stop whose relaunch failed took the turn back without dropping it
    // from the session: this start, resuming that session, owes the drop.
    const pending = await readPendingRewind(id);
    const session = await createSession(id, cwd, opts, pending);
    if (session.kind === "start-over")
      await assertTranscriptGone(id, cwd, session.id);
    const options = sdkLaunchOptions({
      cwd,
      launch,
      hookEntries: {
        compaction: await compactionHookEntry(),
        stopGate: await stopGateHookEntry(),
      },
      model: opts?.model,
      effort: opts?.effort,
      session,
      prompt: opts?.prompt,
      appendSystemPrompt: opts?.appendSystemPrompt,
    });
    const fresh = !(await agentEventsExist(id));
    await prepareLaunchRow(id, cwd, !fresh, options.sessionId);
    // That session started over under its own id (a rewind to the first
    // message, or the owed drop was of its first turn): the turn owed a drop
    // is gone with the file, and a drop applied to the session started now
    // would name lines it does not hold.
    if (
      pending !== null &&
      session.kind === "start-over" &&
      session.id === pending.sessionId
    )
      await clearPendingRewind(id);
    if (
      pending === null ||
      session.kind !== "resume" ||
      session.id !== pending.sessionId
    ) {
      await launchAgent(id, options);
      return;
    }
    if (pending.anchorUuid === null)
      throw new Error(
        `SDK agent ${id}: an owed drop of session ${pending.sessionId}'s first turn reached a resume — it starts over (createSession)`,
      );
    const outcome = await launchRewound(
      id,
      { ...pending, anchorUuid: pending.anchorUuid },
      options,
      options.prompt,
    );
    // `kept`: the agent runs, the turn still in its session although its
    // text went back to the draft — reported by launchRewound; the start
    // itself succeeded.
    if (outcome.kind === "owed") throw outcome.plain;
  },

  async delete(id: string) {
    await stopAgent(id);
  },

  send: sendTurn,

  async interrupt(id: string) {
    await commandAgent(id, { type: "interrupt" }, UnknownReplySchema);
  },

  async stop(id: string, mayTakeBack: MayTakeBack): Promise<StopResult> {
    await catchUpNow(id);
    const before = await currentAgentRow(id);
    if (!before?.working)
      return { returnedPromptUuids: [], relaunchFailure: null };
    const interruptedAt = before.cursorSeq;
    // The turns queued behind it come back as `turn_unqueued` events, on disk
    // before this reply. Applied here, not left to the settle below: a turn
    // that ended by itself just before the interrupt has already settled.
    await commandAgent(
      id,
      { type: "interrupt", withdrawQueued: true },
      UnknownReplySchema,
    );
    await catchUpNow(id);
    const settled = await interruptSettled(id, interruptedAt);
    // A turn the agent has begun answering (an assistant message or a tool result) stays.
    if (settled.turnReplied || !settled.lastPromptUuid) {
      return { returnedPromptUuids: [], relaunchFailure: null };
    }
    // Asked of the send alone first: one that stays needs no line read.
    if (!(await mayTakeBack([settled.lastPromptUuid])))
      return { returnedPromptUuids: [], relaunchFailure: null };
    if (!settled.sessionId) {
      throw new Error(
        `SDK agent ${id}: cannot take the stopped turn back — no session id yet`,
      );
    }
    const previous = await nextLaunchOptions(id);
    const line = await readPromptLine(
      previous.cwd,
      settled.sessionId,
      settled.lastPromptUuid,
    );
    // Folded into a turn already under way: it stays with that turn.
    if (line === null)
      return { returnedPromptUuids: [], relaunchFailure: null };
    // The line goes as a whole, with every send the CLI merged into it.
    if (line.sends.length > 1 && !(await mayTakeBack(line.sends)))
      return { returnedPromptUuids: [], relaunchFailure: null };
    const { anchorUuid } = line;
    // The session's first turn: its transcript is set aside before anything
    // changes, so a move that fails leaves the agent running, turn kept.
    if (anchorUuid === null) {
      await setTranscriptAside(id, previous.cwd, settled.sessionId);
      return takeBackFirstTurn(id, previous, {
        sessionId: settled.sessionId,
        promptUuid: line.uuid,
        sends: line.sends,
      });
    }
    await stopAgent(id);
    const rewind: AnchoredRewind = {
      sessionId: settled.sessionId,
      anchorUuid,
      promptUuid: line.uuid,
    };
    const outcome = await launchRewound(id, rewind, previous);
    switch (outcome.kind) {
      case "dropped":
        return { returnedPromptUuids: line.sends, relaunchFailure: null };
      case "kept":
        // Still in the session: handing its text back too would send it twice.
        return {
          returnedPromptUuids: [],
          relaunchFailure: `Taking the message back out of the conversation failed (${outcome.err.message}), so it stays in it; the agent was restarted with it.`,
        };
      case "owed":
        // Returned, the drop owed to the next start (pending-rewind.ts): the
        // user's text is never lost, and never sent twice.
        await recordReport({
          kind: "crash",
          source: "server-caught",
          message: `SDK agent ${id}: Stop took turn ${rewind.promptUuid} back, but the agent could not be relaunched — ${outcome.err.message}; nor resumed plainly — ${outcome.plain.message}. The drop is owed to its next start`,
          data: { ...crashFieldsOf(outcome.plain), label: "runtime-sdk.stop" },
        });
        return {
          returnedPromptUuids: line.sends,
          relaunchFailure: `The agent could not be restarted: ${outcome.plain.message}. The stopped message is taken out of the conversation when the agent next starts.`,
        };
    }
  },

  async answerPrompt(
    id: string,
    turn: OutgoingTurn,
    { explainWithdrawal }: AnswerPromptOptions,
  ) {
    // Withdraw every question the agent holds (denied, the turn interrupted),
    // then the text goes as a normal turn.
    const hello = await helloAgent(id);
    let withdrew = false;
    for (const request of hello.openRequests) {
      const { dismissed } = await commandAgent(
        id,
        { type: "dismiss", requestId: request.requestId },
        DismissReplySchema,
      );
      withdrew ||= dismissed;
    }
    // Appended, so the message keeps its own first line; the note tells the
    // agent the CLI's "doesn't want to proceed" text is no refusal
    // (turn-ledger's question-withdrawn.ts).
    await sendTurn(
      id,
      withdrew && explainWithdrawal
        ? { ...turn, text: withQuestionWithdrawnNote(turn.text) }
        : turn,
    );
  },

  waitUntilReady,

  watchPartial: watchPartialMessage,

  async reconnectMcp(id: string, server: string) {
    try {
      // An agent started before the command existed keeps its connection
      // until its next relaunch, which connects afresh.
      if (!(await helloAgent(id)).mcpReconnect) return "unsupported";
      await commandAgent(id, { type: "reconnectMcp", server }, z.undefined());
      return "reconnected";
    } catch (err) {
      if (err instanceof AgentNotRunningError) return "not-running";
      throw err;
    }
  },

  async setEffort(id: string, level: LiveEffort) {
    try {
      // An agent started before the command existed keeps its launch level
      // until its next relaunch.
      if (!(await helloAgent(id)).effortLive) return "unsupported";
      const launch = await readAgentOptions(id);
      const ultracode = launch.settings.ultracode === true;
      const effortLevel =
        level === "as-launched" ? launchEffortLevel(launch.effort) : level;
      await commandAgent(
        id,
        { type: "setEffort", effortLevel, ultracode },
        z.undefined(),
      );
      return "applied";
    } catch (err) {
      if (err instanceof AgentNotRunningError) return "not-running";
      throw err;
    }
  },

  // The agent's own pid file is the one authority on its account (see
  // `runningAgentAccount`).
  async runningAccount(id: string) {
    const agent = await runningAgentAccount(id);
    return agent.kind === "running" ? agent.account : null;
  },

  // The same pid file, its pid proven to be this conversation's agent (its
  // argv names the file): a file a killed agent left behind can name a pid
  // the system has since given to another process.
  async runningAccountSince(id: string) {
    const agent = await runningAgentAccount(id);
    if (agent.kind !== "running" || agent.account === null) return null;
    if ((await livePid(id)) !== agent.pid) return null;
    return { account: agent.account, since: agent.since };
  },
};
