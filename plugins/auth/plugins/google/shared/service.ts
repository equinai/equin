import { externalServiceSpec } from "@plugins/integrations/plugins/billing/core";

/**
 * Google's APIs reached with the user's own Google connection (one OAuth
 * client, one token): sign-in and token refresh (accounts.google.com,
 * oauth2 / openidconnect.googleapis.com, central's descriptor), Drive
 * (backups), People (Mail's sender photos, and the photos themselves, served from *.googleusercontent.com), and Pub/Sub (Gmail's push).
 * One service because one connection and one Cloud project carry them all;
 * Gmail, whose limits equin paces under, is its own (`gmail`,
 * integrations/gmail/api), and the Places API and the Gemini API bill per
 * call and are services of their own (`google-maps-places`, `gemini`).
 *
 * The spec, as data both halves import: the server builds the client from
 * it (`server/internal/service.ts`), and central's descriptor names it as
 * its `oauth.service`, so the sign-in URLs are typed against these hosts.
 * Central cannot import the client, so its calls (sign-in, refresh, the
 * signed-in identity) go through raw `fetch` to URLs its descriptor types
 * against these hosts. Every backend caller sends through the client: Drive
 * (backup/targets/google-drive), Calendar (integrations/google-calendar),
 * Pub/Sub (integrations/google-pubsub), and Mail's avatars (the People reads
 * and the photo fetches).
 */
export const GOOGLE_APIS = externalServiceSpec({
  id: "google-apis",
  provider: "google",
  account: "cloud-project",
  hosts: [
    "accounts.google.com",
    "oauth2.googleapis.com",
    "openidconnect.googleapis.com",
    "www.googleapis.com",
    "people.googleapis.com",
    "pubsub.googleapis.com",
    // Profile photos: the People API's photo URLs point at Google's image
    // CDN, whose host varies per photo (lh3, lh4, lh5, lh6, ...).
    "*.googleusercontent.com",
  ],
  consoleUrl: "https://console.cloud.google.com/apis/dashboard",
  cost: {
    free: "OAuth, Drive, People and Calendar API calls, and the profile photos Google serves from googleusercontent.com, cost nothing: Google meters them only against the Cloud project's per-minute quotas; Drive storage is the user's own Google One plan. Pub/Sub carries only Gmail's change notifications, a few KB a day, far inside its free 10 GiB a month.",
  },
  limits: {
    uncounted:
      "Each Google API has per-minute quotas per user and per project (Drive 12,000 queries a minute per user, People and Pub/Sub their own), which equin's occasional calls (sign-in, backups, sender photos, Gmail's push) never come near; the photo CDN publishes no quota. No meter counts them (central cannot import this client, and the rest send nothing a meter would pace). Gmail, the one heavy caller, is the `gmail` service with its limits as meters.",
  },
});
