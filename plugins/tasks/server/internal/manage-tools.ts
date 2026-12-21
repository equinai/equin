import { z } from "zod";
import { asPluginId } from "@plugins/framework/plugins/plugin-id/core";
import { db, type DbExecutor } from "@plugins/database/server";
import { Mcp } from "@plugins/infra/plugins/mcp/server";
import { extractAttachmentIds } from "@plugins/primitives/plugins/text-editor/plugins/paste-images/core";
import {
  DEFAULT_MODEL_CHOICE,
  ModelChoiceSchema,
} from "@plugins/conversations/plugins/model-provider/core";
import { getModelCatalog } from "@plugins/conversations/plugins/model-provider/plugins/catalog/server";
import {
  disarmTaskAutoStart,
  getTaskAutoStart,
  setTaskAutoStart,
} from "@plugins/tasks/plugins/auto-start/server";
import {
  AUTO_START_CONTROL,
  pickedByPerson,
} from "@plugins/tasks/plugins/auto-start/core";
import { tasksManageUnowned } from "@plugins/tasks/plugins/task-mandate/plugins/manage-grant/core";
import {
  grantHeld,
  recordUnownedAction,
} from "@plugins/tasks/plugins/task-mandate/plugins/manage-grant/server";
import { isSettled } from "@plugins/tasks/plugins/tasks-core/core";
import { handOffToBacklog } from "@plugins/tasks/plugins/background-supervisors/server";
import {
  getTaskTrack,
  setTaskTrack,
} from "@plugins/tasks/plugins/task-track/server";
import { TASK_TRACKS } from "@plugins/tasks/plugins/task-track/core";
import {
  addTaskDependency,
  DependencyCycleError,
  getConversation,
  getTask,
  listAttemptsForTask,
  listDependentIds,
  nearestMandate,
  readTaskStatuses,
  removeTaskDependency,
  taskAttachments,
  updateTask,
  withTaskStatusBatch,
} from "@plugins/tasks/plugins/tasks-core/server";
import { tasksFile, tasksManage } from "@plugins/tasks/plugins/tasks-core/core";
import {
  conversationMandate,
  granted,
  grantOf,
  Mandate,
} from "@plugins/tasks/plugins/orchestration/plugins/mandate/server";
import { mandateDefinitionEntries } from "@plugins/tasks/plugins/orchestration/plugins/mandate/plugins/definitions/server";
import { armTaskAutoStart } from "./arm-auto-start";
import { actsAsOwner, describeOwner, taskOwnership } from "./task-ownership";
import {
  dropTask,
  EDIT_STARTS,
  editTask,
  renderManageOutcome,
  type ManageTasksPorts,
  type UnownedRecord,
} from "./manage-tasks";

/** A hand-off the backlog refused, thrown inside the edit's transaction so the
 * whole edit rolls back, and answered as a refusal. */
class HandOffRefused extends Error {}

/** A grant an edit or drop acts under, switched off (or its task settled)
 * since the ownership check: thrown inside the write's transaction, so
 * nothing is written, and answered as a refusal. */
class GrantGone extends Error {}

/** Checks, inside the write's transaction, that every grant `records` act
 * under is still held (its row locked until the commit, so a switch-off waits
 * for the write), then writes the records. */
async function recordUnowned(
  records: readonly UnownedRecord[],
  tx: DbExecutor,
): Promise<void> {
  for (const grantTaskId of new Set(records.map((r) => r.grantTaskId)))
    if (!(await grantHeld(grantTaskId, tx, { lock: true })))
      throw new GrantGone(
        `The grant on your task ${grantTaskId} to manage tasks you do not own was switched off (or your task finished) — nothing was changed.`,
      );
  for (const r of records)
    await recordUnownedAction({ ...r, detail: null }, tx);
}

