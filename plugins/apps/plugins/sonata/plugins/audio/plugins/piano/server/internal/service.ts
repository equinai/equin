import { defineExternalService } from "@plugins/integrations/plugins/billing/server";

/** The grand piano's samples, fetched by the splendid-grand-piano asset mirror on a cache miss. */
export const pianoService = defineExternalService({
  id: "splendid-grand-piano",
  provider: "splendid-grand-piano",
  account: "anonymous",
  hosts: ["smpldsnds.github.io"],
  consoleUrl: "https://github.com/smpldsnds/sample-sets",
  cost: {
    free: "Static files on GitHub Pages, read anonymously: no account, no key, nothing billed.",
  },
  limits: {
    none: "GitHub Pages serves static files without a published per-client limit; each file is downloaded once, then served from the asset mirror's cache.",
  },
});
