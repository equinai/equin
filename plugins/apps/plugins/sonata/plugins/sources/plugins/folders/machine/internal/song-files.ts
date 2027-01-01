import { extname } from "node:path";
import {
  corpusFormat,
  type CorpusFormat,
} from "@plugins/infra/plugins/corpus-index/core";
import {
  formatsByExtension,
  SongFiles,
  type SongFileFormat,
} from "../../server/internal/formats";

// Asked once the contributions are collected (a watch opening, a file matched),
// never at module evaluation. Kept: the set is fixed for the process's life,
// and a folder's walk asks for every file.
let collected: Map<string, SongFileFormat> | null = null;
const formats = (): Map<string, SongFileFormat> =>
  (collected ??= formatsByExtension(SongFiles.Format.getContributions()));

/** The format that reads a file, by its extension in any case; null for none. */
export function formatOf(path: string): SongFileFormat | null {
  return formats().get(extname(path).toLowerCase()) ?? null;
}

/** Every extension some format takes. */
export function songFileExtensionList(): string[] {
  return [...formats().keys()];
}

const listed = corpusFormat(import.meta, {
  match: (path) => formatOf(path) !== null,
});

/**
 * Which files the watched-folder index holds: every file some format takes, no
 * per-file payload (enumerate-only). Stamped with this module's code and with
 * each format's extension module, so an index written before a format existed
 * is rebuilt, and the files it had passed over are found.
 */
export const songFileFormat: CorpusFormat<null> = {
  ...listed,
  code: {
    ...listed.code,
    urls: () =>
      [
        ...listed.code.urls(),
        ...new Set(
          [...formats().values()].map((f) => f.extensions.declaredIn.url),
        ),
      ].sort(),
  },
};
