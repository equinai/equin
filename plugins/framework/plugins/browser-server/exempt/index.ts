import type { Exemptions } from "@plugins/framework/plugins/tooling/plugins/exempt/core";

export default [
  {
    rule: "endpoints/no-raw-web-fetch",
    paths: ["web/frame-serving.ts"],
    kind: "sanctioned",
    reason:
      "askForScript requests a static build artifact (the frame-serving Service Worker's script), never an endpoint, after the browser refused to register it: how the script is answered — an error, another type, nothing at all — is what tells our fault from the visitor's network. No endpoint, live read or transport can ask it.",
  },
  {
    rule: "surface-parts/no-spacing-in-feature",
    paths: ["."],
    kind: "debt",
    task: "task-1795999952-4462c1",
    reason:
      "Not migrated to surface parts yet: 1 file states its own insets (padding or margin classes, <Inset>). The entry goes when this app is built from parts.",
  },
] satisfies Exemptions;
