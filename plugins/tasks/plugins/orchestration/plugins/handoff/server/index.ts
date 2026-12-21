import type { ServerPluginDefinition } from "@plugins/framework/plugins/server-core/core";
import { Trigger } from "@plugins/infra/plugins/events/server";
import { taskStatusChanged } from "@plugins/tasks/plugins/tasks-core/server";
import { handoffLaunchJob } from "./internal/launch-job";

export { Handoff, claimOf } from "./internal/successor";
export type {
  HandoffSuccessor,
  HandoffSuccessorEntry,
} from "./internal/successor";
export type { HandoffCarryEntry } from "./internal/carry";
export { handoffCarries } from "./internal/carry";
export { recordHandoff } from "./internal/record";
export { continuedMandateOf } from "./internal/continuation";
export {
  consumeHandoff,
  handedModelOf,
  handoffBrief,
  pendingHandoffOf,
} from "./internal/take";
export type { TakenHandoff } from "./internal/take";

export default {
  description:
    "A task's hand-off to the task that continues its work in a fresh context: task_handoffs holds the ending conversation's note (recordHandoff — written by push-and-exit's handoff tool), and once that task has ended the handoff.launch job launches its successor — the claiming Handoff.Successor's (a background supervisor's next session), else the default continuation: a new task beside the old one with its title and mandate (an owned mandate needs its owner's successor), briefed with its hand-off chain's first task's description then the note, its tree empty unless the hand-off moved the open tasks, its carried launch options copied (carryLaunchOptions), then armed. The take (pendingHandoffOf + consumeHandoff, on the launch's transaction) runs every Handoff.Carry — what else a successor takes over (the open decisions).",
  contributions: [
    Trigger({
      on: taskStatusChanged,
      do: handoffLaunchJob,
      with: {},
      oneShot: false,
    }),
  ],
  register: [handoffLaunchJob],
} satisfies ServerPluginDefinition;
