import { defineServerContribution } from "@plugins/framework/plugins/server-core/core";
import type { SongFileExtensions } from "../../core";

/** What a format made of one file's bytes. */
export type SongFileRead =
  /** The file is not one the format can play: its own fault, said to the user. */
  | { ok: false; reason: string }
  | {
      ok: true;
      /** The song already holding this content, or null. */
      sameContent: () => Promise<string | null>;
      /** Write the content to a song, or to a new one (`null`). Returns its id. */
      save: (songId: string | null) => Promise<string>;
    };

/** One kind of song file the watched folders import. */
export interface SongFileFormat {
  extensions: SongFileExtensions;
  /**
   * Read a file, writing nothing yet. A file it cannot read is `ok: false`; a
   * throw is a bug or a failed write, and is retried.
   */
  read: (bytes: Uint8Array, fileName: string) => Promise<SongFileRead>;
}

export const SongFiles = {
  /** Have the watched folders import a kind of file as songs. */
  Format: defineServerContribution<SongFileFormat>("sonata.song-files.format", {
    docLabel: (f) => f.extensions.extensions.join(", "),
  }),
};

/** Every format by extension. Two formats taking one extension throw. */
export function formatsByExtension(
  formats: readonly SongFileFormat[],
): Map<string, SongFileFormat> {
  const byExtension = new Map<string, SongFileFormat>();
  for (const format of formats) {
    for (const ext of format.extensions.extensions) {
      if (byExtension.has(ext))
        throw new Error(`[song-files] two formats take "${ext}" files`);
      byExtension.set(ext, format);
    }
  }
  return byExtension;
}
