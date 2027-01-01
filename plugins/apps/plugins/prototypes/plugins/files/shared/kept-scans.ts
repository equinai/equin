import { z } from "zod";
import {
  wholeList,
  wholeRecord,
} from "@plugins/packages/plugins/list-bound/core";
import { defineSourceSet } from "@plugins/packages/plugins/source-digest/core";
import { PrototypeMetaSchema, PrototypeProblemSchema } from "../core";
import type { ReadableScan } from "./list-metas";

// The server's per-folder scans (`server/internal/records.ts`), kept across
// restarts. A scan is a pure function of its folder's bytes and of the code
// that read them, so it is kept under both: its listing key, and the digest of
// the scanning code (`keptScanCode`) for the whole set, which the host's store
// stamps it with. A restart reads the bytes of the folders that moved, and
// nothing else. Which folders moved is the listings' to say
// (`kept-listings.ts`).
//
// Why: every restart used to read and validate every prototype's text whole
// (~620 files, 22 MB on main, 2026-12-18) in the first list read — 2–8 s of
// I/O queued behind the restart's own, with a tab waiting on the gallery.

/**
 * The code a kept scan is a function of: the scan and the meta it composes
 * (`list-metas.ts`) and this shape. A store stamps what it keeps with this
 * set's digest, so a scan read by other code is never served.
 */
export const keptScanCode = defineSourceSet(
  "the prototypes list's per-folder scan and the shape it is kept in across restarts",
);
keptScanCode.include(import.meta);

/** One folder's scan, and the listing key its bytes were read under. */
export interface KeptScan {
  key: string;
  scanned: ReadableScan;
}

/** Every scan the records held, by folder name. */
export type KeptScans = ReadonlyMap<string, KeptScan>;

const SCAN_REASON =
  "one prototype folder's own files and the names they reference — a handful each";

const KeptFileSchema = z.object({
  name: z.string(),
  problems: wholeList(PrototypeProblemSchema, { reason: SCAN_REASON }),
  tokens: wholeList(z.string(), { reason: SCAN_REASON }),
  nonTokenRefs: wholeList(z.string(), { reason: SCAN_REASON }),
});

const KeptScansSchema = wholeRecord(
  z.object({
    key: z.string(),
    base: PrototypeMetaSchema.omit({ problems: true }),
    folderProblems: wholeList(PrototypeProblemSchema, { reason: SCAN_REASON }),
    files: wholeList(KeptFileSchema, { reason: SCAN_REASON }),
    nonTokenNames: wholeList(z.string(), { reason: SCAN_REASON }),
  }),
  {
    reason:
      "one scan per prototype folder on disk — the records hold them all, and keep them all",
  },
);

/** The scans, as a store keeps them. */
export function encodeKeptScans(kept: KeptScans): string {
  const out: z.input<typeof KeptScansSchema> = {};
  for (const [name, { key, scanned }] of kept) {
    out[name] = {
      key,
      base: scanned.base,
      folderProblems: scanned.scan.folderProblems,
      files: scanned.scan.files.map((f) => ({
        name: f.name,
        problems: f.problems,
        tokens: [...f.tokens],
        nonTokenRefs: [...f.nonTokenRefs],
      })),
      nonTokenNames: [...scanned.scan.nonTokenNames],
    };
  }
  return JSON.stringify(out);
}

/**
 * What {@link encodeKeptScans} wrote. Throws on anything else: the store
 * hands back only what this code wrote (its stamp is this code's digest), so a
 * malformed one is a broken store, not a stale one.
 */
export function decodeKeptScans(encoded: string): KeptScans {
  const parsed = KeptScansSchema.parse(JSON.parse(encoded));
  const scans = new Map<string, KeptScan>();
  for (const [name, kept] of Object.entries(parsed)) {
    scans.set(name, {
      key: kept.key,
      scanned: {
        readable: true,
        base: kept.base,
        scan: {
          dirName: name,
          folderProblems: kept.folderProblems,
          files: kept.files.map((f) => ({
            name: f.name,
            problems: f.problems,
            tokens: new Set(f.tokens),
            nonTokenRefs: new Set(f.nonTokenRefs),
          })),
          nonTokenNames: kept.nonTokenNames,
        },
      },
    });
  }
  return scans;
}
