import { and, eq, isNull } from "drizzle-orm";
import { z } from "zod";
import { db } from "@plugins/database/server";
import { defineJob } from "@plugins/infra/plugins/jobs/server";
import {
  TaskStatusSchema,
  type TaskStatus,
} from "@plugins/tasks/plugins/tasks-core/core";
import { _taskHandoffs } from "./tables";
import { claimOf } from "./successor";
import { openContinuation } from "./continuation";

const h = _taskHandoffs;

/** A task that reads one of these has ended: its successor may run. */
const ENDED_STATUSES: readonly TaskStatus[] = ["attempted", "done", "dropped"];

/**
 * A task ended: launch its successor when it handed off — the claiming
 * successor's (a background supervisor's next session), else the default
 * continuation. The launch itself takes the hand-off, so a successor another
 * path launched first (a role session opened from the pane) received it
 * already and this does nothing.
 */
export const handoffLaunchJob = defineJob({
  name: "handoff.launch",
  description:
    "Launches the task that continues a task's work once a task that handed off has ended.",
  hold: "seconds",
  input: z.object({}),
  event: z
    .object({ taskId: z.string(), status: TaskStatusSchema })
    .passthrough(),
  dedup: "none",
  when: (event) => ENDED_STATUSES.includes(event.status),
  run: async ({ event }) => {
    if (event === undefined) return;
    const [pending] = await db
      .select({ fromTaskId: h.fromTaskId })
      .from(h)
      .where(and(eq(h.fromTaskId, event.taskId), isNull(h.consumedAt)));
    if (!pending) return;
    const successor = await claimOf(event.taskId);
    if (successor !== null) await successor.open(event.taskId);
    else await openContinuation(event.taskId);
  },
});
