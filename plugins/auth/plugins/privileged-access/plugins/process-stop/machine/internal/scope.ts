import { z } from "zod";
import { cappedList } from "@plugins/packages/plugins/list-bound/core";
import { PIDS_MAX, StopTargetSchema } from "./processes";

/** The processes to stop, as the kernel described them when the agent asked. */
export const ProcessStopScopeSchema = z.strictObject({
  processes: cappedList(StopTargetSchema, { max: PIDS_MAX }),
});
export type ProcessStopScope = z.infer<typeof ProcessStopScopeSchema>;
