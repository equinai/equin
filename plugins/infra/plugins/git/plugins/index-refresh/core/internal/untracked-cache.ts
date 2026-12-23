import { readIndexExtension } from "./racy";

const UNTR = 0x554e5452; /* "UNTR" */
/** SHA-1 object id. */
const OID_BYTES = 20;
/** Two stat records (9 words each), before the dir flags and the two ids. */
const STATS_BYTES = 2 * 36;
/** git's dir flags for `--untracked-files=normal` (`SHOW_OTHER_DIRECTORIES | HIDE_EMPTY_DIRECTORIES`). */
const NORMAL_FLAGS = 6;

/** What a git index's untracked cache (its `UNTR` extension) was made from. */
export interface UntrackedCacheHeader {
  /** Hash of the repo's `info/exclude` it was made under; null: there was none. */
  infoExclude: string | null;
  /** Hash of the global ignore file it was made under; null: there was none. */
  excludesFile: string | null;
  /** Whether it is kept for `--untracked-files=normal`, what our reads ask;
   * git answers a read in another mode without it. */
  normalMode: boolean;
  /** Whether it holds no directory at all: created, never filled. */
  empty: boolean;
}

/**
 * The header of the untracked cache a git index carries, or null when it has
 * none.
 *
 * Why it matters: git drops the WHOLE cache when either ignore file no longer
 * hashes to what the cache was made under, and bypasses it for a read in
 * another untracked mode (`validate_untracked_cache`), and
 * then every `git status` re-reads every directory (~11k here) until the index
 * is written again — which no read of ours does (`GIT_OPTIONAL_LOCKS=0`).
 */
export function readUntrackedCacheHeader(
  bytes: Uint8Array,
): UntrackedCacheHeader | null {
  const ext = readIndexExtension(bytes, UNTR);
  if (ext === null) return null;
  // The location it was made at, length-prefixed; then the fixed part.
  const ident = varint(ext, 0);
  let p = ident.end + ident.value + STATS_BYTES;
  if (p + 4 > ext.byteLength) {
    throw new Error("[index-refresh] UNTR header truncated");
  }
  const flags = new DataView(ext.buffer, ext.byteOffset + p, 4).getUint32(0);
  p += 4;
  const infoExclude = oid(ext, p);
  const excludesFile = oid(ext, p + OID_BYTES);
  p += 2 * OID_BYTES;
  // The per-directory ignore file's name (`.gitignore`), NUL-terminated.
  const nul = ext.indexOf(0, p);
  if (nul < 0) throw new Error("[index-refresh] UNTR header truncated");
  return {
    infoExclude,
    excludesFile,
    normalMode: flags === NORMAL_FLAGS,
    empty: varint(ext, nul + 1).value === 0,
  };
}

function oid(ext: Uint8Array, at: number): string | null {
  const bytes = ext.subarray(at, at + OID_BYTES);
  if (bytes.byteLength < OID_BYTES) {
    throw new Error("[index-refresh] UNTR header truncated");
  }
  if (bytes.every((b) => b === 0)) return null;
  return Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
}

/** git's offset varint (`decode_varint`). */
function varint(ext: Uint8Array, at: number): { value: number; end: number } {
  let p = at;
  let value = 0;
  for (;;) {
    const byte = ext[p++];
    if (byte === undefined) {
      throw new Error("[index-refresh] UNTR header truncated");
    }
    value = value * 128 + (byte & 0x7f);
    if ((byte & 0x80) === 0) return { value, end: p };
    value += 1;
  }
}
