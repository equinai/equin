import {
  readText,
  relPath,
  type Mount,
} from "@plugins/infra/plugins/paths/plugins/data-files/core";
import { isScannableFile, type PrototypeFolder } from "../core";

// Reading one prototype folder, for the two callers that validate it: the
// lister (over the `prototypesFiles` root, or the CLI's disk mount of the same
// data dir) and the check (over the repo's `prototypes/`, holding the
// `_template/` seed). Over a `Mount`, so it runs on every host.

/**
 * Read `<dirName>/` into the shape {@link validatePrototypeFolder} takes: its
 * immediate subdirs and files (dot-entries dropped), plus the text of every
 * scannable file. `siblings` is the set of other prototype names this folder
 * must not reach into. A folder that is not there (removed mid-read) throws.
 */
export async function readPrototypeFolder(
  mount: Mount,
  dirName: string,
  siblings: string[],
): Promise<PrototypeFolder> {
  const dir = relPath(dirName);
  const listed = await mount.list(dir);
  if (listed.kind === "missing") {
    throw new Error(`prototype folder "${dirName}" is not there`);
  }

  const subdirs: string[] = [];
  const files: string[] = [];
  for (const entry of listed.entries) {
    if (entry.name.startsWith(".")) continue;
    if (entry.kind === "dir") subdirs.push(entry.name);
    else files.push(entry.name);
  }

  const texts = await readFolderTexts(mount, dirName, files);
  return { dirName, subdirs, files, texts, siblings };
}

/**
 * The text of every scannable file of `files` (names in `<dirName>/`), read
 * at once rather than one after another — for a caller that already holds the
 * folder's listing (the server's records), so the folder is not listed again.
 * A file named that is no longer there throws: the listing moved under the
 * read, and a scan of it would describe no folder that existed.
 */
export async function readFolderTexts(
  mount: Mount,
  dirName: string,
  files: readonly string[],
): Promise<Map<string, string>> {
  const scannable = files.filter(isScannableFile);
  const reads = await Promise.all(
    scannable.map((fileName) => readText(mount, relPath(dirName, fileName))),
  );
  const texts = new Map<string, string>();
  scannable.forEach((fileName, i) => {
    const read = reads[i];
    if (read === undefined || read.kind === "missing") {
      throw new Error(
        `prototype file "${dirName}/${fileName}" vanished while it was read`,
      );
    }
    texts.set(fileName, read.text);
  });
  return texts;
}
