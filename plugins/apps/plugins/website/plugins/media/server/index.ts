import type { ServerPluginDefinition } from "@plugins/framework/plugins/server-core/core";
import { ExternalService } from "@plugins/integrations/plugins/billing/server";
import { websiteMediaMirror } from "./internal/mirror";
import { websiteMediaService } from "./internal/service";

export { showcasePosterPreload } from "./internal/poster-preload";

/** The mirror, for this plugin's prewarm descriptor. */
export { websiteMediaMirror } from "./internal/mirror";

export default {
  description:
    "The website's media (the showcase film and its poster), kept out of git: assets of the website-media GitHub release, pinned by sha256 and served same-origin through the asset mirror and bundled into a release by prewarm; the release's hosts are the website-media-release external service. showcasePosterPreload() is the head tag that starts the poster downloading at t0, for the page that shows it.",
  contributions: [ExternalService(websiteMediaService)],
  register: [websiteMediaMirror],
} satisfies ServerPluginDefinition;
