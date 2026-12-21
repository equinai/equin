/**
 * The `edit_task` / `drop_task` policy: which tasks a caller may touch, and
 * how. The edit or drop itself goes through ports, so a test drives it over an
 * in-memory store (`manage-tasks.test.ts`).
 *
 * **Ownership is the scope** (`task-ownership.ts`): a caller manages only the
 * tasks it OWNS — the tasks its own task filed, or, for a supervisor, the
 * tasks of its tree (and a role session's backlog and earlier sessions, which
 * its role owns). A task a person filed, or another agent, is refused, naming
 * its owner. The caller's own task is never the task edited or dropped, but it
 * may be the other end of a dependency: removing it from a task's `after`
 * edits only that task (a task once wired after the caller could otherwise
 * never launch while the caller stays in progress). Every id an edit names —
 * the task and each other end — is checked before anything is written, and
 * the write is one transaction, so a refused edit changes nothing.
 *
 * **What an owner may change** depends on `tasks.manage` (a supervisor's
 * root): with it, everything — title, description, dependencies, track, how
 * it starts; without it (an agent managing what it filed) the content and
 * dependencies, the drop, and the hand-off, never `start` or `track`: a filer
 * launches nothing its filing grant would not (an interactive agent's
 * sidequests stay for a person to start).
 *
 * `start: "armed"` queues the task for auto-start, whatever its track, but
 * only within the caller's OWN tree: a task owned beyond it (a role's backlog
 * task, an earlier session's tree) is edited or dropped, never armed — it
 * would launch unwatched. `manual` disarms it. `track` moves the task between
 * the main track and the sidequests; arming never changes it (when both are
 * given, the default model of an arm is the NEW track's).
 *
 * **Hand-off** (`background_supervisor`, needs the `tasks.file` grant's `backlog`):
 * passes the task to a listed background supervisor's backlog, in the same
 * transaction as the rest of the edit (so new context and the hand-off are one
 * call) — ending as an `add_task` backlog filing would: a root depending on
 * nothing, never armed, the role's. The caller owns it no more.
 *
 * **A person's grant** (`tasks.manage-unowned`, on the caller's own task —
 * `tasks/task-mandate/manage-grant`): a task the caller does not own is then
 * `granted` instead of refused, for its content, its dependencies and a drop
 * only — never armed, retracked or handed off (that would launch work or
 * move ownership), never a drop of a task other active tasks depend on, nor
 * a `remove_after` on an armed one (either could launch work no one asked
 * for). Each granted id gets an audit record, written in the transaction of
 * the edit or drop it records (`UnownedRecord`), where the grant is also
 * checked again — a grant switched off meanwhile refuses the write.
 */

import {
  assertChoiceLaunchable,
  type ModelCatalog,
  type ModelChoice,
} from "@plugins/conversations/plugins/model-provider/core";
import type { TaskTrack } from "@plugins/tasks/plugins/task-track/core";
import { formatManageAnswer } from "../../core";

export const EDIT_STARTS = ["armed", "manual"] as const;
export type EditStart = (typeof EDIT_STARTS)[number];

export interface EditTaskInput {
  task_id: string;
  title?: string;
  description?: string | null;
  add_after?: string[];
  remove_after?: string[];
  start?: EditStart;
  /** The model an armed task launches with; absent = the default for the
   * task. Only with `start: "armed"`. */
  model?: ModelChoice;
  /** Move the task to this track; absent = its track is unchanged. */
  track?: TaskTrack;
  /** Hand the task to this listed background supervisor's backlog. */
  background_supervisor?: string;
}

export interface DropTaskInput {
  task_id: string;
}

