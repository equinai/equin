/**
 * Identity of the General MIDI soundfont's sample mirror, shared by this
 * plugin's web voices (which build smplr's `instrumentUrl` from it) and its
 * server barrel (which registers the mirror). Plugin-private DRY — lives in
 * `shared/`, never imported cross-plugin. A plugin naming its own mirror is
 * fine; the asset-mirror primitive stays generic and never names the soundfont.
 */

/** Mirror id → URL segment `/api/asset-mirror/gm-soundfont/…`. */
export const SOUNDFONT_MIRROR_ID = "gm-soundfont";

/** The file smplr's `Soundfont` fetches for one gleitz patch slug: `<gleitz>-mp3.js` (mp3 — see `web/voices.ts`). */
export function soundfontFile<G extends string>(gleitz: G): `${G}-mp3.js` {
  return `${gleitz}-mp3.js`;
}
