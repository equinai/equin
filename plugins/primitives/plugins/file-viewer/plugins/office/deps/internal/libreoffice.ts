import { mkdir, rm } from "node:fs/promises";
import { join } from "node:path";
import { defineDep, type Ready } from "@plugins/infra/plugins/deps/deps";
import {
  download,
  downloadedFile,
  type DownloadSource,
} from "@plugins/infra/plugins/deps/plugins/download/deps";
import { libreOfficeDownloadsService } from "../../core";
import { LIBREOFFICE_DEP_ID, LIBREOFFICE_DOWNLOAD_HINT } from "../../core";

const VERSION = "26.2.7";
const DMG = `LibreOffice_${VERSION}_MacOS_aarch64.dmg`;
const APP = "LibreOffice.app";

/**
 * LibreOffice for macOS on Apple silicon: a pinned release `.dmg`
 * (297,813,809 bytes, sha256-checked), its app copied out of the mounted
 * image — 801 MB on disk. The office engine the file viewer converts decks
 * to PDF with; installed only when the user opts in from the Slides tab.
 */
export const libreoffice = defineDep({
  id: LIBREOFFICE_DEP_ID,
  owner: "primitives/file-viewer/office",
  description:
    "LibreOffice (macOS, Apple silicon): converts presentations to PDF for the file viewer's Slides preview",
  sizeHint: LIBREOFFICE_DOWNLOAD_HINT,
  source: download({
    service: libreOfficeDownloadsService,
    files: [
      {
        name: DMG,
        url: `https://download.documentfoundation.org/libreoffice/stable/${VERSION}/mac/aarch64/${DMG}`,
        sha256:
          "58601808ae2b919c82dc7c4d6a26389de0e167f344ca48e5b6c9189218eb95ae",
      },
    ],
    derive: {
      version: "1",
      outputs: [APP],
      run: async (ctx) => {
        const mnt = join(ctx.dir, "mnt");
        await mkdir(mnt, { recursive: true });
        // hdiutil prints a deprecation warning on recent macOS; it still
        // attaches, and a real failure is its non-zero exit (ctx.run throws).
        await ctx.run(
          [
            "hdiutil",
            "attach",
            "-nobrowse",
            "-readonly",
            "-noautoopen",
            "-mountpoint",
            mnt,
            join(ctx.dir, DMG),
          ],
          { cwd: ctx.dir, env: { ...process.env }, timeoutMs: 5 * 60_000 },
        );
        try {
          // ditto keeps the app's signature intact (`codesign -v` passes).
          await ctx.run(["ditto", join(mnt, APP), join(ctx.dir, APP)], {
            cwd: ctx.dir,
            env: { ...process.env },
            timeoutMs: 15 * 60_000,
          });
        } finally {
          await ctx.run(["hdiutil", "detach", mnt], {
            cwd: ctx.dir,
            env: { ...process.env },
            timeoutMs: 2 * 60_000,
          });
        }
        await rm(mnt, { recursive: true, force: true });
        await rm(join(ctx.dir, DMG));
      },
    },
  }),
  updates: {
    none: "a pinned LibreOffice release; bump VERSION and the sha256 by hand (no updater reads LibreOffice's release listing)",
  },
});

/** The `soffice` program of an installed LibreOffice, and the app it must read. */
export function libreofficePaths(ready: Ready<DownloadSource>): {
  app: string;
  soffice: string;
} {
  const app = downloadedFile(ready, APP);
  return { app, soffice: join(app, "Contents", "MacOS", "soffice") };
}