/** What one edit writes, validated. */
export interface TaskEdit {
  taskId: string;
  title?: string;
  description?: string | null;
  addAfter: string[];
  removeAfter: string[];
  /** Arm with this model, or disarm; absent = how it starts is unchanged. */
  start?:
    | {
        kind: "armed";
        model: ModelChoice;
        /** The model is the one a person picked on the task, kept. */
        keptPick?: true;
      }
    | { kind: "manual" };
  /** The track to set; absent = unchanged. */
  track?: TaskTrack;
  /** The audit records of the ids it touches under a grant (none without). */
  unowned: UnownedRecord[];
  /** Hand the task to this role's backlog, last in the transaction; `from`
   * is the handing caller (its conversation and task). */
  handOff?: { supervisor: string; conversationId: string; fromTaskId: string };
}

export type ManageRefusal =
  | "no-task"
  | "not-found"
  | "not-owner"
  | "not-in-tree"
  | "not-permitted"
  | "root"
  | "empty"
  | "conflict"
  | "not-armable"
  | "launched"
  | "grant-limit";

/** Whether the caller owns a task (`task-ownership.ts`), read through a port:
 * `owner` is its owner in words ("filed by a person"). */
export type OwnerAnswer =
  | { kind: "not-found" }
  | { kind: "owned" }
  | { kind: "not-owned"; owner: string }
  /** Not the caller's, but a person's grant on the caller's task
   * (`grantTaskId`) lets it act on it. */
  | { kind: "granted"; owner: string; grantTaskId: string };

/** One audit record of an action on a task the caller does not own, allowed
 * by the grant on `grantTaskId`. Written with the write it records. */
export interface UnownedRecord {
  taskId: string;
  action: string;
  owner: string;
  grantTaskId: string;
  conversationId: string;
}

export type ManageOutcome =
  | { kind: "edited"; taskId: string; changed: string[] }
  | { kind: "dropped"; taskId: string }
  | { kind: "refused"; reason: ManageRefusal; message: string };

export interface ManageTasksPorts {
  /** The caller's own task, or `null` when its conversation has none. */
  callerTask: (conversationId: string) => Promise<string | null>;
  /** Whether the caller owns `taskId`. */
  ownerOf: (conversationId: string, taskId: string) => Promise<OwnerAnswer>;
  /** Whether the caller's mandate grants `tasks.manage` (arm, disarm,
   * retrack what it owns) — and, when not, what its mandate is. */
  manageGrant: (conversationId: string) => Promise<ManageGrant>;
  /** Whether the caller's filing grant has `backlog` (hand-off). */
  canHandOff: (conversationId: string) => Promise<boolean>;
  /** The root task of the caller's mandate tree, or `null` when its
   * conversation has no task or no mandate. */
  callerRoot: (conversationId: string) => Promise<string | null>;
  /** The root task of `taskId`'s mandate tree — `{ kind: "not-found" }` for
   * an id no task has. */
  rootOf: (
    taskId: string,
  ) => Promise<
    | { kind: "found"; rootTaskId: string }
    | { kind: "none" }
    | { kind: "not-found" }
  >;
  /** Why `taskId` cannot be armed (dropped), or `null` when it can. */
  unarmable: (taskId: string) => Promise<string | null>;
  /** Whether an agent already launched on `taskId` and its attempt is still
   * open: that attempt IS its launch, so arming it or queueing it behind
   * another task can no longer reach it. */
  launched: (taskId: string) => Promise<boolean>;
  /** The task's current track. */
  trackOf: (taskId: string) => Promise<TaskTrack>;
  /** Whether the task is armed to launch on its own. */
  armed: (taskId: string) => Promise<boolean>;
  /** The model a person picked on the armed task itself, or null (not armed,
   * or armed with what an agent asked for). */
  personPick: (taskId: string) => Promise<ModelChoice | null>;
  /** How many active (unsettled) tasks depend on it, transitively. */
  activeDependents: (taskId: string) => Promise<number>;
  /** The model an armed task on `track` launches with when the caller names
   * none. */
  defaultModel: (
    conversationId: string,
    track: TaskTrack,
  ) => Promise<ModelChoice>;
  /** The live model catalog a `model` is checked against. */
  modelCatalog: () => ModelCatalog;
  /** Writes the whole edit at once (the start last, so a launch sees the new
   * dependencies); `{ ok: false }` when the graph or the backlog refuses it
   * (a dependency cycle, a hand-off the role cannot take) — nothing written. */
  apply: (
    edit: TaskEdit,
  ) => Promise<{ ok: true } | { ok: false; message: string }>;
  /** Drops the task, writing `unowned` in the same transaction; `{ ok:
   * false }` when a grant it acts under is gone by then — nothing written. */
  drop: (
    taskId: string,
    unowned: UnownedRecord[],
  ) => Promise<{ ok: true } | { ok: false; message: string }>;
}

