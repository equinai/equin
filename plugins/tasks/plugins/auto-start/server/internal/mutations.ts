import { and, eq, inArray } from "drizzle-orm";
import { db, type DbExecutor } from "@plugins/database/server";
import { _tasks, tasksView } from "@plugins/tasks/plugins/tasks-core/server";
import { statusesDeciding } from "../../core";
import { tasksAutoStart, _tasksAutoStartExt } from "./tables";
import type { ModelChoice } from "@plugins/conversations/plugins/model-provider/core";
import type { PluginId } from "@plugins/framework/plugins/plugin-id/core";

export async function getTaskAutoStart(id: string) {
  return tasksAutoStart.get(id);
}

// Every task id carrying an auto-start marker. Deliberately unfiltered — it is
// the input to the boot reconcile, whose whole point is to let
// `maybeLaunchTaskJob` be the ONE place that decides launchability. Bounded by
// the marker set, which is small (~180) and shrinks as tasks launch.
export async function listArmedTaskIds(): Promise<string[]> {
  const rows = await db
    .select({ taskId: _tasksAutoStartExt.taskId })
    .from(_tasksAutoStartExt);
  return rows.map((r) => r.taskId);
}

// Of `taskIds`, the armed ones: the model each launches with, and the plugin
// that armed it.
export async function listArmedIn(
  taskIds: readonly string[],
): Promise<{ taskId: string; model: ModelChoice; armedFrom: string }[]> {
  if (taskIds.length === 0) return [];
  return db
    .select({
      taskId: _tasksAutoStartExt.taskId,
      model: _tasksAutoStartExt.autoStartModel,
      armedFrom: _tasksAutoStartExt.armedFrom,
    })
    .from(_tasksAutoStartExt)
    .where(inArray(_tasksAutoStartExt.taskId, [...taskIds]));
}

// Of `taskIds`, the armed ones that can launch on their own: their status
// decides `launch` (AUTO_START_DECISIONS) — what will start an agent without
// anyone acting. On `exec`, so a caller's transaction sees its own writes.
export async function listLaunchableArmedIn(
  taskIds: readonly string[],
  exec: DbExecutor = db,
): Promise<string[]> {
  if (taskIds.length === 0) return [];
  const rows = await exec
    .select({ taskId: _tasksAutoStartExt.taskId })
    .from(_tasksAutoStartExt)
    .innerJoin(tasksView, eq(tasksView.id, _tasksAutoStartExt.taskId))
    .where(
      and(
        inArray(_tasksAutoStartExt.taskId, [...taskIds]),
        inArray(tasksView.status, statusesDeciding("launch")),
      ),
    );
  return rows.map((r) => r.taskId);
}

// Arm (or, with `null`, disarm) a task. An arm REPLACES the whole marker:
// `prompt` absent stores `null`, so a re-arm that names no prompt (the user
// picking a model, re-launching from the UI) launches with the task's own text
// and never inherits a prompt an automation wrote for an earlier arm.
// `armedFrom` is the plugin arming it — the launch's `launchedFrom`.
export async function setTaskAutoStart(
  id: string,
  autoStart: {
    model: ModelChoice;
    prompt?: string;
    armedFrom: PluginId;
  } | null,
): Promise<boolean> {
  const [task] = await db
    .select({ id: _tasks.id })
    .from(_tasks)
    .where(eq(_tasks.id, id))
    .limit(1);
  if (!task) return false;
  if (autoStart) {
    const now = new Date();
    await tasksAutoStart.upsert(id, {
      autoStartAt: now,
      autoStartModel: autoStart.model,
      autoStartPrompt: autoStart.prompt ?? null,
      armedFrom: autoStart.armedFrom,
    });
  } else {
    await tasksAutoStart.delete(id);
  }
  return true;
}

// Disarm: delete the marker, whatever it holds. Answers whether one was there.
// On `exec`'s transaction for a write that must not leave a moment in which
// the task is armed and launchable (a hand-off to a backlog drops the task's
// dependencies in the same transaction).
export async function disarmTaskAutoStart(
  id: string,
  exec: DbExecutor = db,
): Promise<boolean> {
  const [row] = await exec
    .delete(_tasksAutoStartExt)
    .where(eq(_tasksAutoStartExt.taskId, id))
    .returning({ taskId: _tasksAutoStartExt.taskId });
  return row !== undefined;
}

/** What a launch takes off the marker: the arm it is prepared from. */
export interface ArmedLaunch {
  autoStartModel: ModelChoice;
  autoStartPrompt: string | null;
  armedFrom: string;
}

/** Whether two reads of a task's marker launch the same thing. */
export function sameArm(a: ArmedLaunch, b: ArmedLaunch): boolean {
  return (
    a.autoStartModel === b.autoStartModel &&
    a.autoStartPrompt === b.autoStartPrompt &&
    a.armedFrom === b.armedFrom
  );
}

// Atomic CAS: consume the marker the launch was prepared from (`prepared`) and
// return true iff this caller won it. Collapses at-least-once trigger delivery
// into exactly-one launch in maybeLaunchTaskJob.
//
// A marker re-armed since `prepared` was read (another model, picked while the
// launch was being prepared) is left alone and answers false: claimed by task
// id alone, the re-pick would be consumed and the old model launched.
//
// Run it on the launch's transaction (`exec`) so the claim and the launch
// commit together: the read row-locks the marker, so a concurrent claimer
// blocks until this transaction ends — then finds the row gone (we committed)
// or claims it itself (we rolled back, and the marker came back with it).
// Compared as decoded, not in SQL: a stored model id may be normalized on read.
export async function claimAutoStart(
  id: string,
  prepared: ArmedLaunch,
  exec: DbExecutor,
): Promise<boolean> {
  const [marker] = await exec
    .select({
      autoStartModel: _tasksAutoStartExt.autoStartModel,
      autoStartPrompt: _tasksAutoStartExt.autoStartPrompt,
      armedFrom: _tasksAutoStartExt.armedFrom,
    })
    .from(_tasksAutoStartExt)
    .where(eq(_tasksAutoStartExt.taskId, id))
    .for("update");
  if (marker === undefined || !sameArm(marker, prepared)) return false;
  return disarmTaskAutoStart(id, exec);
}
