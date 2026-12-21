import { and, asc, eq, isNull, notInArray } from "drizzle-orm";
import type { ModelChoice } from "@plugins/conversations/plugins/model-provider/core";
import {
  tasksView,
  updateTask,
  type DbExecutor,
} from "@plugins/tasks/plugins/tasks-core/server";
import { _taskHandoffs } from "./tables";
import { runCarries, type HandoffCarryEntry } from "./carry";

const h = _taskHandoffs;

/** A tree's tasks that are over: they stay in the ended tree. */
const SETTLED_STATUSES = ["done", "dropped"] as const;

/** A pending hand-off, taken by the task launched to receive it. */
export interface TakenHandoff {
  fromTaskId: string;
  /** The conversation that handed off; null on a row recorded before it
   * was kept. */
  fromConversationId: string | null;
  handoff: string;
  model: ModelChoice | null;
  /** The ended task's open direct children moved under the successor —
   * empty unless the hand-off asked for the move (`moveOpenTasks`). */
  moved: string[];
}

/**
 * `fromTaskId`'s pending hand-off, row-locked on `tx` — with the ended task's
 * open (not done / dropped) direct children when it asked for them to move —
 * or `null` when none is pending (none was recorded, or another launch took
 * it first). Read before the successor exists, so its brief can carry it;
 * {@link consumeHandoff} finishes the take on the same transaction.
 */
export async function pendingHandoffOf(
  fromTaskId: string,
  tx: DbExecutor,
): Promise<TakenHandoff | null> {
  const [row] = await tx
    .select({
      fromTaskId: h.fromTaskId,
      fromConversationId: h.fromConversationId,
      handoff: h.handoff,
      model: h.model,
      moveOpenTasks: h.moveOpenTasks,
    })
    .from(h)
    .where(and(eq(h.fromTaskId, fromTaskId), isNull(h.consumedAt)))
    .for("update");
  if (!row) return null;
  const { moveOpenTasks, ...taken } = row;
  if (!moveOpenTasks) return { ...taken, moved: [] };
  const children = await tx
    .select({ id: tasksView.id })
    .from(tasksView)
    .where(
      and(
        eq(tasksView.folderId, row.fromTaskId),
        notInArray(tasksView.status, [...SETTLED_STATUSES]),
      ),
    )
    .orderBy(asc(tasksView.rank));
  return { ...taken, moved: children.map((c) => c.id) };
}

/**
 * Finish taking `taken` into the successor `toTaskId`, on the launch's
 * transaction: the children it lists move under the successor (its tree
 * watch covers them from its first turn), every carry takes over what it
 * carries (`carries`: the registered `Handoff.Carry`s — the open decisions),
 * and the hand-off is stamped consumed. Returns the carries' lines, for the
 * brief.
 */
export async function consumeHandoff(
  taken: TakenHandoff,
  toTaskId: string,
  tx: DbExecutor,
  carries: readonly HandoffCarryEntry[],
): Promise<string[]> {
  for (const id of taken.moved)
    await updateTask(id, { folderId: toTaskId }, tx);
  const carried = await runCarries(carries, taken.fromTaskId, toTaskId, tx);
  await tx
    .update(h)
    .set({ consumedAt: new Date(), toTaskId })
    .where(eq(h.fromTaskId, taken.fromTaskId));
  return carried;
}

/**
 * The model asked for by the hand-off `toTaskId` took, or null (none named, or
 * it took none). For a successor whose arm failed after its launch committed:
 * the note is consumed by then, and still says what to launch it with.
 */
export async function handedModelOf(
  toTaskId: string,
  tx: DbExecutor,
): Promise<ModelChoice | null> {
  const [row] = await tx
    .select({ model: h.model })
    .from(h)
    .where(eq(h.toTaskId, toTaskId))
    .limit(1);
  return row?.model ?? null;
}

/** The hand-off as the successor's brief reads it (after the task's own
 * prompt, which every successor starts with). */
export function handoffBrief(
  taken: TakenHandoff,
  carried: readonly string[] = [],
): string {
  const moved =
    taken.moved.length === 0
      ? `Its tasks stay in its own tree, under ${taken.fromTaskId}; yours starts empty.`
      : `Its open tasks were moved under this task: ${taken.moved.join(", ")}.`;
  return `## Handoff from the previous task\n\nThe task before this one (${taken.fromTaskId}) ended and handed its work to you. ${[moved, ...carried].join(" ")} Its note to you:\n\n${taken.handoff.trim()}`;
}

/** How far back a chain is walked: a loop in it is a broken invariant. */
const MAX_CHAIN = 1000;

/**
 * The first task of `taskId`'s hand-off chain: walked back through every
 * hand-off that led to it, so a continuation's brief is the work's original
 * one — never the previous continuation's, which carries its own note.
 */
export async function chainOriginOf(
  taskId: string,
  tx: DbExecutor,
): Promise<string> {
  let current = taskId;
  for (let i = 0; i < MAX_CHAIN; i++) {
    const [prev] = await tx
      .select({ fromTaskId: h.fromTaskId })
      .from(h)
      .where(eq(h.toTaskId, current))
      .limit(1);
    if (!prev) return current;
    current = prev.fromTaskId;
  }
  throw new Error(
    `The hand-off chain behind ${taskId} is longer than ${MAX_CHAIN} tasks — a loop in task_handoffs.`,
  );
}
