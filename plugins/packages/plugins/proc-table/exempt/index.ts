import type { Exemptions } from "@plugins/framework/plugins/tooling/plugins/exempt/core";

export default [
  {
    rule: "boundaries/no-platform-api",
    paths: ["core/internal/proc-table.ts"],
    kind: "debt",
    task: "task-1792338443-riwqev",
    reason: "not yet split into server/ + machine/",
  },
  {
    rule: "proc-table/no-raw-group-signal",
    paths: ["core/internal/group-signal.ts"],
    kind: "sanctioned",
    reason:
      "signalProcessGroup is the one group signal every other caller is pointed at.",
  },
] satisfies Exemptions;
