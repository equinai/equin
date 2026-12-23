import type { Exemptions } from "@plugins/framework/plugins/tooling/plugins/exempt/core";

export default [
  {
    rule: "boundaries/no-platform-api",
    paths: ["shared/entrypoints.ts", "shared/native-packages.ts"],
    kind: "debt",
    task: "task-1792338443-riwqev",
    reason: "not yet split into server/ + machine/",
  },
  {
    rule: "blocking-fs/sync-named",
    paths: ["shared/entrypoints.ts", "shared/native-packages.ts"],
    kind: "sanctioned",
    reason:
      "Host tooling only: no backend loads these modules (blocking-fs:sync-named-reach measures the backends' import graph), so their blocking helpers hold only the CLI's, a check's or a script's own thread.",
  },
] satisfies Exemptions;
