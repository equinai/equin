import type { Exemptions } from "@plugins/framework/plugins/tooling/plugins/exempt/core";

export default [
  {
    rule: "billing:no-content-fetch-to-service",
    paths: ["core/internal/permission.ts", "machine/internal/people.ts"],
    kind: "sanctioned",
    reason:
      "OAuth scope ids, and People API reads sent through googleApisService's own fetch. Only the sender's BIMI logo, a URL their DNS names, goes through safeFetch.",
  },
] satisfies Exemptions;
