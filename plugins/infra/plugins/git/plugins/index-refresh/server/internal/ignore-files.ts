import { defineHostService } from "@plugins/framework/plugins/server-core/core";
import {
  readUntrackedCacheHeader,
  type UntrackedCacheHeader,
} from "../../core";

/** The repo's ignore files, read on the computer that holds them. */
export interface IgnoreFilesReader {
  /** Whether `cache` was made under the ignore files as they are now. */
  match(
    wtPath: string,
    commonDir: string,
    cache: Pick<UntrackedCacheHeader, "infoExclude" | "excludesFile">,
  ): Promise<boolean>;
}

export const IgnoreFiles = defineHostService<IgnoreFilesReader>(
  "git.index-refresh.ignore-files",
);

/**
 * What git would make of an index's untracked cache, for a read with
 * `--untracked-files=normal`:
 * - `usable`: it was made for that mode, under today's ignore files (not
 *   checked: that the checkout has not moved since, which git also refuses);
 * - `empty`: created, never filled;
 * - `refused`: made under other ignore files, so git ignores all of it;
 * - `other-mode`: filled for another untracked mode, by the user's own git
 *   under `status.showUntrackedFiles=all`. An index holds one cache, so making
 *   it ours would slow every status they type. No reason to
 *   refresh (a refresh for racy entries still converts it: one slow status);
 * - `none`: the index has none — nobody asked for one, or a command that
 *   rebuilds the index (`git read-tree`) dropped it. Left alone.
 */
export type UntrackedCacheState =
  "usable" | "empty" | "refused" | "other-mode" | "none";

export async function untrackedCacheState(
  wtPath: string,
  commonDir: string,
  index: Uint8Array,
): Promise<UntrackedCacheState> {
  const cache = readUntrackedCacheHeader(index);
  if (cache === null) return "none";
  if (cache.empty) return "empty";
  if (!cache.normalMode) return "other-mode";
  return (await IgnoreFiles.get().match(wtPath, commonDir, cache))
    ? "usable"
    : "refused";
}
