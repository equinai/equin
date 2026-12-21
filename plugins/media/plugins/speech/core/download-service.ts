import { declareDownloadService } from "@plugins/integrations/plugins/billing/core";

/**
 * Hugging Face model repositories, each file read at a pinned commit
 * (`huggingface.co/<repo>/resolve/<sha>/<file>`): the speech engines' models.
 * huggingface.co answers a large file with a redirect to its own storage CDN,
 * which curl follows. Declared in core, so the barrel that lists it need not
 * load the deps engine; listed in the catalogue by this plugin's server
 * barrel.
 */
export const huggingFaceModelsService = declareDownloadService({
  id: "huggingface-models",
  provider: "huggingface",
  account: "anonymous",
  hosts: ["huggingface.co"],
  consoleUrl: "https://huggingface.co/settings/billing",
  cost: {
    free: "Public model repositories, downloaded anonymously: no account, no token, nothing billed.",
  },
  limits: {
    uncounted:
      "Hugging Face rate-limits anonymous downloads per IP address (a 429 past it) without committing to a figure; each pinned model file is downloaded once into the deps cache, when the user sets up an engine.",
  },
});
