import { declareDownloadService } from "@plugins/integrations/plugins/billing/core";

/**
 * kernel.org's mirror of git's release tarballs: the pinned git source the
 * checkouts' fsmonitor daemons are built from. Declared in core, so the barrel
 * that lists it need not load the deps engine; listed in the catalogue by this
 * plugin's machine barrel.
 */
export const kernelOrgMirrorsService = declareDownloadService({
  id: "kernel-org-mirrors",
  provider: "kernel-org",
  account: "anonymous",
  hosts: ["mirrors.edge.kernel.org"],
  consoleUrl: "https://mirrors.edge.kernel.org/pub/software/scm/git/",
  cost: {
    free: "kernel.org's public mirrors, downloaded anonymously: no account, nothing billed.",
  },
  limits: {
    none: "kernel.org publishes no download limit for its mirrors; the pinned tarball is downloaded once into the deps cache.",
  },
});
