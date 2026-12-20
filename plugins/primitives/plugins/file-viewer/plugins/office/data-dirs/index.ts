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
 * deck. The daily `file-viewer-office.sweep` bounds it (30 days unused, then
 * 1 GB).
 */
export const officePdfCacheDir = defineDataDir({
  kind: "cache",
  name: "file-viewer-office-pdfs",
  owner: "primitives/file-viewer/office",
  description:
    "Presentations converted to PDF for the file viewer's Slides preview, keyed by content hash",
  reclaim: { kind: "safe" },
});

export default [officePdfCacheDir];
