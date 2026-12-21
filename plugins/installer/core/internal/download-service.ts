import { declareDownloadService } from "@plugins/integrations/plugins/billing/core";

/**
 * The GNU project's mirror redirector: the pinned bash release tarballs
 * install.sh's tests build. ftpmirror.gnu.org answers with a redirect to a
 * nearby volunteer mirror, which curl follows; the sha256 pin holds whichever
 * mirror serves it. Declared in core, so the barrel that lists it need not
 * load the deps engine; listed in the catalogue by this plugin's server
 * barrel.
 */
export const gnuMirrorsService = declareDownloadService({
  id: "gnu-mirrors",
  provider: "gnu",
  account: "anonymous",
  hosts: ["ftpmirror.gnu.org"],
  consoleUrl: "https://www.gnu.org/prep/ftp.html",
  cost: {
    free: "The GNU project's public release mirrors, downloaded anonymously: no account, nothing billed.",
  },
  limits: {
    none: "The mirror network publishes no download limit; each pinned tarball is downloaded once into the deps cache.",
  },
});