// The real reads and writes behind `edit_task` / `drop_task`. The scope
// policy lives in manage-tasks.ts, which a test drives over an in-memory store.
const ports: ManageTasksPorts = {
  async callerTask(conversationId) {
    return (await getConversation(conversationId))?.taskId ?? null;
  },
  async ownerOf(conversationId, taskId) {
    // A guardrail against honest mistakes, NOT a security boundary: only these
    // MCP tools enforce it (HTTP routes skip it; the person grant's route is
    // best-effort). Decided: one instance per user, agents have a shell anyway.
    // Don't add per-route patches — see CLAUDE.md "Task ownership".
    const owner = await taskOwnership(taskId);
    if (owner === null) return { kind: "not-found" };
    if (await actsAsOwner(conversationId, owner)) return { kind: "owned" };
    // A person's grant on the caller's own task, read through its mandate
    // (the overlay reaches that task's own conversation only).
    const grant = await grantOf(tasksManageUnowned, conversationId);
    return grant !== null
      ? {
          kind: "granted",
          owner: describeOwner(owner),
          grantTaskId: grant.taskId,
        }
      : { kind: "not-owned", owner: describeOwner(owner) };
  },
  async manageGrant(conversationId) {
    if ((await grantOf(tasksManage, conversationId)) !== null)
      return { kind: "granted" };
    const mandate = await conversationMandate(conversationId);
    if (mandate.kind === "none")
      return { kind: "denied", mandate: "none (no task)", side: null };
    const labels = mandateDefinitionEntries();
    const label = (id: string) => labels.get(id)?.mandate.label ?? id;
    return {
      kind: "denied",
      mandate: label(mandate.mandateId),
      side: mandate.stated
        ? { taskMandate: label(mandate.taskMandateId) }
        : null,
    };
  },
  canHandOff: async (conversationId) =>
    (await grantOf(tasksFile, conversationId))?.backlog === true,
  async callerRoot(conversationId) {
    const conversation = await getConversation(conversationId);
    if (!conversation?.taskId) return null;
    const nearest = await nearestMandate(conversation.taskId, db);
    return nearest.kind === "found" ? nearest.rootTaskId : null;
  },
  async rootOf(taskId) {
    if ((await getTask(taskId)) === null) return { kind: "not-found" };
    const nearest = await nearestMandate(taskId, db);
    return nearest.kind === "found"
      ? { kind: "found", rootTaskId: nearest.rootTaskId }
      : { kind: "none" };
  },
  async unarmable(taskId) {
    const task = await getTask(taskId);
    if (task?.droppedAt) return `${taskId} is dropped — it will not run.`;
    return null;
  },
  async launched(taskId) {
    // As the Launch button's arm: an attempt not yet finished with already IS
    // the task's launch.
    const attempts = await listAttemptsForTask(taskId);
    return attempts.some((a) => a.retained);
  },
  trackOf: getTaskTrack,
  armed: async (taskId) => (await getTaskAutoStart(taskId)) !== undefined,
  async personPick(taskId) {
    const marker = await getTaskAutoStart(taskId);
    return marker !== undefined && pickedByPerson(marker.armedFrom)
      ? marker.autoStartModel
      : null;
  },
  async activeDependents(taskId) {
    // Dropping a task unblocks its DIRECT dependents (a further one still
    // waits on its own).
    const ids = await listDependentIds(taskId, db);
    const statuses = await readTaskStatuses(ids, db);
    return [...statuses.values()].filter((s) => !isSettled(s.status)).length;
  },
  async defaultModel(conversationId, track) {
    // The model the caller's filing grant gives the track, as add_task arms
    // with — else the default.
    const grant = await grantOf(tasksFile, conversationId);
    return grant?.[track]?.model ?? DEFAULT_MODEL_CHOICE;
  },
  modelCatalog: getModelCatalog,
  async apply(edit) {
    try {
      // One transaction: a cycle on the last edge rolls back the whole edit.
      await withTaskStatusBatch(async (tx) => {
        await recordUnowned(edit.unowned, tx);
        await updateTask(
          edit.taskId,
          {
            ...(edit.title !== undefined ? { title: edit.title } : {}),
            ...(edit.description !== undefined
              ? { description: edit.description }
              : {}),
          },
          tx,
        );
        for (const id of edit.removeAfter)
          await removeTaskDependency(edit.taskId, id, tx);
        for (const id of edit.addAfter)
          await addTaskDependency(edit.taskId, id, tx);
        if (edit.track !== undefined)
          await setTaskTrack(edit.taskId, edit.track, tx);
        if (edit.handOff !== undefined) {
          // Disarmed first, on the same transaction: the hand-off drops the
          // task's dependencies, and an armed task with none would launch.
          await disarmTaskAutoStart(edit.taskId, tx);
          const out = await handOffToBacklog(
            { taskId: edit.taskId, ...edit.handOff },
            tx,
          );
          if (!out.ok) throw new HandOffRefused(out.message);
        }
      });
    } catch (err) {
      if (
        err instanceof DependencyCycleError ||
        err instanceof HandOffRefused ||
        err instanceof GrantGone
      )
        return { ok: false, message: err.message };
      throw err;
    }
    // Same reconcile as the PATCH route: the description is the text column
    // that carries attachment refs.
    if (edit.description !== undefined) {
      await taskAttachments.set(
        edit.taskId,
        edit.description ? extractAttachmentIds(edit.description) : [],
      );
    }
    // Last, so a launch it wakes sees the dependencies just written.
    if (edit.start?.kind === "armed")
      await armTaskAutoStart({
        taskId: edit.taskId,
        model: edit.start.model,
        armedFrom: edit.start.keptPick
          ? AUTO_START_CONTROL
          : asPluginId("tasks"),
      });
    else if (edit.start?.kind === "manual")
      await setTaskAutoStart(edit.taskId, null);
    return { ok: true };
  },
  async drop(taskId, unowned) {
    if (unowned.length === 0) {
      await updateTask(taskId, { drop: true });
      return { ok: true };
    }
    try {
      await withTaskStatusBatch(async (tx) => {
        await recordUnowned(unowned, tx);
        await updateTask(taskId, { drop: true }, tx);
      });
    } catch (err) {
      if (err instanceof GrantGone) return { ok: false, message: err.message };
      throw err;
    }
    return { ok: true };
  },
};

