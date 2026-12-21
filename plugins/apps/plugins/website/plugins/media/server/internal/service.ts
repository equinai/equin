import { defineExternalService } from "@plugins/integrations/plugins/billing/server";

/**
 * The `website-media` GitHub release's assets, which the website-media mirror
 * fetches on a cache miss (and a release's prewarm bakes in): github.com
 * answers each download with a redirect to its release-assets CDN.
 */
export const websiteMediaService = defineExternalService({
  id: "website-media-release",
  provider: "github",
  account: "public",
  hosts: ["github.com", "release-assets.githubusercontent.com"],
  consoleUrl: "https://github.com/equinai/equin/releases/tag/website-media",
  cost: {
    free: "A public repository's release assets, downloaded anonymously: no account, no key, nothing billed.",
  },
  limits: {
    none: "GitHub publishes no limit on anonymous release-asset downloads; each file is downloaded once, then served from the asset mirror's cache (and a release bundles it).",
  },
});
