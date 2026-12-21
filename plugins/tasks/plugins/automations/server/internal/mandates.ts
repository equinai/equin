import {
  MandateDefinitions,
  type MandateDefinitionEntry,
} from "@plugins/tasks/plugins/orchestration/plugins/mandate/plugins/definitions/server";
import { withGrants } from "@plugins/tasks/plugins/orchestration/plugins/mandate/plugins/policy/core";
import { contextCompact } from "@plugins/conversations/plugins/self-compact/plugins/capability/core";
import { mandateEscalate } from "@plugins/tasks/plugins/supervisor-run/plugins/capability/core";
import { reportRequired } from "@plugins/tasks/plugins/outcome-report/plugins/capability/core";
import { supervisorPolicy } from "@plugins/tasks/plugins/mandate-presets/server";
import { registeredAutomations } from "./registry";
import { automationSettings } from "./settings";

/**
 * Every registered automation's named mandate (`automation:<id>`): it grants
 * the automation's `spec.mandate` of its CURRENT settings, so a change in its
 * config (its Push setting) reaches every tree it filed or launched.
 *
 * Every automation's agents may compact themselves (`context.compact`),
 * added here rather than by each spec: the context nudge (runtime-sdk) asks
 * every agent past its threshold to call `compact_context`, whatever its
 * mandate, so no automation may lack it.
 *
 * An automation declared with `supervisor: true` also gets its supervisor
 * mode (`automation:<id>:supervisor`): the supervisor preset, pushing on its
 * Push setting at the root and on the workers, the root still reporting
 * (every automation's run hands back a report). Its base mandate then grants
 * `mandate.escalate` naming it, so `become_supervisor` keeps what the
 * automation was allowed instead of falling back to the plain supervisor.
 */
export const automationMandates = MandateDefinitions.Source({
  id: "automations",
  definitions: () =>
    registeredAutomations().flatMap((a): MandateDefinitionEntry[] => {
      const supervised = a.supervisedMandate;
      const base: MandateDefinitionEntry = {
        mandate: a.mandate,
        policy: () =>
          withGrants(a.spec.mandate(automationSettings(a.spec)), [
            contextCompact.grant(true),
            ...(supervised === null
              ? []
              : [mandateEscalate.grant(supervised.id)]),
          ]),
      };
      if (supervised === null) return [base];
      return [
        base,
        {
          mandate: supervised,
          policy: () =>
            supervisorPolicy({
              push: automationSettings(a.spec).push,
              root: [reportRequired.grant(true)],
            }),
        },
      ];
    }),
});
