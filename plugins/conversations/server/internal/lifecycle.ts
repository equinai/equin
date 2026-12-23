import {
  CONVERSATIONS_CATEGORY_ID,
  SYSTEM_CATEGORY_ID,
} from "../../core/task-category";
import { rename } from "node:fs/promises";
import { dirname, join } from "node:path";
import {
  createTask,
  createAttempt,
  getAttemptRow,
  insertConversation,
  attemptHasOpenRunner,
  getConversation,
  getConversationRuntime,
  updateConversation,
  markConversationClosed,
  updateTask,
  setConversationHibernated,
  claimHibernatedResume,
  withTaskStatusBatch,
  conversationCreated,
  workspaceOfAttemptLookup,
  type DbExecutor,
} from "@plugins/tasks/plugins/tasks-core/server";
import type { EmitTx } from "@plugins/infra/plugins/events/server";
import {
  MandateIdSchema,
  type MandateId,
  type MandateRef,
} from "@plugins/tasks/plugins/orchestration/plugins/mandate/plugins/policy/core";
import { interactiveMandate } from "@plugins/tasks/plugins/mandate-presets/core";
import type {
  ConversationLaunch,
  TaskFiling,
} from "@plugins/tasks/plugins/tasks-core/core";
import type { PluginId } from "@plugins/framework/plugins/plugin-id/core";
import { createKeyedMutex } from "@plugins/packages/plugins/keyed-mutex/core";
import { withInlineLaunch } from "./inline-launch";
import { Runtime, type ConversationRuntime } from "./runtime";
import {
  DEFAULT_CONVERSATION_RUNTIME,
  type ConversationRuntimeId,
} from "@plugins/conversations/plugins/runtime-catalog/core";
import {
  assertClaudeCodeReady,
  checkLaunchReadiness,
} from "@plugins/infra/plugins/claude-cli/plugins/availability/server";
import { claudeCodeBlockMessage } from "@plugins/infra/plugins/claude-cli/plugins/availability/core";
import { getModelCatalog } from "@plugins/conversations/plugins/model-provider/plugins/catalog/server";
import {
  DEFAULT_MODEL_CHOICE,
  requireModel,
  type ConversationModel,
  type ModelChoice,
} from "@plugins/conversations/plugins/model-provider/core";
import type {
  Conversation,
  ConversationKind,
} from "@plugins/tasks/plugins/tasks-core/core";
import { conversationName } from "@plugins/tasks/plugins/tasks-core/core";
import {
  attemptIdKind,
  conversationIdKind,
} from "@plugins/tasks/plugins/task-ids/core";
import {
  runInRootContext,
  runTracked,
} from "@plugins/infra/plugins/runtime-profiler/core";
import { recordNotification } from "@plugins/shell/plugins/notifications/server";
import type { NotificationAction } from "@plugins/shell/plugins/notifications/core";
import { conversationRoute } from "@plugins/conversations/core";
import { agentManagerApp } from "@plugins/apps/plugins/agent-manager/plugins/shell/core";
import {
  DEFAULT_WORKSPACE,
  type WorkspaceSpec,
} from "@plugins/conversations/plugins/workspace/core";
import {
  Workspace,
  parseWorkspaceSpec,
  type WorkspaceAt,
} from "@plugins/conversations/plugins/workspace/server";
import {
  acceptTurn,
  recordUntypedDrafts,
  returnTurnsByPromptUuids,
  returnTurnsSince,
} from "@plugins/conversations/plugins/turn-ledger/server";
import { turnIdKind } from "@plugins/conversations/plugins/turn-ledger/core";
import { launchWithHeldTurn } from "./turns";
import { spawnConversationJob } from "./spawn-job";
import { spawnFailures } from "@plugins/conversations/plugins/spawn-failure/server";
import { deliverHeldTurnsJob } from "./deliver-held-turns-job";
import { resolveAttachmentRefs } from "./resolve-prompt-attachments";
import { resolvePrepromptItem } from "@plugins/conversations/plugins/preprompts/server";
import {
  getConversationPreprompt,
  recordConversationPreprompt,
  type ConversationPrepromptSnapshot,
} from "@plugins/conversations/plugins/conversation-preprompt/server";
import { getTaskPreprompt } from "@plugins/tasks/plugins/task-preprompt/server";
import { getTaskEffort } from "@plugins/tasks/plugins/task-effort/server";
import { resolveTaskWorkspace } from "@plugins/conversations/plugins/workspace/plugins/launch-option/server";
import type { EffortLevel } from "@plugins/conversations/plugins/effort-provider/core";
import { setTaskCategory } from "@plugins/tasks/plugins/task-category/server";
import { spawnSystemPrompt } from "./spawn-system-prompt";
import { databaseForkedAt } from "@plugins/database/plugins/fork-point/server";
import { isOwnConversation } from "./conversation-ownership";
import type {
  ResumeBlocked,
  ResumeBlockedReason,
  ResumeOutcome,
} from "../../core/resume-outcome";
import { serializeTranscript } from "./claude-transcript";
import { cutDraft } from "./turn-draft";
import { locateTranscriptCut, type LocateCutRefusal } from "./locate-cut";
import type { RewindOutcome, RewindPreview } from "../../core/rewind";
import { isTurnRunning } from "../../core/status";

// The runtime a launch starts on: the caller's, else the source's for a fork
// (its transcript and session are that runtime's), else the default.
function resolveRuntimeId(
  explicit: ConversationRuntimeId | undefined,
  forkSource: ConversationRuntimeId | undefined,
): ConversationRuntimeId {
  const id = explicit ?? forkSource ?? DEFAULT_CONVERSATION_RUNTIME;
  // Resolve now so an unregistered runtime throws before anything is written.
  return Runtime.get(id).id;
}

// The per-task thinking mode (effort), applied to Claude Code at launch and on
// resume. Read live from the task side-table (no per-conversation snapshot), so
// changing a task's mode re-applies on the next launch/resume under it.
// A conversation's thinking mode: its task's when it runs the task, the
// default (undefined) for one opened beside it — read at every spawn, so a
// resume keeps the rule.
async function resolveTaskEffort(
  taskId: string | undefined,
  runsItsTask: boolean,
): Promise<EffortLevel | undefined> {
  if (!taskId || !runsItsTask) return undefined;
  return (await getTaskEffort(taskId))?.level;
}

// The thinking mode of an existing conversation's next spawn (resume, retry).
function conversationEffort(
  row: Conversation,
): Promise<EffortLevel | undefined> {
  return resolveTaskEffort(row.taskId, row.mandateRef === null);
}

/**
 * What a launch runs under — exactly one of:
 * - `taskId`: a new attempt on that task;
 * - `mandate`: a new root task (titled "Untitled"), stating the mandate its
 *   agent works under — a root never goes without one — and who filed it
 *   from where (`filing`);
 * - `attemptId` / `forkFromConversationId`: an existing attempt's workspace.
 */
