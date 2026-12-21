import { declareDownloadService } from "@plugins/integrations/plugins/billing/core";

/**
 * OpenGameArt.org's files: CC0 sounds and music the films are cut with (the
 * film engine's mouse click, the promo film's track), each pinned by sha256.
 * Declared in core, so the barrel that lists it need not load the deps engine;
 * listed in the catalogue by this plugin's server barrel.
 */
export const openGameArtService = declareDownloadService({
  id: "opengameart",
  provider: "opengameart",
  account: "anonymous",
  hosts: ["opengameart.org"],
  consoleUrl: "https://opengameart.org/",
  cost: {
    free: "A community archive of freely licensed game art, downloaded anonymously: no account, nothing billed.",
  },
  limits: {
    none: "OpenGameArt publishes no download limit; each pinned file is downloaded once into the deps cache.",
  },
});
