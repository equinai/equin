import { defineAssetMirrorSource } from "@plugins/infra/plugins/asset-mirror/core";
import { SOUNDFONT_MIRROR_ID } from "./mirror";
import { SOUNDFONT_PINS } from "./pins";

/**
 * The gm-soundfont mirror's source: one `<gleitz>-mp3.js` per General MIDI
 * program 1-127, each pinned by sha256 (`./pins.ts`). `web/gm.test.ts` holds
 * the pinned set equal to the GM table's slugs — re-pin with the asset
 * mirror's `scripts/pin.ts` when it changes. Kept apart from `./mirror.ts` so
 * the web voices' bundle never carries the pins. Its remote is the server
 * mirror's (`server/internal/mirror.ts`), under the declared `gm-soundfont`
 * service.
 */
export const soundfontSource = defineAssetMirrorSource({
  id: SOUNDFONT_MIRROR_ID,
  files: SOUNDFONT_PINS,
});