export type ConversationTarget =
  | { taskId: string; mandate?: never; filing?: never }
  | { mandate: MandateRef; filing: TaskFiling; taskId?: never }
  | { attemptId: string; taskId?: never; mandate?: never; filing?: never }
  | {
      forkFromConversationId: string;
      taskId?: never;
      mandate?: never;
      filing?: never;
    };

/**
 * A direct launch (`createConversation`): the caller names the plugin it
 * launches from, and the cause is always `direct` — only the auto-start
 * launcher (`prepareConversation` with its own cause) launches under another.
 */
export type CreateConversationOpts = CreateConversationFields &
  ConversationTarget & { launchedFrom: PluginId };

/** Any launch: why it happened now and from which plugin, stated by the caller. */
export type PrepareConversationOpts = CreateConversationFields &
  ConversationTarget & { launch: ConversationLaunch };

interface CreateConversationFields {
  runtimeId?: ConversationRuntimeId;
  attemptId?: string;
  prompt?: string;
  /** A family ("opus") or a pinned version; resolved to what runs here, once. */
  model?: ModelChoice;
  /**
   * The launcher shows this conversation itself (opened its pane, or embeds it
   * as a thread), so the user is already looking at it: carried on
   * `conversationCreated` for the launch notification to stay quiet (no toast).
   */
  shownByLauncher?: boolean;
  kind?: ConversationKind;
  forkFromConversationId?: string;
  /**
   * With `forkFromConversationId`: fork from just BEFORE this user message (its
   * transcript line uuid) instead of from the end. The new conversation resumes
   * a truncated copy of the source's transcript; the source is untouched.
   */
  forkAtMessageUuid?: string;
  /**
   * Where a NEW attempt's conversations run (default: a worktree). A launch
   * onto an existing attempt runs in that attempt's workspace; naming another
   * one throws.
   */
  workspace?: WorkspaceSpec;
}

// The `runtime.create` options a launch spawns with — the spawn job's `create`
// input, and the inline reuse-branch spawn's options.
interface SpawnCreate {
  model: ConversationModel;
  effort?: EffortLevel;
  resumeSessionId?: string;
  forkSession: boolean;
}

// A session file "fork from here" writes: the source transcript cut just before
// the chosen message, relabelled with a fresh session id. It lands in the SAME
// `~/.claude/projects/<dir>/` as the source — both conversations share one
// worktree, and a session resolving to another directory is what the
// foreign-session check refuses.
interface TranscriptCopy {
  destPath: string;
  content: string;
}

// A cut the transcript refuses ("fork from here" on a message that cannot be cut
// at). A client mistake, not a server fault — the create handler answers 409.
export class TranscriptCutError extends Error {
  constructor(
    readonly reason: LocateCutRefusal,
    conversationId: string,
    userMessageUuid: string,
  ) {
    super(
      `Cannot cut conversation ${conversationId} at message ${userMessageUuid}: ${reason}`,
    );
    this.name = "TranscriptCutError";
  }
}

// Everything a conversation launch needs to know, resolved BEFORE any write.
// Produced by `prepareConversation`, consumed by `commitConversation` (the
// writes, on one transaction) and `finishConversation` (what runs after commit).
export interface PreparedConversation {
  runtimeId: ConversationRuntimeId;
  conversationId: string;
  model: ConversationModel;
  launch: ConversationLaunch;
  shownByLauncher: boolean;
  kind: ConversationKind;
  // The caller's raw prompt, for the `conversationCreated` payload.
  rawPrompt: string | undefined;
  // The launch's prompt as the conversation's first ledger turn (kind
  // `launch`), held from the commit on: the pane echoes it at once, and the
  // launch delivers it as its message (`launchWithHeldTurn`).
  launchTurn: { text: string; typedText: string } | undefined;
  // A fork at a message: the texts its composer opens on that no record says a
  // person typed (`CutDraft.untyped`), recorded with the conversation.
  untypedDrafts: readonly string[];
  // The preprompt this conversation runs under, snapshotted on the commit —
  // the instructions every spawn of it appends to the system prompt.
  preprompt: ConversationPrepromptSnapshot | undefined;
  // The mandate the conversation states in place of its task's, stored on its
  // row (`conversationMandate` reads it first); undefined: its task's.
  statedMandate: MandateId | undefined;
  // The attempt's workspace: its path and the spec it was launched with.
  workspace: WorkspaceAt;
  create: SpawnCreate;
  target:
    // Reuse an existing attempt's worktree (fork / +Sonnet / fork-session).
    // `transcriptCopy` is the "fork from here" case: a session file to write
    // before the spawn, which `create.resumeSessionId` then plain-resumes.
    | { kind: "reuse"; attemptId: string; transcriptCopy?: TranscriptCopy }
    // Mint a new attempt — on an existing task, or on a new root task
    // stating `mandate`.
    | {
        kind: "new";
        attemptId: string;
        task: { taskId: string } | { mandate: MandateRef; filing: TaskFiling };
      };
}

// The launching task's selected preprompt, resolved from the library.
async function taskPreprompt(
  taskId: string | undefined,
): Promise<ConversationPrepromptSnapshot | undefined> {
  if (!taskId) return undefined;
  const item = resolvePrepromptItem(
    (await getTaskPreprompt(taskId))?.prepromptId,
  );
  return (
    item && {
      prepromptId: item.id,
      title: item.title,
      text: item.prompt,
      icon: item.icon,
    }
  );
}

// The mandate of the root task a new attempt with no task files. Only the
// `mandate` arm reaches here (an `attemptId` / fork target reuses an attempt).
function newRootTask(opts: PrepareConversationOpts): {
  mandate: MandateRef;
  filing: TaskFiling;
} {
  if (!opts.mandate) {
    throw new Error(
      "prepareConversation: a new attempt needs a taskId or a mandate",
    );
  }
  return { mandate: opts.mandate, filing: opts.filing };
}

