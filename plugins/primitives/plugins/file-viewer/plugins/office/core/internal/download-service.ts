import { declareDownloadService } from "@plugins/integrations/plugins/billing/core";

/**
 * The Document Foundation's download server, which publishes LibreOffice's
 * stable releases: the pinned macOS disk image is downloaded from it.
 * download.documentfoundation.org answers with a redirect to one of its
 * volunteer mirrors, which curl follows; the sha256 pin holds whichever mirror
 * serves it. Declared in core, so the barrel that lists it need not load the
 * deps engine; listed in the catalogue by this plugin's machine barrel.
 */
export const libreOfficeDownloadsService = declareDownloadService({
  id: "libreoffice-downloads",
  provider: "documentfoundation",
  account: "anonymous",
  hosts: ["download.documentfoundation.org"],
  consoleUrl: "https://www.libreoffice.org/download/download-libreoffice/",
  cost: {
    free: "LibreOffice's public release downloads: no account, nothing billed.",
  },
  limits: {
    none: "The mirror network publishes no download limit; the pinned disk image is downloaded once into the deps cache, when the user opts in.",
  },
});
