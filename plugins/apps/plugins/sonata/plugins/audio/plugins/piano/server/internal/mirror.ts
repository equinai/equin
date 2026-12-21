import { defineAssetMirror } from "@plugins/infra/plugins/asset-mirror/server";
import { pianoSource } from "../../shared/source";
import { pianoService } from "./service";

/**
 * The splendid-grand-piano mirror: smplr's default `SplendidGrandPiano`
 * sample CDN, fetched through the `splendid-grand-piano` service's client.
 * The asset mirror fetches `<base>/<sample>.<format>` (e.g. `PP%20C%231.ogg`)
 * on demand and caches it locally, so the browser only ever talks to the
 * local server.
 */
export const pianoMirror = defineAssetMirror({
  source: pianoSource,
  service: pianoService,
  remoteBaseUrl:
    "https://smpldsnds.github.io/sfzinstruments-splendid-grand-piano/samples",
});