// Phase 1 of a launch: READS ONLY. Everything slow or off-DB (fork-source
// lookup, the worktree root, attachment resolution, preprompt/effort lookups)
// happens here, before any transaction is open — so a hang here holds no lock
// and has written nothing.
export async function prepareConversation(
  opts: PrepareConversationOpts,
): Promise<PreparedConversation> {
  // An agent that cannot run is refused here, with the fix, before a task,
  // attempt or job exists — not started as a pane that dies on `command not
  // found` or sits at a login prompt (ClaudeCodeUnavailableError).
  await assertClaudeCodeReady();

  // When forking, inherit the source's attempt (same worktree) and claude
  // session id; let the caller still override `model` so the +Sonnet/+Opus
  // buttons work as expected.
  let resumeSessionId: string | undefined;
  let attemptId = opts.attemptId;
  let inheritedModel: ConversationModel | undefined;
  let inheritedRuntime: ConversationRuntimeId | undefined;
  // A fork's source's own mandate (null: it runs its task).
  let inheritedMandate: MandateId | null = null;
  let transcriptCopy: TranscriptCopy | undefined;
  let untypedDrafts: readonly string[] = [];
  // `--fork-session`: the CLI copies the source's WHOLE history under a new id.
  let forkSession = false;
  if (opts.forkAtMessageUuid && !opts.forkFromConversationId) {
    throw new Error("forkAtMessageUuid requires forkFromConversationId");
  }
  if (opts.forkFromConversationId) {
    const source = await getConversation(opts.forkFromConversationId);
    if (!source) {
      throw new Error(
        `Source conversation ${opts.forkFromConversationId} not found`,
      );
    }
    if (!source.claudeSessionId) {
      throw new Error(
        `Source conversation ${opts.forkFromConversationId} hasn't started yet — no Claude session id available to fork`,
      );
    }
    if (attemptId && attemptId !== source.attemptId) {
      throw new Error(
        `forkFromConversationId requires attemptId to match the source attempt`,
      );
    }
    attemptId = source.attemptId;
    resumeSessionId = source.claudeSessionId;
    inheritedModel = source.model;
    inheritedRuntime = Runtime.get(source.runtime).id;
    inheritedMandate =
      source.mandateRef === null
        ? null
        : MandateIdSchema.parse(source.mandateRef);

    if (opts.forkAtMessageUuid) {
      // Fork from a chosen message: resume OUR truncated copy rather than let
      // the CLI copy the whole history. Still reads only — the file is written
      // in `finishConversation`, after the row has committed.
      const located = await locateTranscriptCut(
        source.id,
        opts.forkAtMessageUuid,
      );
      if (!located.ok) {
        throw new TranscriptCutError(
          located.reason,
          source.id,
          opts.forkAtMessageUuid,
        );
      }
      // The cut message goes to the new conversation's composer.
      untypedDrafts = (await cutDraft(located.cut, null)).untyped;
      if (located.cut.startsOver) {
        // From the first message nothing is kept: a fresh session in the same
        // worktree, with nothing to resume.
        resumeSessionId = undefined;
      } else {
        const newSessionId = crypto.randomUUID();
        transcriptCopy = {
          destPath: join(dirname(located.path), `${newSessionId}.jsonl`),
          // Every line names its session (`sessionId` / `session_id`); a copy that
          // still named the source would be the source's history under a new
          // filename.
          content: serializeTranscript(
            located.cut.keptLines.map((line) =>
              line.replaceAll(located.sessionId, newSessionId),
            ),
          ),
        };
        resumeSessionId = newSessionId;
      }
    } else {
      forkSession = true;
    }
  }
  // THE point a model choice becomes the version that runs: a family ("opus")
  // resolves to its current version NOW, at spawn — not when the task was
  // armed. The conversation row records the concrete version it ran; a fork
  // keeps its source's version unless the caller picked one. A pinned version
  // the catalog does not know, or has retired, throws ModelUnavailableError
  // (409) — never a silent substitute.
  const model = requireModel(
    opts.model ?? inheritedModel ?? DEFAULT_MODEL_CHOICE,
    getModelCatalog(),
  );

  let workspace: WorkspaceAt;
  let target: PreparedConversation["target"];
  // The task this conversation belongs to, used to resolve a per-task preprompt
  // (appended to the system prompt as a <special_instructions> block). Derived
  // from the existing attempt when reusing a worktree, otherwise the task we
  // launch under — undefined when the commit will create the task, which then
  // has no preprompt or effort of its own yet.
  let effectiveTaskId: string | undefined;

  if (attemptId) {
    const attempt = await getAttemptRow(attemptId);
    if (!attempt) throw new Error(`Unknown attemptId "${attemptId}"`);
    if (opts.workspace && !Bun.deepEquals(opts.workspace, attempt.workspace)) {
      throw new Error(
        `Attempt ${attemptId} runs in workspace ${JSON.stringify(attempt.workspace)}, not ${JSON.stringify(opts.workspace)}`,
      );
    }
    workspace = {
      attemptId,
      path: attempt.worktreePath,
      spec: attempt.workspace,
    };
    effectiveTaskId = attempt.taskId;
    target = { kind: "reuse", attemptId, transcriptCopy };
  } else {
    effectiveTaskId = opts.taskId;
    const newId = attemptIdKind.mint();
    // Validated before anything is written: an unknown scratch profile, or an
    // input its profile refuses, throws here. An explicit workspace wins; else
    // the launching task's resolved one (the workspace launch option: its own
    // choice, else the nearest ancestor's repo) — the default worktree when
    // there is none, or when the commit creates the task.
    const spec = parseWorkspaceSpec(
      opts.workspace ??
        (opts.taskId
          ? await resolveTaskWorkspace(opts.taskId)
          : DEFAULT_WORKSPACE),
    );
    // Derived purely from the id, so the path is known before the workspace
    // dir exists. Its `prepare` (for a worktree, the multi-second `git worktree
    // add` checkout) is deferred to the durable `conversations.spawn` job — off
    // the interactive response — and `createAttempt` inserts a row that carries
    // the not-yet-existent path (it is never existence-checked at write time).
    workspace = {
      attemptId: newId,
      path: await Workspace.pathFor(spec.kind, newId),
      spec,
    };
    target = {
      kind: "new",
      attemptId: newId,
      task: opts.taskId ? { taskId: opts.taskId } : newRootTask(opts),
    };
  }

  // Single chokepoint for `![](/api/attachments/<id>)` → `@<disk-path>` rewriting
  // so every entry point (HTTP create, agent launch, auto-start) gets it.
  const launchTurn = opts.prompt?.trim()
    ? {
        text: opts.prompt,
        typedText: (await resolveAttachmentRefs(opts.prompt)).text,
      }
    : undefined;

  // Whether this conversation runs its task, or is opened BESIDE the one that
  // does (a side chat, a launch prompt: a new conversation in an existing
  // attempt whose own conversation is still open). A side conversation is a
  // plain one: it takes none of what the task states for its own agent — not
  // its mandate (it works as `interactive`, never a second holder of a
  // supervisor's powers, events or tree watch), not its preprompt, not its
  // thinking mode. One opened in an attempt nobody runs any more (its
  // conversations closed) carries the task on: it runs it, as a side chat
  // does once the conversation it was opened beside closes (tasks-core's
  // `handOverTaskRuns`). A fork continues its source, so it is whatever its
  // source is.
  const statedMandate = opts.forkFromConversationId
    ? (inheritedMandate ?? undefined)
    : target.kind === "reuse" && (await attemptHasOpenRunner(target.attemptId))
      ? interactiveMandate.id
      : undefined;
  const runsItsTask = statedMandate === undefined;

  // The preprompt the conversation runs under. A fork keeps its source's —
  // the session it continues was started under those instructions. A side
  // conversation has none. Otherwise the launching task's: a launch has no
  // preprompt of its own, so a conversation can never run under one its task
  // does not show. A dangling or empty selection resolves to undefined →
  // nothing is appended.
  const preprompt = opts.forkFromConversationId
    ? await getConversationPreprompt(opts.forkFromConversationId)
    : runsItsTask
      ? await taskPreprompt(effectiveTaskId)
      : undefined;

  // Thinking mode: the task's for the conversation that runs it, the default
  // for a side one (and a fork of it). Threaded to the runtime as CLI args
  // (ultracode rides --settings).
  const effort = await resolveTaskEffort(effectiveTaskId, runsItsTask);
  const runtimeId = resolveRuntimeId(opts.runtimeId, inheritedRuntime);

  return {
    runtimeId,
    conversationId: conversationIdKind.mint(),
    model,
    launch: opts.launch,
    shownByLauncher: opts.shownByLauncher ?? false,
    kind: opts.kind ?? "user",
    rawPrompt: opts.prompt,
    launchTurn,
    untypedDrafts,
    preprompt,
    statedMandate,
    workspace,
    target,
    create: {
      model,
      effort,
      resumeSessionId,
      // A fork at a message has its own (truncated) copy to resume, or none.
      forkSession,
    },
  };
}

