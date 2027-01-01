import type { Exemptions } from "@plugins/framework/plugins/tooling/plugins/exempt/core";

export default [
  {
    rule: "no-db-backed-notify",
    paths: ["machine/internal/resources.ts"],
    kind: "sanctioned",
    reason:
      "places.search's truth is Google's answer to one question (`fixed`). The only Postgres its loader reaches is the Places billing service's metering (the call's SKU counted in billing_counts before it is sent): a write the call makes, never a read the answer depends on — the budget rung it searches at is the question's own param, read by the browser from the counts.",
  },
  {
    rule: "investigate:failures-registered",
    paths: ["core/internal/resources.ts"],
    kind: "sanctioned",
    reason:
      "`businessStatus` tints Permanently closed destructive so a closed place stands out on the map and in the list, but a place Google reports closed is a fact about the world, not a failure someone must act on: there is nothing for an agent to investigate.",
  },
  {
    rule: "boundaries:machine-portable-declaration",
    paths: ["machine/internal/price-job.ts"],
    kind: "sanctioned",
    reason:
      "The `places.prices` warm-up queues `places.fetch-prices`, which calls Google with the computer's Places key: only the desktop half may call the Places API, so on a browser host there is no job to queue and nothing to warm up.",
  },
] satisfies Exemptions;
