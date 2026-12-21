import type { ServerPluginDefinition } from "@plugins/framework/plugins/server-core/core";
import { ExternalService } from "@plugins/integrations/plugins/billing/server";
import { soundfontMirror } from "./internal/mirror";
import { soundfontService } from "./internal/service";

/** The mirror, for this plugin's prewarm descriptor. */
export { soundfontMirror } from "./internal/mirror";

/**
 * Registers the General MIDI soundfont asset mirror so the web voices can fetch
 * each instrument's samples from `/api/asset-mirror/gm-soundfont/…` (same-origin,
 * cached to `~/.equin/cache/asset-mirror/`) instead of the remote gleitz CDN. After one online
 * warm-up per instrument, that timbre sounds fully offline.
 */
export default {
  description:
    "Registers the gm-soundfont asset mirror so the General MIDI instruments' samples are served same-origin (offline-capable) rather than streamed from the remote gleitz CDN.",
  contributions: [ExternalService(soundfontService)],
  register: [soundfontMirror],
} satisfies ServerPluginDefinition;
