import { defineDataDir } from "@plugins/infra/plugins/paths/core";

/**
 * Office files converted to PDF, flat, named by the source's sha256:
 * `<key>.pdf` (a conversion), `<key>.failed.json` (one that produced
 * nothing), `<key>.src.<ext>` (a source waiting for or under conversion), and
 * `.tmp-*` files and work folders while one is written. The folder IS the
 * conversion state (machine/'s `officePdf` reads it), so it survives a
 * restart with no table.
 *
 * `cache`, and genuinely so: a removed PDF is converted again the next time
 * the file is opened. Host-wide on purpose: every worktree shares one PDF per
 * deck. The shared daily cache sweep (`infra/paths/cache-sweep`) bounds it:
 * 30 days unused (a read touches its PDF at most daily), then 1 GB, plus temp
 * files and work folders of dead writes and orphaned sources.
 */

const HOUR_MS = 60 * 60 * 1000;

/**
 * A source waiting this long is no longer anyone's: past the `minutes` job
 * hold deadline (60 min) no run can still be converting it, so its job row was
 * lost — the backend that queued it is gone with its database (the cache is
 * host-wide, the queue per worktree). It reads `missing`, the next page that
 * opens the file sends it again, and the sweep removes it.
 */
export const SOURCE_ORPHAN_MS = 2 * HOUR_MS;

export const officePdfCacheDir = defineDataDir({
  kind: "cache",
  name: "file-viewer-office-pdfs",
  owner: "primitives/file-viewer/office",
  description:
    "Presentations converted to PDF for the file viewer's Slides preview, keyed by content hash",
  reclaim: { kind: "safe" },
  sweep: {
    unusedForDays: 30,
    maxBytes: 1024 ** 3,
    inProgress: [
      // A conversion is bounded at 5 minutes and a `minutes` job's hold at an
      // hour, so a temp file or work folder this old belongs to one that died.
      {
        match: /^\.tmp-/,
        abandonedAfterMs: 2 * HOUR_MS,
        folders: true,
        label: "stale-tmp",
      },
      {
        match: /\.src\.[a-z]+$/,
        abandonedAfterMs: SOURCE_ORPHAN_MS,
        label: "orphan-source",
      },
    ],
  },
});

export default [officePdfCacheDir];
