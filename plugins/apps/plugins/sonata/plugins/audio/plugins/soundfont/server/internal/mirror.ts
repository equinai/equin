import { defineAssetMirror } from "@plugins/infra/plugins/asset-mirror/server";
import { soundfontSource } from "../../shared/source";
import { soundfontService } from "./service";

/**
 * The gm-soundfont mirror: smplr's default soundfont CDN, pinned to one kit
 * directory, fetched through the `gm-soundfont` service's client. smplr's
 * `Soundfont` loads each instrument from Benjamin Gleitzman's pre-rendered
 * `midi-js-soundfonts` package: `<kit>/<gleitz-name>-<format>.js`. The kit
 * (`MusyngKite` — smplr's default, the better-sounding of the two) is baked
 * into the base so the *remaining* path segment the mirror sees is a single
 * FLAT file name (`flute-mp3.js`), as the asset-mirror route requires. The
 * mirror fetches `<base>/<file>` on a cache miss and serves it same-origin
 * thereafter, so the browser only ever talks to the local server after one
 * warm-up.
 *
 * Format is fixed to `mp3` (see web/voices.ts): mp3 is universally supported,
 * so unlike the piano's ogg/m4a split there is no per-browser format
 * negotiation.
 */
export const soundfontMirror = defineAssetMirror({
  source: soundfontSource,
  service: soundfontService,
  remoteBaseUrl: "https://gleitz.github.io/midi-js-soundfonts/MusyngKite",
});
