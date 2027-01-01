// One prototype folder as its listing shows it: the files' sizes and mtimes,
// its birth time and its subdirs, never its bytes — and which folders of the
// tree are prototypes (the kept listings are also that set of names). Apart from the scan
// (`list-metas.ts`) because it is kept apart across restarts
// (`kept-listings.ts`): its own small closure, so a change to the scanning code
// does not throw away what is known about which folders moved.

import {
  relPath,
  type Mount,
} from "@plugins/infra/plugins/paths/plugins/data-files/core";
import {
  folderFilesOf,
  signatureOfFiles,
  type FolderFile,
} from "./folder-signature";
import { keptListingCode } from "./kept-listings";

// What this module reads is kept across restarts: its code is part of the
// digest a kept listing is stamped with.
keptListingCode.include(import.meta);

/**
 * The prototype folders directly under the mount's root, sorted.
 *
 * `_`-prefixed and dot-dirs are excluded: `_template` is a seed, not a
 * prototype. A missing root is a legitimate state (nothing authored yet), not
 * an error.
 */
export async function listPrototypeDirNames(mount: Mount): Promise<string[]> {
  const listed = await mount.list(relPath());
  if (listed.kind === "missing") return [];
  return listed.entries
    .filter((e) => e.kind === "dir" && isPrototypeDirName(e.name))
    .map((e) => e.name)
    .sort();
}

/**
 * Whether a directory of this name directly under the root is a prototype —
 * the name half of {@link listPrototypeDirNames}, for a caller handed one name
 * (a watch event's first segment) rather than the listing.
 */
export function isPrototypeDirName(name: string): boolean {
  return !name.startsWith("_") && !name.startsWith(".");
}

/**
 * One prototype folder as its listing shows it — a stat and a listing, no
 * file read. Everything its meta derives from but the bytes: the files' sizes
 * and mtimes (the signature its `rev` is), its birth time and its subdirs.
 */
export interface FolderListing {
  createdAt: number;
  files: FolderFile[];
  /** Subdirs too: the signature skips them, but validation flags each one. */
  subdirs: string[];
  signature: string;
}

/** `null` when there is no such folder (removed, or a file at that name). */
export async function readFolderListing(
  mount: Mount,
  dirName: string,
): Promise<FolderListing | null> {
  const dir = relPath(dirName);
  const dirStat = await mount.stat(dir);
  if (dirStat.kind === "missing" || dirStat.entry.kind !== "dir") return null;
  const listed = await mount.list(dir);
  if (listed.kind === "missing") return null;
  const files = folderFilesOf(listed.entries);
  return {
    createdAt: dirStat.entry.birthtimeMs,
    files,
    subdirs: listed.entries
      .filter((e) => e.kind === "dir" && !e.name.startsWith("."))
      .map((e) => e.name)
      .sort(),
    signature: signatureOfFiles(files),
  };
}

/** Two listings with one key read the same folder — its scan still holds. */
export function listingKey(listing: FolderListing): string {
  return [listing.createdAt, listing.subdirs.join("/"), listing.signature].join(
    "\n",
  );
}
