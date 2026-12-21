import { z } from "zod";
import { defineCapability } from "@plugins/tasks/plugins/orchestration/plugins/mandate/plugins/policy/core";

/**
 * May switch its own task to a supervisor mandate (`become_supervisor`): an
 * agent whose task turned out too big for one context becomes the supervisor
 * of a tree it splits the work into. The granted value is the id of the
 * mandate it switches to (a `MandateRef.id`) — the plain `supervisor` for an
 * interactive task, an automation's own supervisor mandate for an
 * automation's (keeping its Push setting and its report). No grant, no tool.
 */
export const mandateEscalate = defineCapability<string>({
  id: "mandate.escalate",
  schema: z.string().min(1),
  label: "Switch its own task to supervisor",
});
