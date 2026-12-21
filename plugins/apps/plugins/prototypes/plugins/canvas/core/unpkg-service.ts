import { declareBrowserService } from "@plugins/integrations/plugins/billing/core";

/**
 * unpkg, as a prototype's frame loads it: the blank template
 * (`prototypes/_template`) pulls React, ReactDOM and Babel from it, and every
 * prototype keeps those script tags. Only the frame (the browser) reaches it.
 */
export const unpkgService = declareBrowserService({
  id: "unpkg",
  provider: "unpkg",
  account: "public",
  hosts: ["unpkg.com"],
  consoleUrl: "https://github.com/unpkg/unpkg",
  cost: {
    free: "unpkg is a free public CDN for npm packages: no account, no key, nothing billed.",
  },
  limits: {
    none: "unpkg publishes no per-client limit, and the browser caches each pinned script it loads.",
  },
});
