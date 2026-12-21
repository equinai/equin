/**
 * Identity of the piano's sample mirror, shared by this plugin's web voices
 * (which build smplr's `baseUrl` from it) and its server barrel (which registers
 * the mirror). Plugin-private DRY — lives in `shared/`, never imported
 * cross-plugin. A plugin naming its own mirror is fine; the asset-mirror
 * primitive stays generic and never names the piano.
 */

/** Mirror id → URL segment `/api/asset-mirror/splendid-grand-piano/…`. */
export const PIANO_MIRROR_ID = "splendid-grand-piano";
