import { declareDownloadService } from "@plugins/integrations/plugins/billing/core";

/**
 * Files downloaded from public GitHub repositories: release assets
 * (`githubReleaseDownload`, and a release URL spelled by hand) and a pinned
 * commit's files (`github.com/<repo>/raw/<sha>/…`,
 * `raw.githubusercontent.com`). github.com answers a release asset or a `raw/`
 * path with a redirect to its own CDN (release-assets / objects /
 * raw.githubusercontent.com), which curl follows. Declared in core, so the
 * server barrel that lists it need not load the deps engine; listed in the
 * catalogue by this plugin's server barrel.
 */
export const githubDownloadsService = declareDownloadService({
  id: "github-downloads",
  provider: "github",
  account: "public",
  hosts: ["github.com", "raw.githubusercontent.com"],
  consoleUrl: "https://github.com/settings/billing",
  cost: {
    free: "Public repositories' release assets and files, downloaded anonymously: no account, no key, nothing billed.",
  },
  limits: {
    none: "GitHub publishes no limit on anonymous release-asset or raw-file downloads; each pinned file is downloaded once into the deps cache.",
  },
});
