import { externalServiceSpec } from "@plugins/integrations/plugins/billing/core";

/**
 * YouTube's public oEmbed endpoint: whether a video plays in an embed, its
 * title and channel. Asked by the server's client and, on a browser host, from
 * the visitor's browser (`ExternalHosts.Declare`) — it answers any origin.
 */
export const YOUTUBE_OEMBED = externalServiceSpec({
  id: "youtube",
  provider: "google",
  account: "public",
  hosts: ["www.youtube.com"],
  consoleUrl: "https://www.youtube.com/oembed",
  cost: {
    free: "oEmbed is a public, keyless endpoint: no account, no quota units, nothing billed.",
  },
  limits: {
    none: "oEmbed takes no key and publishes no quota; equin asks it once per video a person adds.",
  },
});
