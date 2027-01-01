import { defineDataDir } from "@plugins/infra/plugins/paths/core";

/**
 * Google place thumbnails: the places panel's gallery covers and list
 * tiles (each place's first photo, `<id>.jpg`) and the search cards' strips (its next photos,
 * `<id>.<n>.jpg`), all at thumbnail width, plus an empty `<id>.none` /
 * `<id>.<n>.none` for a photo Google does not have.
 *
 * `cache`: anything deleted here is fetched again on the next view.
 * Host-global, so main and every worktree share one fetch per place.
 */
export const placeThumbnailDir = defineDataDir({
  kind: "cache",
  name: "places-thumbnails",
  owner: "apps/places/place-details",
  description:
    "Google place thumbnails (gallery covers, list tiles, search card strips) — each place's first photos, keyed by Google place id and photo index",
  reclaim: { kind: "safe" },
});

export default [placeThumbnailDir];
