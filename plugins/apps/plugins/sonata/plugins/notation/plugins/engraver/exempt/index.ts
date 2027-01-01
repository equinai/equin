import type { Exemptions } from "@plugins/framework/plugins/tooling/plugins/exempt/core";

export default [
  {
    rule: "endpoints/no-raw-web-fetch",
    paths: ["web/internal/engrave.worker.ts"],
    kind: "sanctioned",
    reason:
      "The engraving worker reads the font files emitted beside its own bundle, as bytes for Verovio to measure with. They are build assets, not the server's data, and a worker has no transport to read through.",
  },
] satisfies Exemptions;