// Phase 2 of a launch: WRITES ONLY, every one on `tx`. The task (when there is
// none), the attempt, the durable fork + spawn jobs, the conversation row and
// its `conversationCreated` emit commit together or not at all — a throw, a
// crash or a killed connection anywhere in here leaves no attempt without a
// conversation (no phantom "In progress") and no job for rows that do not
// exist. Run it inside `withTaskStatusBatch` (or `runStatusBatchOn`): the
// status-changing writes assert they are on the batch's tx.
export async function commitConversation(
  tx: DbExecutor,
  p: PreparedConversation,
): Promise<Conversation> {
  // `EmitTx`/`EnqueueTx` name the NodePgDatabase facade; a PgTransaction is
  // structurally that at runtime (same narrow cast as tasks-core's
  // `withTaskStatusChange`).
  const queueTx = tx as EmitTx;

  if (p.target.kind === "new") {
    const { attemptId } = p.target;
    let taskId: string;
    if ("taskId" in p.target.task) {
      taskId = p.target.task.taskId;
    } else {
      const task = await createTask(
        {
          title: "Untitled",
          filing: p.target.task.filing,
          mandate: p.target.task.mandate,
        },
        tx,
      );
      await setTaskCategory(
        task.id,
        p.kind === "system" ? SYSTEM_CATEGORY_ID : CONVERSATIONS_CATEGORY_ID,
        tx,
      );
      taskId = task.id;
    }
    await createAttempt(
      {
        id: attemptId,
        taskId,
        worktreePath: p.workspace.path,
        workspace: p.workspace.spec,
      },
      tx,
    );
    // The workspace's own writes (a worktree's DB fork job), on this
    // transaction, so they exist iff the attempt does.
    await Workspace.get(p.workspace.spec.kind).onCommit(queueTx, p.workspace);
  }

  const conv = await insertConversation(
    {
      id: p.conversationId,
      attemptId: p.target.attemptId,
      runtime: p.runtimeId,
      model: p.model,
      launch: p.launch,
      kind: p.kind,
      mandateId: p.statedMandate,
    },
    tx,
  );

  // The instructions of record for every later spawn (resume, fork), on this
  // transaction, so the conversation never exists without them.
  if (p.preprompt) {
    await recordConversationPreprompt(conv.id, p.preprompt, tx);
  }

  // The launch's prompt is a turn from the start: held (the row above is
  // `starting`), on this transaction, so the conversation never exists
  // without the message it was launched with.
  if (p.launchTurn) {
    const accepted = await acceptTurn(
      conv.id,
      { id: turnIdKind.mint(), kind: "launch", ...p.launchTurn },
      queueTx,
    );
    if (accepted.kind !== "held") {
      throw new Error(
        `launch turn of ${conv.id} was not held (${accepted.kind}): a new conversation must be starting`,
      );
    }
  }

  // A fork opens on its source's message, in its composer: who wrote it is
  // recorded with the conversation, so it is never without it.
  await recordUntypedDrafts(conv.id, p.untypedDrafts, queueTx);

  // Emit right after insert — the subscribers (title-gen, queue-rank, preprompt
  // snapshot) need only the row, never the live session — so it fires whether the
  // spawn happens inline (reuse branch) or in the background job (new branch).
  // On `tx`, so no subscriber job exists for a conversation that rolled back.
  await conversationCreated.emit(
    {
      conversationId: conv.id,
      taskId: conv.taskId,
      model: conv.model,
      launchCause: p.launch.cause,
      launchedFrom: p.launch.from,
      shownByLauncher: p.shownByLauncher,
      createdAt: conv.createdAt.toISOString(),
      prompt: p.rawPrompt?.trim() || undefined,
      kind: conv.kind,
      prepromptId: p.preprompt?.prepromptId,
    },
    { tx: queueTx },
  );

  if (p.target.kind === "new") {
    // New-attempt branch: background the workspace's `prepare` (for a
    // worktree, the multi-second `git worktree add`) + `runtime.create` in a
    // durable graphile job so the interactive Launch response returns
    // immediately with a `starting` row. On failure the job records a deduped
    // notification and retries; the status reconciler owns the eventual
    // `starting → gone` transition, which it makes only once this job is no
    // longer in flight.
    await spawnConversationJob.enqueue(
      {
        conversationId: p.conversationId,
        attemptId: p.target.attemptId,
        worktreePath: p.workspace.path,
        workspace: p.workspace.spec,
        runtimeId: p.runtimeId,
        create: p.create,
      },
      { tx: queueTx },
    );
  }

  return conv;
}

// Phase 3 of a launch: what runs only once the commit has landed.
export async function finishConversation(
  p: PreparedConversation,
): Promise<void> {
  const workspace = Workspace.get(p.workspace.spec.kind);
  if (p.target.kind === "new") {
    // The workspace's post-commit step (a worktree's config-dir copy).
    // Fire-and-forget, but only after commit: a rolled-back launch leaves
    // nothing behind.
    void runTracked(`conversations:workspace-finish:${workspace.kind}`, () =>
      workspace.onFinish(p.workspace),
    );
    return;
  }

  // Reuse-attempt branch (fork / +Sonnet / fork-session): the workspace already
  // exists and the only spawn step (`runtime.create`) is sub-second, so keep it
  // synchronous — no job-pickup latency for the interactive fork buttons.
  try {
    // The attempt may be finished, its fork DB reclaimed while its checkout
    // stayed: bring it back before the agent starts, as a resume does.
    await workspace.onResume(p.workspace);
    if (p.target.transcriptCopy) {
      await Bun.write(
        p.target.transcriptCopy.destPath,
        p.target.transcriptCopy.content,
      );
    }
    // The launch turn rides the launch message, as in the spawn job.
    // Composed now, right before the process starts (system-prompt).
    const appendSystemPrompt = await spawnSystemPrompt(p.conversationId);
    await launchWithHeldTurn(p.conversationId, (prompt) =>
      Runtime.get(p.runtimeId).create(
        p.conversationId,
        p.workspace.path,
        workspace.launch(p.workspace, { conversationId: p.conversationId }),
        { ...p.create, appendSystemPrompt, prompt },
      ),
    );
  } catch (err) {
    // Without this, the row stays at "starting" forever — the status reconciler
    // leaves starting rows alone while they have no agent, and the UI just shows "Starting…" forever.
    // eslint-disable-next-line promise-safety/no-bare-catch
    await updateConversation(p.conversationId, {
      status: "gone",
      endedAt: new Date(),
    }).catch((e) => {
      console.error(
        `[conversations] failed to mark ${p.conversationId} gone after runtime.create error`,
        e,
      );
    });
    throw err;
  }
}

