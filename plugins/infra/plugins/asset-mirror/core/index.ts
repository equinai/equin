/**
 * `@plugins/infra/plugins/asset-mirror/core` — public, browser-safe surface.
 *
 * The asset-mirror primitive lazily mirrors a remote asset source into a local
 * cache and serves it same-origin (offline-capable after one warm-up on the
 * desktop), every file pinned by sha256 (`defineAssetMirrorSource`). Its
 * remote is not here: it is the server mirror's (`defineAssetMirror`), a base
 * URL under a declared external service. This barrel exposes the mirror's route declarations and the base
 * web code points a consumer at (`assetMirrorBase`, resolved with
 * `assetFetchOver` or `useAssetUrl`; `assetMirrorFile`, one file an element
 * loads, resolved with `useAssetSrc`); the server barrel owns
 * `defineAssetMirror` (the mirror: its source, service and remote — a
 * registration token), `defineAssetMirrorPrewarm` and the route.
 */

export {
  assetMirrorBase,
  assetMirrorFile,
  getMirroredFile,
  getMirroredNestedFile,
} from "./endpoints";
export { assetMirrorPrewarmCollectedDir } from "./collected-dir";
export {
  AssetPinMismatchError,
  cachedFileSegments,
  cdnCacheControlFor,
  defineAssetMirrorSource,
  downloadPinnedFile,
  mirroredFileUrl,
  pinOf,
  verifyPinnedBytes,
} from "./source";
export type { AssetMirrorSource, MirrorRemote, VideoAtCdn } from "./source";
export type { CollectedEntry } from "./prewarm.generated";
