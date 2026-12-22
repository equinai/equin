import type { Exemptions } from "@plugins/framework/plugins/tooling/plugins/exempt/core";

export default [
  {
    rule: "boundaries/no-platform-api",
    paths: ["core/internal/parent.ts", "core/internal/serve.ts"],
    kind: "debt",
    task: "task-1792338443-riwqev",
    reason:
      "called by the lock primitives, themselves in core/ and not yet split into server/ + machine/",
  },
] satisfies Exemptions;
