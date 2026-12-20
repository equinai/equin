import { defineExternalService } from "@plugins/integrations/plugins/billing/server";

/** The General MIDI soundfont's samples, fetched by the gm-soundfont asset mirror on a cache miss. */
export const soundfontService = defineExternalService({
  id: "gm-soundfont",
  provider: "gm-soundfont",
  account: "anonymous",
  hosts: ["gleitz.github.io"],
  consoleUrl: "https://github.com/gleitz/midi-js-soundfonts",
  cost: {
    free: "Static files on GitHub Pages, read anonymously: no account, no key, nothing billed.",
  },
  limits: {
    none: "GitHub Pages serves static files without a published per-client limit; each file is downloaded once, then served from the asset mirror's cache.",
  },
});
