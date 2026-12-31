import { declareBrowserService } from "@plugins/integrations/plugins/billing/core";

/**
 * YouTube as the page embeds it: the IFrame API's script and the player's
 * frame (www.youtube.com), and the videos' thumbnails (i.ytimg.com). What the
 * frame then loads for itself (the video, its own scripts) is YouTube's page's.
 */
export const youtubeEmbedService = declareBrowserService({
  id: "youtube-embed",
  provider: "google",
  account: "public",
  hosts: ["www.youtube.com", "i.ytimg.com"],
  consoleUrl: "https://developers.google.com/youtube/iframe_api_reference",
  cost: {
    free: "The embedded player and the thumbnails are public and keyless: no account, nothing billed.",
  },
  limits: {
    none: "YouTube publishes no limit for its embedded player or its thumbnails.",
  },
});
