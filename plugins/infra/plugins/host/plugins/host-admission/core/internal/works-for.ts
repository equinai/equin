import { z } from "zod";

/**
 * A process whose work belongs to a process it does not descend from
 * (`locks/works-for/<pid>-<n>.json`), flocked for its life. Who a process
 * works for is otherwise read off the process tree, and a browser started
 * outside the Agent Bash sandbox for a script inside it is a child of the
 * backend that started it, not of the script: this marker is the missing edge.
 */
export const WorksForMarkerSchema = z.object({
  v: z.literal(1),
  /** The process that works for another: its whole subtree goes with it. */
  pid: z.number().int().positive(),
  /** The process it works for. */
  forPid: z.number().int().positive(),
});
export type WorksForMarker = z.infer<typeof WorksForMarkerSchema>;