// prepare (reads) → commit (one transaction) → finish (post-commit effects).
export async function createConversation({
  launchedFrom,
  ...opts
}: CreateConversationOpts): Promise<Conversation> {
  const prepared = await prepareConversation({
    ...opts,
    launch: { cause: "direct", from: launchedFrom },
  });
  // Held from before the row exists `starting` until its inline create (a
  // reuse target) settled: the status sweep's "still coming" for a launch
  // with no spawn job (`inline-launch.ts`).
  return withInlineLaunch(prepared.conversationId, async () => {
    const conv = await withTaskStatusBatch((tx) =>
      commitConversation(tx, prepared),
    );
    await finishConversation(prepared);
    return conv;
  });
}

export async function deleteConversation(id: string): Promise<void> {
  const row = await getConversationRuntime(id);
  if (!row) return;
  await Runtime.get(row.runtime).delete(id);
}

// Thrown by the resume paths that map onto a request/response (the toolbar
// Resume button). The transparent hibernation path returns the same information
// as a `ResumeOutcome` instead — same check, two shapes, one definition.
export class ResumeBlockedError extends Error {
  constructor(
    readonly reason: ResumeBlockedReason,
    message: string,
  ) {
    super(message);
    this.name = "ResumeBlockedError";
  }
}

// The workspace a conversation runs in: its attempt's (tasks-core's compiled
// lookup — the one copy of that read). A conversation row names its attempt
// through a cascade FK, so a missing one is a bug, thrown.
async function workspaceOf(row: Conversation): Promise<WorkspaceAt> {
  const found = await workspaceOfAttemptLookup.run(row.attemptId);
  if (!found.found) throw new Error(`Unknown attempt "${row.attemptId}"`);
  return found.row;
}

// A fork's copy of the database it was forked from's conversation is not this
// backend's to run: its session is the source's, whose backend runs its agent.
// An agent started here would `--resume` that same session beside it, writing
// into the source's transcript, with this backend as its MCP server for as
// long as it lives (report-1796627527-065iw9: opening main's hibernated
// conversation in a worktree's UI resumed it there, and its MCP listen stream
// held the worktree's backend up for 6 h). The rule the status reconciler and
// the turn-emitter follow (`isOwnConversation`). `null` when the row is ours.
async function refuseNotOwn(row: Conversation): Promise<ResumeBlocked | null> {
  if (isOwnConversation(row, await databaseForkedAt())) return null;
  return {
    kind: "blocked",
    reason: "not-own",
    message: `Conversation ${row.id} was copied into this database when it was forked; its agent runs on the instance it was forked from, never here.`,
  };
}

// Everything that must be true before a conversation can be handed to
// `claude --resume`. Side-effect free ON PURPOSE (it reads, and at most asks
// Claude Code again whether it is signed in): a refusal has to leave the
// conversation byte-for-byte as it was, so this runs before the stale pane is
// killed and before any status is written.
//
// The workspace check is the load-bearing one: a resume into a workspace that
// is gone starts the agent somewhere else (see each kind's `checkResumable`).
async function preflightResume(
  row: Conversation,
  workspace: WorkspaceAt,
): Promise<{ kind: "ok" } | ResumeBlocked> {
  const notOwn = await refuseNotOwn(row);
  if (notOwn) return notOwn;
  if (!row.claudeSessionId) {
    return {
      kind: "blocked",
      reason: "no-session",
      message: `Conversation ${row.id} has no saved Claude session to resume.`,
    };
  }
  const resumable = await Workspace.get(workspace.spec.kind).checkResumable(
    workspace,
  );
  if (resumable.kind === "missing") {
    return {
      kind: "blocked",
      reason: "workspace-missing",
      message: resumable.message,
    };
  }
  // Last: the only check that may start a process (a re-probe when the last
  // answer is not `ready`).
  const launch = await checkLaunchReadiness();
  if (launch.kind === "blocked") {
    return {
      kind: "blocked",
      reason: "claude-code-unavailable",
      message: claudeCodeBlockMessage(launch.block),
    };
  }
  return { kind: "ok" };
}

/** How a {@link beginRespawnResume}'s create came out — always held, never an unhandled rejection. */
type CreateOutcome = { ok: true } | { ok: false; error: unknown };

/**
 * Shared resume mechanics: clear the stale (dead) agent, mark the row coming
 * up so the status reconciler tracks the new session, and start a fresh
 * `--resume` agent. A start that throws puts the status back before the error
 * propagates: nothing else would — the status sweep re-hibernates a resumable
 * row without touching its status, so a row left `starting` read as
 * "Starting…" forever and held every turn sent to it (conv-1792870576-sqefl8).
 * Does NOT touch task hold/drop or the hibernation flag — callers own those.
 * Runs `preflightResume` itself, at the mutation rather than trusting callers:
 * every step after it is destructive (stops the agent, rewrites status).
 *
 * In two halves: resolves once the old agent is stopped
 * and the row marked coming up (`starting` / `resumingSince`, so every turn
 * sent from then on is held for the new agent), with `created` — the new
 * agent's start, still running — settling once it is up (or rejecting, the row
 * already put back). The inline-launch hold covers both halves.
 *
 * The split is what lets a click not wait for the agent's start (a process,
 * its Claude Code's initialize: 1–5 s, more under load): Rewind, Resume and
 * a hibernation resume answer after the first half. The old agent must be gone BEFORE the row reads coming up —
 * a coming-up row whose old agent still answers is taken live by the status
 * reconciler, and the held turns flushed into the agent the rewind abandons —
 * so only the create leaves the request.
 */
