import { z } from "zod";
import {
  OFFICE_EXTENSIONS,
  OfficePdfFailureKindSchema,
  type OfficeExtension,
  type OfficePdfState,
} from "../../core";

/**
 * A source waiting this long is no longer anyone's: past the `minutes` job
 * hold deadline (60 min) no run can still be converting it, so its job row was
 * lost — the backend that queued it is gone with its database (the cache is
 * host-wide, the queue per worktree). It reads `missing`, and the next page
 * that opens the file sends it again.
 */
export const SOURCE_ORPHAN_MS = 2 * 60 * 60 * 1000;

/** What `<key>.failed.json` records. */
export const FailureRecordSchema = z.object({
  kind: OfficePdfFailureKindSchema,
  message: z.string(),
  /**
   * The LibreOffice install (its deps identity) the conversion failed under:
   * a failure recorded under another one reads `missing`, so a new
   * LibreOffice gets its own try at the file.
   */
  identity: z.string(),
});
export type FailureRecord = z.infer<typeof FailureRecordSchema>;

/** The cache's names for one key. */
export function pdfName(key: string): string {
  return `${key}.pdf`;
}
export function failureName(key: string): string {
  return `${key}.failed.json`;
}
export function sourceName(key: string, ext: OfficeExtension): string {
  return `${key}.src.${ext}`;
}
/** Every name a waiting source of `key` could have. */
export function sourceNames(key: string): string[] {
  return OFFICE_EXTENSIONS.map((ext) => sourceName(key, ext));
}

/** What the cache folder holds for one key, as `deriveCacheState` reads it. */
export interface CacheListing {
  /** Each of the key's names present, with its mtime. */
  files: ReadonlyMap<string, { mtimeMs: number }>;
  /** `<key>.failed.json`'s record, when present. */
  failure: FailureRecord | null;
}

/**
 * The state of `key`'s PDF from what the cache holds, LibreOffice being
 * installed at `identity`: the PDF → `ready`; a failure recorded under this
 * install → `failed`; a source not orphaned (`SOURCE_ORPHAN_MS`) →
 * `converting`; else `missing`. Pure, so the whole derivation is tested over
 * names.
 */
export function deriveCacheState(
  key: string,
  listing: CacheListing,
  { identity, nowMs }: { identity: string; nowMs: number },
): OfficePdfState {
  if (listing.files.has(pdfName(key))) return { kind: "ready" };
  if (
    listing.files.has(failureName(key)) &&
    listing.failure !== null &&
    listing.failure.identity === identity
  )
    return {
      kind: "failed",
      failure: listing.failure.kind,
      message: listing.failure.message,
    };
  for (const name of sourceNames(key)) {
    const source = listing.files.get(name);
    if (source && nowMs - source.mtimeMs < SOURCE_ORPHAN_MS)
      return { kind: "converting" };
  }
  return { kind: "missing" };
}
