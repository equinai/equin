import { declareBrowserService } from "@plugins/integrations/plugins/billing/core";

/**
 * Google Fonts, as the page loads them: the stylesheet from
 * fonts.googleapis.com and the font files it points at from
 * fonts.gstatic.com. Loaded by the browser, never by a backend — by this
 * plugin's loader (a theme's fonts), by the Maps JavaScript API (its Roboto)
 * and by a prototype's frame (its own `<link>`). Each names this service in
 * its `ExternalHosts.Declare`.
 */
export const googleFontsService = declareBrowserService({
  id: "google-fonts",
  provider: "google",
  account: "public",
  hosts: ["fonts.googleapis.com", "fonts.gstatic.com"],
  consoleUrl: "https://fonts.google.com/",
  cost: {
    free: "Google Fonts is free and keyless: no account, nothing billed.",
  },
  limits: {
    none: "Google Fonts publishes no per-client limit, and the browser caches every stylesheet and font file it loads.",
  },
});
