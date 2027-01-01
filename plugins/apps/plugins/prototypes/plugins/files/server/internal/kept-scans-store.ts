import { defineHostService } from "@plugins/framework/plugins/server-core/core";

/**
 * Where the records are kept across restarts, in two halves that go stale for
 * different reasons:
 *
 * - the listings and the journal mark they hold as of
 *   (`shared/kept-listings.ts`): facts about the tree, one slot whatever the
 *   scanning code, its mark moved by the one process that keeps it fresh;
 * - the scans (`shared/kept-scans.ts`): one slot per scanning code, so a scan
 *   read by other code is never handed back;
 *
 * and the tree's change journal, which says which folders moved since the
 * mark, so a restart re-lists those and nothing else.
 *
 * Two providers: the desktop's is files in a cache dir, its journal FSEvents'
 * history (`machine/internal/kept-scans.ts`); a browser host keeps nothing and
 * has no journal (`plugins/no-kept-scans`) — nothing of it outlives the page.
 */
export interface KeptScansStore {
  /** The listings and mark kept last, `null` when none were. */
  readListings(): Promise<string | null>;
  /**
   * Keep `encoded` as the listings. A host may decline (a desktop backend
   * other than main): a mark nobody will move must never be what the next
   * restart replays from.
   */
  writeListings(encoded: string): Promise<void>;
  /**
   * The scans kept last under this process's scanning code, `null` when none
   * were (none yet, or only by other code).
   */
  readScans(): Promise<string | null>;
  /** Keep `encoded` as the scans of this process's scanning code. */
  writeScans(encoded: string): Promise<void>;
  /**
   * The tree's change journal now, as an opaque mark — taken BEFORE the
   * listings it vouches for. `null` when this host has no journal for the
   * tree (a browser host; the tree off the user's volume): every load then
   * lists the whole tree.
   */
  mark(): Promise<string | null>;
  /**
   * The top-level entries of the tree (by name, `_`-dirs included) the journal
   * names since `mark` — or `unknown` whenever it cannot vouch for that (too
   * old, reset, dropped events, the root itself replaced or named), or when
   * the mark is too many events behind to be worth asking: the caller then
   * lists the whole tree. A name may be named although nothing in it changed.
   */
  changedSince(mark: string): Promise<TreeChanges>;
}

export type TreeChanges =
  | { kind: "changed"; names: ReadonlySet<string> }
  | { kind: "unknown"; reason: string };

export const PrototypeKeptScans = defineHostService<KeptScansStore>(
  "prototypes.kept-scans",
);
