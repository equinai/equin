import { z } from "zod";
import {
  wholeList,
  wholeRecord,
} from "@plugins/packages/plugins/list-bound/core";
import { defineSourceSet } from "@plugins/packages/plugins/source-digest/core";
import { signatureOfFiles } from "./folder-signature";
import type { FolderListing } from "./folder-listing";

// The server's per-folder listings (`server/internal/records.ts`), kept across
// restarts with the journal mark they hold as of: a listing holds while the
// tree's journal names nothing in its folder since the mark, so a restart
// lists the folders the journal names and no other.
//
// Apart from the scans (`kept-scans.ts`), because the two go stale for
// different reasons. A scan is a function of the scanning code, whose closure
// is wide (any edit to the live API's core is in it), so its store has a slot
// per code. The mark is a fact about the tree: it must be the one main moved
// minutes ago, whatever code main runs next. When both were one file, main's
// first boot on new scanning code found only what the worktree that wrote that
// code had kept, with the mark of that worktree's first boot — 1.5 days old,
// ~77M volume events to replay: 9 s of an 11.9 s first list (2027-01-01,
// report-1798806770-gjjcq8).

/**
 * The code a kept listing is a function of: the listing's read
 * (`folder-listing.ts`) and this shape. Small on purpose, so it almost never
 * changes; when it does, the next load lists the whole tree once.
 */
export const keptListingCode = defineSourceSet(
  "a prototype folder's listing and the shape it is kept in across restarts",
);
keptListingCode.include(import.meta);

/** Every folder's listing, and the journal mark they hold as of. */
export interface KeptListings {
  mark: string;
  folders: ReadonlyMap<string, FolderListing>;
}

const LISTING_REASON = "one prototype folder's own files — a handful";

const KeptListingsSchema = z.object({
  mark: z.string(),
  folders: wholeRecord(
    z.object({
      createdAt: z.number(),
      files: wholeList(
        z.object({ name: z.string(), size: z.number(), mtimeMs: z.number() }),
        { reason: LISTING_REASON },
      ),
      subdirs: wholeList(z.string(), { reason: LISTING_REASON }),
    }),
    {
      reason:
        "one listing per prototype folder on disk — the records hold them all, and keep them all",
    },
  ),
});

/** The listings, as a store keeps them. */
export function encodeKeptListings(kept: KeptListings): string {
  const out: z.input<typeof KeptListingsSchema> = {
    mark: kept.mark,
    folders: {},
  };
  for (const [name, { createdAt, files, subdirs }] of kept.folders)
    out.folders[name] = { createdAt, files, subdirs };
  return JSON.stringify(out);
}

/**
 * What {@link encodeKeptListings} wrote. Throws on anything else: the store
 * hands back only what this code wrote (its stamp is this code's digest), so a
 * malformed one is a broken store, not a stale one.
 */
export function decodeKeptListings(encoded: string): KeptListings {
  const parsed = KeptListingsSchema.parse(JSON.parse(encoded));
  const folders = new Map<string, FolderListing>();
  for (const [name, listing] of Object.entries(parsed.folders))
    folders.set(name, {
      ...listing,
      signature: signatureOfFiles(listing.files),
    });
  return { mark: parsed.mark, folders };
}