/** The caller's `tasks.manage` grant: granted, or denied under `mandate` (its
 * label) — with `side` when the conversation states its own mandate in place
 * of its task's (`taskMandate`, a label): a side chat opened beside the
 * conversation that runs the task. */
export type ManageGrant =
  | { kind: "granted" }
  | {
      kind: "denied";
      mandate: string;
      side: { taskMandate: string } | null;
    };

/** Why `start` / `track` are refused, in words: the missing grant, the
 * mandate that lacks it and, for a side chat, why it is not its task's. */
export function manageDeniedMessage(
  grant: Extract<ManageGrant, { kind: "denied" }>,
): string {
  const lines = [
    `\`start\` and \`track\` need the \`tasks.manage\` grant (arm, disarm, move between tracks), which this conversation's mandate — ${grant.mandate} — does not give: it may change the title, description, dependencies and owner of the tasks it owns, never how they start or which track they are on.`,
  ];
  if (grant.side !== null)
    lines.push(
      `This conversation was opened beside the one that runs your task, so it works as ${grant.mandate} whatever your task's mandate (${grant.side.taskMandate}) says; it runs your task — under ${grant.side.taskMandate} — once that conversation closes.`,
    );
  return lines.join(" ");
}

function refused(reason: ManageRefusal, message: string): ManageOutcome {
  return { kind: "refused", reason, message };
}

/** A task the caller acts on only under a person's grant. */
interface GrantedId {
  owner: string;
  grantTaskId: string;
}

/** Every id must be a task the caller owns — or one a person's grant lets it
 * act on (`granted`): each of `targets` (the task written), and each of
 * `refs` (the other end of a dependency) unless it is the caller's own task.
 * Returns the caller's task. */
async function checkOwned(
  conversationId: string,
  targets: string[],
  refs: string[],
  ports: ManageTasksPorts,
): Promise<
  | { refused: ManageOutcome }
  | { callerTask: string; granted: Map<string, GrantedId> }
> {
  const granted = new Map<string, GrantedId>();
  const own = await ports.callerTask(conversationId);
  if (own === null)
    return { refused: refused("no-task", "Your conversation has no task.") };
  for (const id of targets)
    if (id === own)
      return {
        refused: refused(
          "root",
          `${id} is your own task — only the tasks you filed (or, as a supervisor, the tasks of your tree) can be edited or dropped (naming it in another task's add_after / remove_after is fine).`,
        ),
      };
  for (const id of new Set([...targets, ...refs])) {
    if (id === own) continue;
    const of = await ports.ownerOf(conversationId, id);
    if (of.kind === "not-found")
      return { refused: refused("not-found", `No task ${id}.`) };
    if (of.kind === "not-owned")
      return {
        refused: refused(
          "not-owner",
          `${id} is not yours (${of.owner}) — you may only edit or drop the tasks you filed (a supervisor: the tasks of its tree).`,
        ),
      };
    if (of.kind === "granted")
      granted.set(id, { owner: of.owner, grantTaskId: of.grantTaskId });
  }
  return { callerTask: own, granted };
}

function grantLimit(message: string): ManageOutcome {
  return refused(
    "grant-limit",
    `${message} The grant a person gave your task lets you change the content and dependencies of tasks you do not own, and drop them — nothing that launches work or moves who owns them.`,
  );
}

function unownedRecord(
  id: string,
  of: GrantedId,
  action: string,
  conversationId: string,
): UnownedRecord {
  return {
    taskId: id,
    action,
    owner: of.owner,
    grantTaskId: of.grantTaskId,
    conversationId,
  };
}