async function beginRespawnResume(
  row: Conversation,
  // A rewind to the first message: nothing is left to resume, so the agent
  // starts that session over, fresh, under the same id (`startOver`).
  {
    startOver,
    runCreate = (create) => create(),
  }: {
    startOver?: { sessionId: string };
    /**
     * How the create half runs — a caller that answers before it settles
     * runs it as its own background entry, so its work is not charged to a
     * request already answered.
     */
    runCreate?: (create: () => Promise<void>) => Promise<void>;
  } = {},
): Promise<{ created: Promise<void> }> {
  let workspace!: WorkspaceAt;
  let keepStatus = false;
  let runtime!: ConversationRuntime;

  async function prepareRespawn(): Promise<void> {
    workspace = await workspaceOf(row);
    const preflight = await preflightResume(row, workspace);
    if (preflight.kind === "blocked") {
      throw new ResumeBlockedError(preflight.reason, preflight.message);
    }
    runtime = Runtime.get(row.runtime);

    // The user is continuing this conversation, not closing it: a close
    // requested earlier (`exit_clean`) must be withdrawn before anything here
    // stops the agent. Left set, the status reconciler closes the row again
    // while the new agent is still `starting` (planAbsent's "closed while
    // starting"), the Resume button comes back, and a second resume kills the
    // first's agent mid-start — "exited during startup (stopped)", the row
    // `done` over a live agent (conv-1792896432-q4y588).
    if (row.closeRequested) {
      await updateConversation(row.id, { closeRequested: false });
    }

    // What a reaper reclaimed while the workspace stayed (a finished
    // worktree's fork DB) comes back before the session starts.
    await Workspace.get(workspace.spec.kind).onResume(workspace);

    // Clear any stale agent for this conversation before re-spawning.
    await runtime.delete(row.id);

    // A `waiting` row (a hibernation resume, a rewind of an agent at rest) keeps
    // its status: the user sees the conversation they left, never an agent
    // briefly working. `resumingSince` is what holds sent turns until the new
    // process answers, and what the status reconciler clears once it does.
    // Any other row is reset to `starting` so the reconciler tracks the new
    // session — without this, "done" rows are skipped and stay stuck as done.
    keepStatus = row.status === "waiting";
    await updateConversation(
      row.id,
      keepStatus
        ? { resumingSince: new Date() }
        : { status: "starting", endedAt: null },
    );
  }

  async function create(): Promise<void> {
    try {
      await runtime.create(
        row.id,
        workspace.path,
        Workspace.get(workspace.spec.kind).launch(workspace, {
          conversationId: row.id,
        }),
        {
          // Back to the first message the session starts over under its own
          // id: its file was moved away, so the id is free, and the row keeps
          // naming the conversation's one session. A new id would leave the
          // row on the moved one until the new session wrote a line — and a
          // resume before that asked Claude Code for a session it no longer
          // had (conv-1797608609-5afjap).
          ...(startOver
            ? { freshSessionId: startOver.sessionId }
            : { resumeSessionId: row.claudeSessionId! }),
          // Not in the transcript: the system prompt is given anew on every
          // spawn, composed now (system-prompt).
          appendSystemPrompt: await spawnSystemPrompt(row.id),
          model: row.model,
          effort: await conversationEffort(row),
        },
      );
    } catch (err) {
      const restored = statusAfterFailedResume(row.status);
      if (keepStatus) {
        await updateConversation(row.id, {
          resumingSince: null,
          closeRequested: row.closeRequested,
        });
      } else if (restored === "done") {
        // A closed conversation goes back to closed through the close itself,
        // so an agent the failed create left half-started is stopped with it
        // (its teardown is queued in the same commit).
        await updateConversation(row.id, {
          closeRequested: row.closeRequested,
        });
        await markConversationClosed(row.id, {
          endedAt: row.endedAt ?? new Date(),
        });
      } else {
        await updateConversation(row.id, {
          status: restored,
          endedAt: row.endedAt,
          closeRequested: row.closeRequested,
        });
      }
      throw err;
    }

    // A turn held while this conversation was last `starting` (a launch that
    // never came up, then went `gone`) is delivered now that a session runs
    // again. The flip out of `starting` / `resumingSince` enqueues the flush
    // too; dedup folds the two.
    await deliverHeldTurnsJob.enqueue({ conversationId: row.id });
  }

  const prepared = Promise.withResolvers<void>();
  // Held across the status write, the create and its failure write: the
  // status sweep's "still coming" for this row (`inline-launch.ts`).
  const outcome: Promise<CreateOutcome> = withInlineLaunch(row.id, async () => {
    try {
      await prepareRespawn();
    } catch (err) {
      prepared.reject(err);
      throw err;
    }
    prepared.resolve();
    await runCreate(create);
  }).then(
    (): CreateOutcome => ({ ok: true }),
    (error: unknown): CreateOutcome => ({ ok: false, error }),
  );
  try {
    await prepared.promise;
  } catch (err) {
    // Refused or failed before the create: nothing is left running, and the
    // hold is released once `outcome` settles.
    await outcome;
    throw err;
  }
  return {
    created: outcome.then((o) => {
      if (!o.ok) throw o.error;
    }),
  };
}

/**
 * {@link beginRespawnResume} for a request that answers before the new agent
 * is up (Rewind, a hibernation resume): resolves once the old agent is stopped
 * and the row marked coming up — every turn sent from then on is held for the
 * new agent — and runs the start as its own tracked background entry, so its
 * process start and Claude Code initialize (1–5 s) are not charged to the
 * request. Its outcome is handled from here: `onStarted` once the agent is up;
 * on failure (the row already put back by the create's catch) `onFailed`,
 * still under the launch's inline hold, then the user is told on the conversation, and the rejection, left unhandled, is
 * filed as a crash report with the agent's own output.
 *
 * A refusal or failure BEFORE the start (preflight, stopping the old agent)
 * still throws to the caller.
 */
async function beginBackgroundRespawn(
  row: Conversation,
  {
    startOver,
    name,
    failureTitle,
    dedupeKey,
    onStarted,
    onFailed,
    action,
  }: {
    /** Start this session over, fresh, instead of resuming the row's. */
    startOver?: { sessionId: string };
    /** The failure notification's action (e.g. a Retry); none by default. */
    action?: NotificationAction;
    /** The background entry's name; its settle handling runs as `<name>-settled`. */
    name: string;
    failureTitle: string;
    dedupeKey: string;
    onStarted?: () => Promise<void>;
    onFailed?: () => Promise<void>;
  },
): Promise<void> {
  const { created } = await beginRespawnResume(row, {
    startOver,
    // `onFailed` runs inside the create, so still under its inline-launch
    // hold: the row it restores is never seen settled by a reconcile (or
    // claimed by another launch) in between.
    runCreate: (create) =>
      runInRootContext(() =>
        runTracked(name, async () => {
          try {
            await create();
          } catch (err) {
            await onFailed?.();
            throw err;
          }
        }),
      ),
  });
  // Handled from here on, before any other await.
  const settled = created.then(
    async () => {
      await onStarted?.();
    },
    async (err: unknown) => {
      await recordNotification({
        type: "conversation",
        category: "conversations",
        title: failureTitle,
        description: "",
        subjectId: row.id,
        subjectName: conversationName(row),
        detail: err instanceof Error ? err.message : String(err),
        variant: "error",
        linkTo: conversationRoute.link(agentManagerApp, { convId: row.id }),
        dedupeKey,
        ...(action ? { action } : {}),
      });
      throw err;
    },
  );
  void runTracked(`${name}-settled`, () => settled);
}

