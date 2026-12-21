import { db } from "@plugins/database/server";
import { asPluginId } from "@plugins/framework/plugins/plugin-id/core";
import {
  assertChoiceLaunchable,
  DEFAULT_MODEL_CHOICE,
  type ModelChoice,
} from "@plugins/conversations/plugins/model-provider/core";
import { getModelCatalog } from "@plugins/conversations/plugins/model-provider/plugins/catalog/server";
import { HttpError, implement } from "@plugins/infra/plugins/endpoints/server";
import {
  createTask,
  updateTask,
} from "@plugins/tasks/plugins/tasks-core/server";
import { getTaskAutoStart } from "@plugins/tasks/plugins/auto-start/server";
import { armTaskAutoStart } from "@plugins/tasks/server";
import {
  backgroundSupervisorMandate,
  type BackgroundSupervisor,
} from "@plugins/tasks/plugins/background-supervisors/core";
import {
  getBackgroundSupervisor,
  liveSessionOf,
  lockRoleSessions,
  newestEndedSessionOf,
  setTaskBackgroundSupervisor,
} from "@plugins/tasks/plugins/background-supervisors/server";
import { adoptBacklogTask, launchRoleSession } from "../../core";
import { adoptIntoSession, adoptRefusalMessage } from "./adopt";
import {
  consumeHandoff,
  handoffBrief,
  handedModelOf,
  handoffCarries,
  pendingHandoffOf,
} from "@plugins/tasks/plugins/orchestration/plugins/handoff/server";

async function roleOr404(id: string): Promise<BackgroundSupervisor> {
  const role = await getBackgroundSupervisor(id);
  if (!role) throw new HttpError(404, `No background supervisor "${id}".`);
  return role;
}

/**
 * Open `role`'s live session, launching one when none is live: a root task
 * stating the supervisor-role mandate, owned by the role, its brief the
 * role's prompt, running in the role's workspace, then the role's pending hand-off (`handoff`: the last ended
 * session's note, its carries run, its open tasks moved under the new root
 * when it asked — taken by whichever launch comes first), then `brief`, when given (what the launch is
 * for, e.g. the events that woke it); armed with `model`, or, when the caller
 * names none (`null`), the hand-off's, else the default. A live session found
 * instead is left as it is: `brief` only briefs a session this call launches,
 * and a pending hand-off waits for the next launch.
 */
export async function openRoleSession(
  role: BackgroundSupervisor,
  model: ModelChoice | null,
  brief?: string,
): Promise<{ taskId: string; started: boolean }> {
  if (model !== null) assertChoiceLaunchable(model, getModelCatalog());
  const opened = await db.transaction(async (tx) => {
    // One live session per role: concurrent launches of one role
    // serialize here, and the second finds the first.
    await lockRoleSessions(role.id, tx);
    const live = await liveSessionOf(role.id, tx);
    // A live session that never ran (`new`) is (re)armed below: an arm
    // that failed after its launch committed would otherwise hold the
    // role's one session slot forever.
    if (live)
      return {
        taskId: live.id,
        started: false,
        arm: live.status === "new",
        handedModel: await handedModelOf(live.id, tx),
      };
    // The note the session that ended last left for this one, if any (a
    // hand-off is launched once its session ended, so it is the newest).
    const ended = await newestEndedSessionOf(role.id, tx);
    const handoff = ended ? await pendingHandoffOf(ended.id, tx) : null;
    const promptOf = (handoffPart: string) => {
      const p = [role.prompt.trim(), handoffPart, brief?.trim() ?? ""]
        .filter((part) => part !== "")
        .join("\n\n");
      return p === "" ? null : p;
    };
    const task = await createTask(
      {
        mandate: backgroundSupervisorMandate,
        title: `${role.name} session`,
        titleAuto: false,
        // With a hand-off, rewritten below once its carries said what they
        // took (they need the new root to exist).
        description: promptOf(""),
        filing: {
          author: { kind: "human" },
          filedFrom: asPluginId("tasks.background-supervisors.sessions"),
        },
      },
      tx,
    );
    // Owned by the role, the session root runs where the role's work runs
    // (its project) — before the arm; its tree
    // resolves it from here.
    await setTaskBackgroundSupervisor(task.id, role.id, tx);
    if (handoff !== null) {
      const carried = await consumeHandoff(
        handoff,
        task.id,
        tx,
        handoffCarries(),
      );
      await updateTask(
        task.id,
        { description: promptOf(handoffBrief(handoff, carried)) },
        tx,
      );
    }
    return {
      taskId: task.id,
      started: true,
      arm: true,
      handedModel: handoff?.model ?? null,
    };
  });
  // After the commit: the launcher it wakes must see the task.
  if (opened.arm) {
    // A waiting session already armed keeps its arm (a model a person picked
    // on it, say) unless this caller names a model.
    const armed =
      model === null ? await getTaskAutoStart(opened.taskId) : undefined;
    await armTaskAutoStart({
      taskId: opened.taskId,
      model:
        model ??
        armed?.autoStartModel ??
        opened.handedModel ??
        DEFAULT_MODEL_CHOICE,
      armedFrom: asPluginId(
        armed?.armedFrom ?? "tasks.background-supervisors.sessions",
      ),
    });
  }
  return { taskId: opened.taskId, started: opened.started };
}

export const handleLaunchRoleSession = implement(
  launchRoleSession,
  async ({ params, body }) =>
    openRoleSession(await roleOr404(params.id), body.model ?? null),
);

export const handleAdoptBacklogTask = implement(
  adoptBacklogTask,
  async ({ params, body }) => {
    const role = await roleOr404(params.id);
    const model = body.model ?? DEFAULT_MODEL_CHOICE;
    const session = await openRoleSession(role, body.model ?? null);
    const adopted = await adoptIntoSession({
      taskId: params.taskId,
      roleId: role.id,
      rootTaskId: session.taskId,
      start: { kind: "armed", model },
    });
    if (!adopted.ok)
      throw new HttpError(
        409,
        adoptRefusalMessage(
          params.taskId,
          adopted.refusal,
          `${role.name}'s backlog any more`,
        ),
      );
    return { sessionTaskId: session.taskId, sessionStarted: session.started };
  },
);