export async function editTask(
  input: EditTaskInput,
  conversationId: string,
  ports: ManageTasksPorts,
): Promise<ManageOutcome> {
  const taskId = input.task_id.trim();
  const addAfter = [...new Set((input.add_after ?? []).map((s) => s.trim()))];
  const removeAfter = [
    ...new Set((input.remove_after ?? []).map((s) => s.trim())),
  ];
  const changed = [
    ...(input.title !== undefined ? ["title"] : []),
    ...(input.description !== undefined ? ["description"] : []),
    ...(addAfter.length > 0 ? ["add_after"] : []),
    ...(removeAfter.length > 0 ? ["remove_after"] : []),
    ...(input.track !== undefined ? [`track ${input.track}`] : []),
    ...(input.start !== undefined ? [`start ${input.start}`] : []),
    ...(input.background_supervisor !== undefined
      ? [`handed to ${input.background_supervisor}`]
      : []),
  ];
  if (input.model !== undefined && input.start !== "armed")
    return refused(
      "conflict",
      '`model` is the model an armed task launches with: pass it with start "armed".',
    );
  if (changed.length === 0)
    return refused(
      "empty",
      "Nothing to change: pass title, description, add_after, remove_after, track, start or background_supervisor.",
    );
  const both = addAfter.filter((id) => removeAfter.includes(id));
  if (both.length > 0)
    return refused(
      "conflict",
      `${both.join(", ")} is in both add_after and remove_after.`,
    );
  if (addAfter.includes(taskId))
    return refused("conflict", "A task cannot run after itself.");
  if (input.background_supervisor !== undefined) {
    if (input.start === "armed" || addAfter.length > 0)
      return refused(
        "conflict",
        'A task handed to a background supervisor waits in its backlog, depending on nothing and never armed: `background_supervisor` goes with no `start: "armed"` and no `add_after`.',
      );
    if (!(await ports.canHandOff(conversationId)))
      return refused(
        "not-permitted",
        "Your mandate does not let you file into a background supervisor's backlog.",
      );
  }

  const scope = await checkOwned(
    conversationId,
    [taskId],
    [...addAfter, ...removeAfter],
    ports,
  );
  if ("refused" in scope) return scope.refused;

  // A person's grant reaches content, dependencies and a drop — never what
  // launches work or moves ownership.
  const grantedTarget = scope.granted.get(taskId);
  const unowned: UnownedRecord[] = [];
  if (grantedTarget !== undefined) {
    if (input.start !== undefined || input.track !== undefined)
      return grantLimit(
        `${taskId} is not yours: \`start\` and \`track\` stay its owner's.`,
      );
    if (input.background_supervisor !== undefined)
      return grantLimit(
        `${taskId} is not yours: handing it to a background supervisor would make it that background supervisor's.`,
      );
    if (removeAfter.length > 0 && (await ports.armed(taskId)))
      return grantLimit(
        `${taskId} is armed: removing what it runs after could launch it.`,
      );
    unowned.push(
      unownedRecord(
        taskId,
        grantedTarget,
        `Edited: ${changed.join(", ")}`,
        conversationId,
      ),
    );
  }
  for (const id of addAfter) {
    const of = scope.granted.get(id);
    if (of !== undefined)
      unowned.push(
        unownedRecord(
          id,
          of,
          `Made a dependency of ${taskId} (${taskId} now runs after it)`,
          conversationId,
        ),
      );
  }
  for (const id of removeAfter) {
    const of = scope.granted.get(id);
    if (of !== undefined)
      unowned.push(
        unownedRecord(
          id,
          of,
          `Removed as a dependency of ${taskId}`,
          conversationId,
        ),
      );
  }

  // Launching and retracking stay a supervisor's (`tasks.manage`): an agent
  // managing what it filed changes its content, dependencies and owner only.
  if (input.start !== undefined || input.track !== undefined) {
    const grant = await ports.manageGrant(conversationId);
    if (grant.kind === "denied")
      return refused("not-permitted", manageDeniedMessage(grant));
  }

  // A dependency only holds back a launch that has not happened: added to a
  // task whose agent is already running, it would stop nothing and leave the
  // task shown as blocked while it runs.
  if (addAfter.length > 0 && (await ports.launched(taskId)))
    return refused(
      "launched",
      `${taskId}'s agent already launched — a task it runs after would not stop it. Message the agent with \`message_agent\` instead (e.g. to wait for ${addAfter.join(", ")}).`,
    );

  let start: TaskEdit["start"];
  // Arming launches an agent, so it stays a power over the caller's OWN tree:
  // a task owned beyond it (a role's backlog task, an earlier session's tree)
  // is edited or dropped, never armed from here — a backlog task joins the
  // tree first (a role session's `adopt_task`), so it runs watched, under the
  // session's mandate.
  if (input.start === "armed") {
    const root = await ports.callerRoot(conversationId);
    const of = await ports.rootOf(taskId);
    if (!(of.kind === "found" && of.rootTaskId === root))
      return refused(
        "not-in-tree",
        `${taskId} is outside your task tree: only a task of your tree can be armed (a background supervisor adopts a backlog task with \`adopt_task\`).`,
      );
    const why = await ports.unarmable(taskId);
    if (why !== null) return refused("not-armable", why);
    if (await ports.launched(taskId))
      return refused(
        "not-armable",
        `${taskId} already has an open attempt — message its agent with \`message_agent\` instead.`,
      );
    // A person's pick outlives an edit that names no model: only a model the
    // caller names replaces it, never its default.
    const pick =
      input.model === undefined ? await ports.personPick(taskId) : null;
    const model =
      input.model ??
      pick ??
      (await ports.defaultModel(
        conversationId,
        input.track ?? (await ports.trackOf(taskId)),
      ));
    // The schema checks only the id grammar: whether this machine can run the
    // version is the live catalog's answer, listed in the refusal.
    assertChoiceLaunchable(model, ports.modelCatalog());
    start = {
      kind: "armed",
      model,
      ...(pick !== null ? { keptPick: true as const } : {}),
    };
  } else if (input.start === "manual") {
    start = { kind: "manual" };
  }

  const out = await ports.apply({
    taskId,
    ...(input.title !== undefined ? { title: input.title } : {}),
    ...(input.description !== undefined
      ? { description: input.description }
      : {}),
    addAfter,
    removeAfter,
    unowned,
    ...(start ? { start } : {}),
    ...(input.track !== undefined ? { track: input.track } : {}),
    ...(input.background_supervisor !== undefined
      ? {
          handOff: {
            supervisor: input.background_supervisor,
            conversationId,
            fromTaskId: scope.callerTask,
          },
        }
      : {}),
  });
  if (!out.ok) return refused("conflict", out.message);
  return { kind: "edited", taskId, changed };
}

export async function dropTask(
  input: DropTaskInput,
  conversationId: string,
  ports: ManageTasksPorts,
): Promise<ManageOutcome> {
  const taskId = input.task_id.trim();
  const scope = await checkOwned(conversationId, [taskId], [], ports);
  if ("refused" in scope) return scope.refused;
  const granted = scope.granted.get(taskId);
  const unowned: UnownedRecord[] = [];
  if (granted !== undefined) {
    const dependents = await ports.activeDependents(taskId);
    if (dependents > 0)
      return grantLimit(
        `${taskId} has ${dependents} active task${dependents === 1 ? "" : "s"} depending on it: dropping it would unblock them.`,
      );
    unowned.push(unownedRecord(taskId, granted, "Dropped", conversationId));
  }
  const out = await ports.drop(taskId, unowned);
  if (!out.ok) return refused("grant-limit", out.message);
  return { kind: "dropped", taskId };
}

export function renderManageOutcome(out: ManageOutcome): string {
  return formatManageAnswer(
    out.kind === "refused" ? { kind: "refused", message: out.message } : out,
  );
}
