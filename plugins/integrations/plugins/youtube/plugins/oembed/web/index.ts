import type { PluginDefinition } from "@plugins/framework/plugins/web-sdk/core";
import { ExternalHosts } from "@plugins/framework/plugins/browser-server/web";
import { YOUTUBE_OEMBED } from "../shared/service";

export default {
  description:
    "YouTube's oEmbed endpoint, web half: declares the host a browser host asks it at, from the visitor's browser.",
  contributions: [
    ExternalHosts.Declare({
      service: YOUTUBE_OEMBED,
      reason:
        "Asking YouTube whether a video plays in an embed, and what it is called.",
    }),
  ],
} satisfies PluginDefinition;
