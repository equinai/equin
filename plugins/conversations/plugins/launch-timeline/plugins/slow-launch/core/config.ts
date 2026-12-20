import { defineConfig } from "@plugins/config_v2/core";
import { intField } from "@plugins/fields/plugins/int/plugins/config/core";

// The two budgets of an agent launch, read live by the judge job each time a
// launch reaches the mark it judges. Both on AWAKE time (machine sleep taken
// out between the launch record's stamps, dark wakes by the slow-op funnel).
//
// The `name` is a load-bearing literal (persisted config); do not rename.
export const slowLaunchConfig = defineConfig({
  name: "slow-launch",
  fields: {
    firstTokenMs: intField({
      default: 10_000,
      min: 0,
      label: "Request → first token budget (ms)",
      description:
        "File a slow-op report (launch first-token) when an agent launch takes longer than this from its request (the conversation's creation) to the agent's first streamed token — the agent working on its prompt.",
    }),
    setupMs: intField({
      default: 60_000,
      min: 0,
      label: "Request → setup done budget (ms)",
      description:
        "File a slow-op report (launch setup) when an agent launch's whole preparation — every checkout step (claim / add, dependency store, install, fsmonitor, index refresh), the ones still running after the agent works included — ends longer than this after its request.",
    }),
  },
});
