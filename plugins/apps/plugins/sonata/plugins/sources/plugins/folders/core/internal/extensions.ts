/** The file extensions of one song format, and the module that states them. */
export interface SongFileExtensions {
  readonly extensions: readonly string[];
  /** The stating module: its code stamps the watched folders' index. */
  readonly declaredIn: ImportMeta;
}

/**
 * State which files a song format takes (`[".mid", ".midi"]`), in a module that
 * holds nothing else: the index of the watched folders is stamped with that
 * module's code, so a format added or changed re-lists the folders (files
 * already there are found) and nothing else does.
 */
export function songFileExtensions(
  declaredIn: ImportMeta,
  extensions: readonly string[],
): SongFileExtensions {
  for (const ext of extensions) {
    if (!/^\.[a-z0-9]+$/.test(ext))
      throw new Error(
        `[song-files] "${ext}" is not an extension: a dot, then lowercase letters or digits`,
      );
  }
  return { extensions, declaredIn };
}
