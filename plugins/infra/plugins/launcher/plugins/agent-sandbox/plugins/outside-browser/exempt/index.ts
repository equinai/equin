import type { Exemptions } from "@plugins/framework/plugins/tooling/plugins/exempt/core";

export default [
  {
    rule: "boundaries/no-platform-api",
    paths: ["core/internal/lease.ts"],
    kind: "sanctioned",
    reason:
      "The script-side client: it runs in an agent's own Node process (an e2e script, the layout geometry suite), listens on a Unix socket and reads the agent's environment. It sits in core/ because its callers are an e2e/ module and a web/ test helper, whose rows reach no other folder of another plugin; no page loads it.",
  },
  {
    rule: "endpoints/no-raw-web-fetch",
    paths: ["core/internal/lease.ts"],
    kind: "sanctioned",
    reason:
      "Runs in an agent's Node process, never in a page: it calls the backend that launched the agent by its origin (no subtree, no transport), built and read through the endpoint's contract. It cannot import endpoints/server's callEndpoint from core/.",
  },
] satisfies Exemptions;
