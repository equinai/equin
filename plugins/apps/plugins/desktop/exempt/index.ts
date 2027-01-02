import type { Exemptions } from "@plugins/framework/plugins/tooling/plugins/exempt/core";

export default [
  {
    rule: "surface-parts/no-spacing-in-feature",
    paths: ["."],
    kind: "debt",
    task: "task-1795999952-4462c1",
    reason:
      "Not migrated to surface parts yet: 8 files state their own insets (padding or margin classes, <Inset>). The entry goes when this app is built from parts.",
  },
] satisfies Exemptions;