// The status a row whose resume failed goes back to: the one it had, except a
// live one — the agent was just deleted, so nothing is starting or computing,
// and `waiting` is what a hibernated conversation shows.
function statusAfterFailedResume(
  status: Conversation["status"],
): Exclude<Conversation["status"], "working"> {
  return status === "starting" || status === "working" ? "waiting" : status;
}

export async function resumeConversation(id: string): Promise<Conversation> {
  const resumed = await resumeIfStopped(id);
  if (resumed.kind === "not-stopped") {
    throw new Error(
      `Cannot resume conversation ${id} (status: ${resumed.status})`,
    );
  }
  return (await getConversation(id)) as Conversation;
}

// One resume of a stopped conversation at a time: the status read and the
// respawn are not one write, so two resumes at once (the Resume button and a
// sent turn) would both see `done` and the second respawn would kill the
// first's agent mid-start. In-process is enough — a conversation is resumed
// only by the backend that runs it.
const stoppedResumes = createKeyedMutex("conversations.stopped-resume");

/**
 * Resume a conversation if it is stopped (`gone` / `done`) — the Resume
 * button's, and a sent turn's that brings it back (turns.ts), which treats
 * `not-stopped` as nothing to do: another resume already brought it up, or it
 * never stopped. A blocked resume throws {@link ResumeBlockedError}.
 */
export async function resumeIfStopped(
  id: string,
): Promise<{ kind: "resumed" } | { kind: "not-stopped"; status: string }> {
  return stoppedResumes.run(id, async () => {
    const row = await getConversation(id);
    if (!row) throw new Error(`Conversation ${id} not found`);
    if (row.status !== "gone" && row.status !== "done") {
      return { kind: "not-stopped", status: row.status };
    }
    await resumeStopped(row);
    return { kind: "resumed" };
  });
}

// Answers once the old agent is stopped and the row reads `starting` (every
// turn sent meanwhile is held for the new agent); the agent's start — its
// process and Claude Code's initialize, 0.8 s p50 / 5.4 s p90 of started →
// ready alone on main — runs after the answer, so neither the Resume click nor
// a sent turn waits for it (2026-11-27: 2.6 s of a 2.8 s resume,
// report-1795566540-3e5rds). A refusal (preflight, inside the first half)
// still throws before anything moved, so the button's 409 is unchanged; a
// start that fails puts the status back and says so on the conversation, with
// the Resume button's own Retry.
async function resumeStopped(row: Conversation): Promise<void> {
  await beginBackgroundRespawn(row, {
    name: "conversations.stopped-resume",
    failureTitle: "Couldn't resume conversation",
    dedupeKey: `conversation-stopped-resume-failed:${row.id}`,
    action: {
      kind: "resume",
      payload: {
        conversationId: row.id,
        conversationName: conversationName(row),
      },
    },
    onStarted: async () => {
      await updateTask(row.taskId, { drop: false, hold: false });
    },
  });
}

/**
 * Retry the launch of a conversation that failed to start — `gone` with a
 * recorded spawn failure, so no session ever ran and there is nothing to
 * `--resume`. Re-runs the durable spawn job (workspace `prepare`, then
 * `runtime.create`, both idempotent) with what the launch spawned with, read
 * back from the row: a failed spawn is always a new-attempt launch, which
 * neither resumes nor forks a session. The launch prompt was released back to
 * `held` when the spawn threw, so the new session starts on it.
 *
 * The row goes back to `starting` on the SAME transaction that enqueues the
 * job: the status reconciler never sees a `starting` row whose spawn is not in
 * flight — one created long ago would be swept straight back to `gone`.
 */
export async function retryLaunch(id: string): Promise<void> {
  const row = await getConversation(id);
  if (!row) throw new Error(`Conversation ${id} not found`);
  if (row.status !== "gone") {
    throw new Error(
      `Cannot retry the launch of conversation ${id} (status: ${row.status})`,
    );
  }
  if (!(await spawnFailures.get(id))) {
    throw new Error(
      `Conversation ${id} did not fail to start: there is no launch to retry`,
    );
  }
  // Refused here, with the fix, rather than as another failure of the job.
  await assertClaudeCodeReady();

  const workspace = await workspaceOf(row);
  const create = {
    model: row.model,
    effort: await conversationEffort(row),
    forkSession: false,
  };
  await updateConversation(
    row.id,
    { status: "starting", endedAt: null, closeRequested: false },
    {
      alongside: async (tx) => {
        await spawnConversationJob.enqueue(
          {
            conversationId: row.id,
            attemptId: row.attemptId,
            worktreePath: workspace.path,
            workspace: workspace.spec,
            runtimeId: row.runtime,
            create,
          },
          { tx: tx as EmitTx },
        );
      },
    },
  );
  await updateTask(row.taskId, { drop: false, hold: false });
}

// Idempotent transparent restore for a hibernated conversation. No-op unless the
// row is actually hibernated (process intentionally absent). On resume it claims
// the row (`hibernatedAt` cleared, `resumingSince` stamped, in one conditional
// write — a concurrent resume finds nothing to claim) and reuses the proven
// resume path WITHOUT passing through `starting`: the status stays `waiting`,
// so opening a conversation never shows it as working. The chokepoint before
// any live-process interaction (viewed/select endpoint, submitTurn).
//
// Returns a `ResumeOutcome` rather than throwing on a blocked resume: this fires
// on every conversation open, so its failure arm has to be something the caller
// can render. A blocked outcome deliberately leaves BOTH `status` and
// `hibernatedAt` untouched — the conversation stays a normal hibernated,
// still-active entry in the user's list. Losing track of a conversation because
// its checkout was reclaimed would be a worse bug than the one being reported.
export async function ensureResumed(id: string): Promise<ResumeOutcome> {
  const row = await getConversation(id);
  if (!row) throw new Error(`Conversation ${id} not found`);
  if (!row.hibernatedAt) return { kind: "not-hibernated" };
  // Before anything asks the runtime: a copied row's agent is never ours.
  const notOwn = await refuseNotOwn(row);
  if (notOwn) return notOwn;

  // The stamp says "no process"; a live agent says otherwise, and respawning
  // would kill it mid-turn (its background sub-agents with it). It came back
  // by a relaunch that was not this resume, under a stamp a reconcile wrote
  // in the moment it was absent: the stamp is stale — drop it, resume nothing.
  // The reconciler drops it too (`planLive`); this guards the window before.
  if (await Runtime.get(row.runtime).isRunning(id)) {
    await updateConversation(id, { hibernatedAt: null });
    return { kind: "not-hibernated" };
  }

  const preflight = await preflightResume(row, await workspaceOf(row));
  if (preflight.kind === "blocked") return preflight;

  // Held from before the claim stamps `resumingSince` until the resume
  // settled (`inline-launch.ts`).
  return withInlineLaunch(id, async () => {
    if (!(await claimHibernatedResume(id, new Date()))) {
      return { kind: "not-hibernated" } as const;
    }
    // Still hibernated after a failure: the claim is released, and the next
    // open (or sent turn) claims it again.
    const release = async () => {
      await updateConversation(id, { resumingSince: null });
      await setConversationHibernated(id, row.hibernatedAt);
    };
    // Answers once the old agent is stopped and the row stamped
    // `resumingSince` (turns sent meanwhile are held for the new agent): the
    // open never waits for the agent's start and its Claude Code's initialize
    // (2026-11-23: ~2.2 s of a 2.4 s resume, report-1795096200-6tz7dr).
    try {
      await beginBackgroundRespawn(row, {
        name: "conversations.hibernation-resume",
        failureTitle: "Couldn't resume the conversation's agent",
        dedupeKey: `conversation-resume-failed:${id}`,
        onFailed: release,
      });
    } catch (err) {
      await release();
      throw err;
    }
    return { kind: "resumed" } as const;
  });
}

