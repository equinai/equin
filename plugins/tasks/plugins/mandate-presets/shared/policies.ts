import {
  mandatePolicy,
  type Grant,
  type MandatePolicy,
} from "@plugins/tasks/plugins/orchestration/plugins/mandate/plugins/policy/core";
import {
  tasksFile,
  tasksManage,
  type TasksFileGrant,
} from "@plugins/tasks/plugins/tasks-core/core";
import {
  exitClean,
  flagRaise,
  pushPolicy,
  sessionHandoff,
  type PushPolicy,
} from "@plugins/conversations/plugins/conversation-view/plugins/push-and-exit/plugins/capabilities/core";
import { reportRequired } from "@plugins/tasks/plugins/outcome-report/plugins/capability/core";
import {
  watchChildren,
  watchTree,
} from "@plugins/tasks/plugins/orchestration/plugins/watch/plugins/capabilities/core";
import { contextCompact } from "@plugins/conversations/plugins/self-compact/plugins/capability/core";
import { messageTree } from "@plugins/tasks/plugins/orchestration/plugins/message/plugins/capability/core";
import { mandateEscalate } from "@plugins/tasks/plugins/supervisor-run/plugins/capability/core";
import { decisionsOpen } from "@plugins/tasks/plugins/decisions/plugins/capability/core";
import { supervisorMandate } from "../core";

// What each preset grants — the bodies of their MandateDefinitions (server),
// computed at every resolution. The refs (and what each mandate is for) are
// in core.

/** What `interactiveMandate` (core) grants — its definition's body. */
export function interactivePolicy(): MandatePolicy {
  return mandatePolicy([
    tasksFile.grant({
      main: { start: ["after"] },
      sidequest: { start: ["manual"] },
      backlog: true,
    }),
    pushPolicy.grant("on-request"),
    exitClean.grant("on-request"),
    flagRaise.grant(true),
    // Asked to by the context nudge (runtime-sdk) once the context is large.
    contextCompact.grant(true),
    // May become a supervisor when the task outgrows one context.
    mandateEscalate.grant(supervisorMandate.id),
  ]);
}

/** What a mandate built on the supervisor preset adds to it. */
export interface SupervisorExtraGrants {
  whole?: readonly Grant[];
  root?: readonly Grant[];
  below?: readonly Grant[];
  /**
   * How the tree pushes, for a tree nobody drives (an automation's, its Push
   * setting): the root pushes on it instead of `on-request`, and the workers
   * below on it too (they get no push policy otherwise — the repo rule, their
   * supervisor tells them). Absent ⇒ the preset's: `on-request` at the root.
   */
  push?: PushPolicy;
}

/**
 * What `supervisorMandate` (core) grants — its definition's body — plus, for
 * a mandate that inherits it (a background supervisor's), the grants `extra` adds.
 * A capability granted twice (in the preset and in `extra`) throws.
 */
export function supervisorPolicy(
  extra: SupervisorExtraGrants = {},
): MandatePolicy {
  const { push, ...grants } = extra;
  return supervisorTree(
    [
      pushPolicy.grant(push ?? "on-request"),
      exitClean.grant("on-request"),
      watchTree.grant(true),
      // Decisions are the supervisor's: a worker (or a sub-supervisor) raises
      // what needs the user to its supervisor (its report, a flag), which
      // opens them.
      decisionsOpen.grant(true),
    ],
    push === undefined
      ? grants
      : { ...grants, below: [pushPolicy.grant(push), ...(grants.below ?? [])] },
  );
}

/**
 * What `subSupervisorMandate` (core) grants. Its root is a supervisor of its
 * own subtree with the parent's powers over it (file — sub-supervisors too —,
 * manage, watch its children, message its tree), but it answers to the
 * supervisor that filed it, the way a worker does: it reports and closes once
 * done. No `decisions.open` (only the top supervisor talks to the user), no
 * `push.policy` (the repo rule, as for a worker), and no `watch.tree`: taking
 * over the tree watch would retarget the parent's watch on this very task.
 */
export function subSupervisorPolicy(): MandatePolicy {
  return supervisorTree([
    reportRequired.grant(true),
    exitClean.grant("when-done"),
  ]);
}

/**
 * The shape both supervisor presets share: the whole-tree powers, the root's
 * filing and management, the workers below — `rootOwn` being what differs at
 * the root (how it closes, whom it answers to).
 */
function supervisorTree(
  rootOwn: readonly Grant[],
  extra: SupervisorExtraGrants = {},
): MandatePolicy {
  // Granted the root and the workers alike; only what a task filed with no
  // `after` waits on, and whether it may file a supervisor, differ.
  const filing: TasksFileGrant = {
    main: { start: ["now", "after", "manual"] },
    sidequest: { start: ["manual"] },
    backlog: true,
  };
  return mandatePolicy(
    [
      watchChildren.grant(true),
      messageTree.grant(true),
      flagRaise.grant(true),
      contextCompact.grant(true),
      ...(extra.whole ?? []),
    ],
    {
      root: [
        // The root stays in progress all session: a task it files waiting on
        // it could never launch while it orchestrates. It may file a
        // sub-supervisor to lead a part of its work.
        tasksFile.grant({ ...filing, defaultAfter: "none", supervise: true }),
        tasksManage.grant(true),
        // A long-lived supervisor whose context filled hands its work to a
        // fresh conversation (`handoff`) instead of losing it.
        sessionHandoff.grant(true),
        ...rootOwn,
        ...(extra.root ?? []),
      ],
      below: [
        tasksFile.grant(filing),
        reportRequired.grant(true),
        exitClean.grant("when-done"),
        ...(extra.below ?? []),
      ],
    },
  );
}