/**
 * Whether the caller owns `taskId` — the ownership `edit_task` / `drop_task`
 * act on, for a tool of another plugin that acts on a task the same way
 * (push-and-exit's `close_task`).
 */
export const taskOwnerAnswer = ports.ownerOf;

const SCOPE = `Only the tasks you OWN: the tasks you filed (\`add_task\`, from this task's conversations) — or, as a supervisor, every task of your tree, plus, as a background supervisor's session, its backlog and earlier sessions. Never a task a person or another agent filed, nor your own task itself; anything else is refused, naming its owner, unless your Mandate says a person granted you leave to manage tasks you do not own (it says what that allows). A task you handed to a background supervisor is that background supervisor's.`;

const EXIT = `**Before you exit**, every sidequest you filed that is still waiting must be resolved — \`exit_clean\` is refused until it is: drop it (\`drop_task\`) when it is not worth doing — ask yourself what it actually gains — or hand it to a background supervisor (\`edit_task\` with \`background_supervisor\`), adding what you learned since filing it.`;

/** Whoever may file tasks manages what it filed; a supervisor (`tasks.manage`)
 * its tree; a conversation a person granted leave (`tasks.manage-unowned`)
 * what it does not own. */
const canFileOrManage = async (ctx: { conversationId: string }) =>
  (await granted(tasksFile)(ctx)) ||
  (await granted(tasksManage)(ctx)) ||
  (await granted(tasksManageUnowned)(ctx));

