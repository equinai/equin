import { defineDataDir } from "@plugins/infra/plugins/paths/core";

/**
 * Resized copies of host images: `<sha256(path, version, edge)>.{jpg,webp}`,
 * plus `.tmp-*` files while one is being written (renamed into place).
 *
 * `cache`, and genuinely so: a missing copy is made again on the next request.
 * Host-wide on purpose: every worktree shares one copy per image and size. The
 * shared daily cache sweep (`infra/paths/cache-sweep`) bounds it: 30 days
 * unused (a hit touches its copy at most daily), then 1 GB.
 */
export const resizedImagesDir = defineDataDir({
  kind: "cache",
  name: "host-fs-resized-images",
  owner: "infra/host-fs/image",
  description:
    "Resized copies of host images (thumbnails and screen-sized views), made again when missing",
  reclaim: { kind: "safe" },
  sweep: {
    unusedForDays: 30,
    maxBytes: 1024 ** 3,
    // A temp file this old belongs to a write that died.
    inProgress: [
      {
        match: /^\.tmp-/,
        abandonedAfterMs: 60 * 60 * 1000,
        label: "stale-tmp",
      },
    ],
  },
});

export default [resizedImagesDir];
