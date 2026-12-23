import noRawGroupSignal from "./no-raw-group-signal";
import type { LintContribution } from "@plugins/framework/plugins/tooling/plugins/lint/core";

export default {
  name: "proc-table",
  rules: {
    // A process group is signalled by signalProcessGroup.
    "no-raw-group-signal": noRawGroupSignal,
  },
  // A test may signal raw to assert what the kernel answers, or to clean up.
  outOfScope: {
    "no-raw-group-signal": ["test", "research", "generated"],
  },
} satisfies LintContribution;
