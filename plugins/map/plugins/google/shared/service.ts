import { declareBrowserService } from "@plugins/integrations/plugins/billing/core";

/**
 * Google's Maps JavaScript API, as the page loads it: its script, tiles and
 * the vector map's styles, keyed by the page's public browser key. Only the
 * browser calls it (the renderer's `GoogleMapRenderer`); the server lists it
 * in the catalogue. Its Roboto comes from Google Fonts, a service of its own
 * (`google-fonts`).
 */
export const googleMapsJsService = declareBrowserService({
  id: "google-maps-js",
  provider: "google",
  account: "cloud-billing",
  hosts: [
    "maps.googleapis.com",
    "maps.gstatic.com",
    "mapsresources-pa.googleapis.com",
  ],
  consoleUrl: "https://console.cloud.google.com/google/maps-apis/metrics",
  cost: {
    uncounted:
      "Billed per map load (Dynamic Maps) past Google's free monthly allowance, to the Cloud billing account the browser key belongs to; the page loads it with that key and nothing reports a load back, so no meter counts them. It draws on the Developer Program credit (which no meter reads).",
  },
  limits: {
    uncounted:
      "The Cloud project's Maps JavaScript API quota (map loads per minute and per day, as set in the console) caps it; equin loads a map when a person opens one, far below it, and no meter counts the loads.",
  },
});