const REWIND_REFUSAL_MESSAGE: Record<LocateCutRefusal | "not-in-tail", string> =
  {
    "no-transcript": "This conversation has no transcript on disk to rewind.",
    "not-found": "That message is no longer in the transcript.",
    "not-a-live-user-prompt":
      "A conversation can only be rewound to one of your own messages or answers.",
    "not-in-tail":
      "This message predates a fork, so the conversation cannot be rewound to it in place. Fork from it instead.",
  };

function refuseRewind(reason: LocateCutRefusal | "not-in-tail") {
  return {
    ok: false as const,
    reason,
    message: REWIND_REFUSAL_MESSAGE[reason],
  };
}

export async function previewRewind(
  id: string,
  userMessageUuid: string,
): Promise<RewindPreview> {
  const row = await getConversation(id);
  if (!row) throw new Error(`Conversation ${id} not found`);
  const located = await locateTranscriptCut(id, userMessageUuid);
  if (!located.ok) return refuseRewind(located.reason);
  return {
    ok: true,
    messageText: (await cutDraft(located.cut, id)).text,
    losses: located.cut.losses,
    inPlace: located.isTail,
    turnRunning: isTurnRunning(row),
  };
}

/**
 * The ledger's half of a cut: every turn whose transcript line the cut removed
 * is no longer in the transcript, so its row is `returned` — otherwise it
 * would still claim to be the agent's latest turn (an echo "Sending…" with
 * nothing to retire it, a submit the status reconciler weighs). Named by the
 * removed lines' uuids (`removedSends`: the cut message, every later user
 * line, merged and folded-in sends). The time cut adds the turns sent from the
 * cut on that have no line yet (typed, still queued in the CLI); it is never
 * the only test, since a turn sent while the launch prompt was held predates
 * the launch's line though the CLI wrote it after (conv-1797622140-4h44ec,
 * 2026-12-18: "Chip created ." left Sending after a rewind to the first
 * message). A cut at an AskUserQuestion answer names a tool result, which no
 * turn row is.
 */
async function returnCutTurns(
  conversationId: string,
  cut: { messageAt: Date | null; removedSends: readonly string[] },
): Promise<void> {
  if (cut.messageAt) await returnTurnsSince(conversationId, cut.messageAt);
  await returnTurnsByPromptUuids(conversationId, cut.removedSends);
}

/**
 * "Rewind to here": continue THIS conversation from just before one of the
 * user's messages, handing that message's text back for the prompt editor.
 *
 * The CLI's own `/rewind` lives behind an interactive menu, and its
 * `--resume-session-at` flag is honoured in print mode only — so instead of
 * driving either, this restarts the process on a shorter transcript. The CLI
 * sees an ordinary `claude --resume` of the same session id, which is why the
 * session chain, the CLI's file checkpoints and the prompt cache (the kept
 * history is byte-identical) all carry over untouched. Design and the
 * experiments behind it: `research/2026-09-18-conversations-rewind-conversation.md`.
 *
 * `backupPath` receives the full original transcript. The file is MOVED there,
 * not copied, and a fresh file takes its place: the running CLI holds the old
 * file open, so anything it still appends on its way down follows the moved
 * file instead of landing after the cut. That is also why it must be on the
 * same filesystem as `~/.claude` — a cross-device rename throws, before anything
 * has been changed.
 *
 * Everything that can refuse runs first, and reads only.
 */
export async function rewindConversationAt(
  id: string,
  userMessageUuid: string,
  backupPath: string,
): Promise<RewindOutcome> {
  const row = await getConversation(id);
  if (!row) throw new Error(`Conversation ${id} not found`);

  const preflight = await preflightResume(row, await workspaceOf(row));
  if (preflight.kind === "blocked") {
    return { ok: false, reason: preflight.reason, message: preflight.message };
  }
  const located = await locateTranscriptCut(id, userMessageUuid);
  if (!located.ok) return refuseRewind(located.reason);
  if (!located.isTail) return refuseRewind("not-in-tail");

  // Before the message leaves the transcript: its text is in the composer
  // already, and a rewind that fails half-way must not leave it there with
  // nothing to say who wrote it.
  const draft = await cutDraft(located.cut, id);
  await recordUntypedDrafts(id, draft.untyped);

  const { startsOver } = located.cut;
  await rename(located.path, backupPath);
  // Back to the first message there is nothing to keep: no file, and the agent
  // starts the same session id over, fresh — its file is written anew by its
  // first turn.
  if (!startsOver) {
    await Bun.write(located.path, serializeTranscript(located.cut.keptLines));
  }
  await returnCutTurns(id, located.cut);

  // Stops the agent — a running turn and any background work with it — and
  // marks the row coming up; the new agent, resuming the same session id on
  // the shortened file (or starting afresh), starts after the answer. The
  // click never waits for a process start and its Claude Code's initialize
  // (2026-11-19: 4.8 s of a 5.5 s rewind): every turn sent meanwhile is held
  // for the new agent, and the conversation shows it coming up.
  await beginBackgroundRespawn(row, {
    ...(startsOver ? { startOver: { sessionId: located.sessionId } } : {}),
    name: "conversations.rewind-relaunch",
    failureTitle: "Couldn't restart the agent after the rewind",
    dedupeKey: `conversation-rewind-failed:${id}`,
    onStarted: async () => {
      // Rewinding a closed conversation re-opens it, exactly like the Resume
      // button — once its agent is up, as the Resume button's does.
      if (row.status === "gone" || row.status === "done") {
        await updateTask(row.taskId, { drop: false, hold: false });
      }
    },
  });
  await setConversationHibernated(id, null);

  return { ok: true, rewindText: draft.text };
}