export const editTaskTool = Mcp.tool({
  name: "edit_task",
  when: canFileOrManage,
  description: `Edit a task you own: its title, its description (the problem it states — the prompt its agent launches with), the tasks it runs after, who owns it — and, as a supervisor, its track and how it starts.

\`background_supervisor: "<id>"\` hands the task to a listed background supervisor's backlog (your system prompt's Background supervisors — long-lived owners of one area each, not a sub-supervisor you file with add_task's \`supervise\`): it leaves your tree for the backlog — depending on nothing, never armed — and is that background supervisor's from then on. Pass a new \`description\` in the same call to give it what you learned since filing it. Refused for a task that already ran, or that other tasks run after.

\`start\` and \`track\` are a supervisor's (granted \`tasks.manage\`); anyone else is refused. \`start: "armed"\` queues it to launch on its own once every task it runs after is done (at once when none is pending) — on any track, but only a task of your own tree. \`start: "manual"\` disarms it: a person starts it. Arming a dropped task, or one whose agent already launched and is still open, is refused. Arming does not change the track: when you turn a sidequest into work on the critical path, also pass \`track: "main"\` (and \`track: "sidequest"\` for the reverse).

${SCOPE} Every id named (the task and each \`add_after\` / \`remove_after\` id) must be yours — your own task may be an \`add_after\` / \`remove_after\` id (\`remove_after: [<your task>]\` frees a task wired to wait on yours); a refused edit (or one closing a dependency cycle) changes nothing.

${EXIT}

Editing a task whose agent already launched does not reach that agent — message it with \`message_agent\`. \`add_after\` on such a task is refused: a dependency cannot hold back a launch that already happened.`,
  inputSchema: {
    task_id: z.string().min(1).describe("The task to edit."),
    title: z.string().min(1).optional().describe("The new title."),
    description: z
      .string()
      .nullable()
      .optional()
      .describe("The new description (replaces it whole); null clears it."),
    add_after: z
      .array(z.string().min(1))
      .optional()
      .describe("Task ids it should run after (dependencies to add)."),
    remove_after: z
      .array(z.string().min(1))
      .optional()
      .describe(
        "Task ids it should no longer run after (dependencies to remove).",
      ),
    start: z
      .enum(EDIT_STARTS)
      .optional()
      .describe(
        '"armed": launch on its own once nothing it runs after is pending. "manual": disarm — a person starts it.',
      ),
    model: ModelChoiceSchema.optional().describe(
      'The model an armed task launches with (only with start "armed"); absent = the model a person picked on the task, if one did, else your filing default for its track (the new one, with `track`).',
    ),
    track: z
      .enum(TASK_TRACKS)
      .optional()
      .describe(
        '"main": on the critical path. "sidequest": off it. Absent = unchanged.',
      ),
    background_supervisor: z
      .string()
      .min(1)
      .optional()
      .describe(
        "Hand the task to this listed background supervisor's backlog (an `srole-…` id from your system prompt's Background supervisors). No `start: \"armed\"` / `add_after` with it.",
      ),
  },
  async handler(input, { conversationId }) {
    const out = await editTask(input, conversationId, ports);
    return { content: [{ type: "text", text: renderManageOutcome(out) }] };
  },
});

export const dropTaskTool = Mcp.tool({
  name: "drop_task",
  when: canFileOrManage,
  description: `Drop a task you own — it will not run (its dependents stop waiting on it), as the Drop button does. A person can restore it.

${SCOPE}

${EXIT}`,
  inputSchema: {
    task_id: z.string().min(1).describe("The task to drop."),
  },
  async handler(input, { conversationId }) {
    const out = await dropTask(input, conversationId, ports);
    return { content: [{ type: "text", text: renderManageOutcome(out) }] };
  },
});

/** A `tasks.manage` grant adds no Mandate line: `edit_task` / `drop_task`
 * state what it adds (start and track) in their descriptions. */
export const tasksManageCapability = Mandate.Capability({
  cap: tasksManage,
  describe: () => null,
});
