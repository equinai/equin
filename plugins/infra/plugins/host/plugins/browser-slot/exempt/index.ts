import type { Exemptions } from "@plugins/framework/plugins/tooling/plugins/exempt/core";

export default [
  {
    rule: "boundaries/no-platform-api",
    paths: ["core/internal/lease.ts", "core/internal/serve.ts"],
    kind: "sanctioned",
    reason:
      "Both ends of a unix socket between a CLI command and the script it started. They sit in core/ because the script's end is asked for by an e2e/ module, whose row reaches no other folder of another plugin; no page loads either.",
  },
] satisfies Exemptions;
