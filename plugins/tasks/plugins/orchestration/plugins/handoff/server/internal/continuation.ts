import { db } from "@plugins/database/server";
import { asPluginId } from "@plugins/framework/plugins/plugin-id/core";
import { DEFAULT_MODEL_CHOICE } from "@plugins/conversations/plugins/model-provider/core";
import {
  createTask,
  getTask,
  setMandate,
  updateTask,
  type DbExecutor,
} from "@plugins/tasks/plugins/tasks-core/server";
import type { MandateRef } from "@plugins/tasks/plugins/orchestration/plugins/mandate/plugins/policy/core";
import { mandateOf } from "@plugins/tasks/plugins/orchestration/plugins/mandate/server";
import { mandateDefinitionEntries } from "@plugins/tasks/plugins/orchestration/plugins/mandate/plugins/definitions/server";
import { carryLaunchOptions } from "@plugins/tasks/plugins/launch-options/server";
import { armTaskAutoStart } from "@plugins/tasks/server";
import {
  chainOriginOf,
  consumeHandoff,
  handoffBrief,
  pendingHandoffOf,
} from "./take";
import { handoffCarries } from "./carry";

const filedFrom = asPluginId("tasks.orchestration.handoff");

/**
 * The mandate `taskId` states itself — what its continuation states too. A
 * hand-off is granted only on the root of a mandate (the task stating it), so
 * anything else is a broken invariant. An OWNED mandate (a background supervisor's)
 * needs its owner's state beside the id, so only its owner's successor may
 * continue it: refused here, loudly.
 */
export async function continuedMandateOf(taskId: string): Promise<MandateRef> {
  const mandate = await mandateOf(taskId);
  if (mandate.kind === "none" || mandate.rootTaskId !== taskId)
    throw new Error(
      `Task ${taskId} states no mandate of its own: only a mandate's root hands off.`,
    );
  const definition = mandateDefinitionEntries().get(mandate.mandateId);
  if (definition === undefined)
    throw new Error(`Mandate "${mandate.mandateId}" has no definition.`);
  if (definition.owned !== undefined)
    throw new Error(
      `Task ${taskId} states the owned mandate "${mandate.mandateId}": only its owner's Handoff.Successor can continue it, and none claimed it.`,
    );
  return definition.mandate;
}

/**
 * The default successor: a new task beside `fromTaskId` (same folder, a root
 * stays a root) with its title and mandate, briefed with the FIRST task's
 * description of its hand-off chain then the note, its tree empty unless the
 * hand-off moved the open tasks; the carries (the open decisions) and the
 * carried launch options (preprompt, thinking mode, workspace) follow; armed
 * with the hand-off's model. Nothing when another launch took the hand-off first.
 */
export async function openContinuation(fromTaskId: string): Promise<void> {
  const from = await getTask(fromTaskId);
  if (!from) throw new Error(`No task ${fromTaskId} to continue.`);
  const mandate = await continuedMandateOf(fromTaskId);
  const opened = await db.transaction(async (tx) => {
    const taken = await pendingHandoffOf(fromTaskId, tx);
    if (taken === null) return null;
    const brief = await originBrief(fromTaskId, tx);
    const fields = {
      title: from.title,
      titleAuto: from.titleAuto,
      description: brief,
      filing: {
        author:
          taken.fromConversationId === null
            ? ({ kind: "system" } as const)
            : ({
                kind: "agent",
                conversationId: taken.fromConversationId,
              } as const),
        filedFrom,
      },
    };
    const task =
      from.folderId === null
        ? await createTask({ ...fields, folderId: null, mandate }, tx)
        : await createTask({ ...fields, folderId: from.folderId }, tx);
    // A nested root states its mandate over the folder's (nearest wins).
    if (from.folderId !== null) await setMandate(task.id, mandate, tx);
    const carried = await consumeHandoff(taken, task.id, tx, handoffCarries());
    await updateTask(
      task.id,
      {
        description: [brief ?? "", handoffBrief(taken, carried)]
          .filter((part) => part.trim() !== "")
          .join("\n\n"),
      },
      tx,
    );
    return { toTaskId: task.id, model: taken.model ?? DEFAULT_MODEL_CHOICE };
  });
  if (opened === null) return;
  const { toTaskId, model } = opened;
  // After the commit: the launcher armed below must see the task and the
  // options it launches with.
  await carryLaunchOptions(fromTaskId, toTaskId);
  await armTaskAutoStart({ taskId: toTaskId, model, armedFrom: filedFrom });
}

/** The description of the first task of `taskId`'s hand-off chain. */
async function originBrief(
  taskId: string,
  tx: DbExecutor,
): Promise<string | null> {
  const originId = await chainOriginOf(taskId, tx);
  const origin = await getTask(originId);
  if (!origin)
    throw new Error(`No task ${originId} (the start of ${taskId}'s chain).`);
  return origin.description;
}
