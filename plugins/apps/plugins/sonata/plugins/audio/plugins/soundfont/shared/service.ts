import { externalServiceSpec } from "@plugins/integrations/plugins/billing/core";

/**
 * The General MIDI soundfont's samples: fetched by the gm-soundfont asset mirror on a cache miss (its server client), and by a browser host's mirror from the page (`ExternalHosts.Declare`).
 * One spec, so the server's client and the page's declaration name the same
 * id and hosts.
 */
export const SOUNDFONT_SAMPLES = externalServiceSpec({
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
