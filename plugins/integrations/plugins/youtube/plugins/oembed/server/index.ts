import type { ServerPluginDefinition } from "@plugins/framework/plugins/server-core/core";
import { ExternalService } from "@plugins/integrations/plugins/billing/server";
import { youtubeEmbedService } from "@plugins/integrations/plugins/youtube/core";
import { youtubeService } from "./internal/service";

export { checkOembed } from "./internal/oembed";
export type { OembedCheck, OembedMeta } from "./internal/oembed";

export default {
  description:
    "YouTube's oEmbed endpoint, server half: checkOembed(videoId) asks whether a video plays in an embed (status code mapped by youtube's statusFromOembedCode, plus the title and channel of a 200). Portable — no yt-dlp in its closure — so a browser host asks it too; lists the endpoint (youtube, free) and the embedded player the page loads (youtube-embed, free) in the external-service catalogue.",
  contributions: [
    ExternalService(youtubeService),
    // The embedded player, declared by youtube's web half. Listed here because
    // youtube's own server half runs yt-dlp, so no browser host boots it.
    ExternalService(youtubeEmbedService),
  ],
} satisfies ServerPluginDefinition;
