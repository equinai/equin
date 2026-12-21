import type { ServerPluginDefinition } from "@plugins/framework/plugins/server-core/core";
import { ExternalService } from "@plugins/integrations/plugins/billing/server";
import { emojibaseMirror } from "./internal/mirror";
import { emojibaseService } from "./internal/service";

/** The mirror, for this plugin's prewarm descriptor. */
export { emojibaseMirror } from "./internal/mirror";

export default {
  description:
    "Registers the emojibase data mirror so the emoji picker's data is served same-origin (offline-capable after one warm-up) rather than fetched from the CDN by the browser, and declares jsDelivr's CDN it downloads from as the emojibase-cdn external service.",
  contributions: [ExternalService(emojibaseService)],
  register: [emojibaseMirror],
} satisfies ServerPluginDefinition;
