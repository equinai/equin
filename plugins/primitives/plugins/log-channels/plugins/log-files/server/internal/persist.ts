import {
  joinAppPath,
  type AppPath,
} from "@plugins/infra/plugins/host-fs/plugins/user-path/core";
import type { z } from "zod";
import { readdir } from "@plugins/packages/plugins/timed-fs/core";
import { open } from "node:fs/promises";
import { sanitizeChannel } from "@plugins/infra/plugins/file-sink/core";
import { worktreeDataDir } from "@plugins/infra/plugins/paths/server";
import { asNamespace } from "@plugins/infra/plugins/namespace/core";
import { runtimeNamespace } from "@plugins/infra/plugins/runtime-identity/core";

/** Which stream a stored line was published on. */
export type LogStream = "stdout" | "stderr";

// The READ half of the persistent log-channel substrate. The WRITE/rotation half
// now lives in `@plugins/infra/plugins/file-sink` — durable channels back
// themselves with a `defineFileSink` (see `log.ts` / `client-ingress.ts`), which
// owns the bounded-append + rotation the agent reads back here with `tail`/`cat`.

// The read path takes an ARBITRARY caller-supplied name (an MCP argument, a
// report row), so this — the one place a name becomes a path — is its boundary.
export function logsDirFor(worktree: string): AppPath {
  return joinAppPath(worktreeDataDir(asNamespace(worktree)), "logs");
}

// Resolve THIS process's logs dir, from the runtime namespace it declared at its
// entry point. Throws loudly when nothing declared one — a durable sink with no
// worktree to write into is a bug, not a fallback. Shared by the write path
// (defineLogSink / the client ingress family) and unused by the read path (which
// takes an explicit worktree).
export function logsDir(): AppPath {
  return joinAppPath(worktreeDataDir(runtimeNamespace()), "logs");
}

// Byte ceiling of one tail read, so even a full (≤128 MB) live file is never
// materialized whole into memory. A memory bound, not the read size: a read
// stops as soon as it holds what was asked for (see `readTail`).
const READ_TAIL_BYTES = 8 * 1024 * 1024;

// First backward chunk of a tail read; each further chunk doubles, so a read
// costs about the bytes of the entries it returns, in O(log) reads.
const FIRST_CHUNK_BYTES = 64 * 1024;

const NEWLINE = 0x0a;

// Read path: resolves an ARBITRARY worktree's logs (the MCP handler runs in the
// launching backend, not the target worktree). The filesystem is shared, so
// reading another worktree's files just works — like query_db reaching any
// worktree DB.

export async function listChannelsInDir(dir: AppPath): Promise<string[]> {
  let names: string[];
  try {
    names = await readdir(dir);
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === "ENOENT") return [];
    throw err;
  }
  // Rotated files (`channel.jsonl.N`) don't end in `.jsonl`, so they're excluded.
  return names
    .filter((n) => n.endsWith(".jsonl"))
    .map((n) => n.slice(0, -".jsonl".length));
}

export function listChannels(worktree: string): Promise<string[]> {
  return listChannelsInDir(logsDirFor(worktree));
}

type Entry = { t: number; stream?: LogStream; line: string };

/** How far back a tail read goes: the newest `last` entries, and none older than `since`. */
export interface TailBound {
  /** Most entries returned (the newest kept). */
  last: number;
  /**
   * Epoch ms: stop at the first entry (walking back from the end) written
   * before it. The entry's envelope `t` is this host's clock when the line was
   * appended, so a caller keeping payloads stamped at/after a cutoff loses
   * nothing by passing that cutoff here — for a payload stamped on this host
   * before it was logged. One stamped on another clock (a browser's sample)
   * can lose the entries at the window's edge by that clock's skew.
   */
  since?: number;
}

function tryParseEntry(line: string): Entry | null {
  try {
    return JSON.parse(line);
  } catch (err) {
    if (err instanceof SyntaxError) return null;
    throw err;
  }
}

// Bounded tail read, newest first: positioned reads walk back from the end of
// the file in doubling chunks, and each complete line is parsed as it is
// reached, until `bound.last` entries are held, one is older than
// `bound.since`, the file's start is reached or READ_TAIL_BYTES are read. So a
// read parses only the entries it returns (plus at most one) — never the whole
// byte window: before, every read parsed the last 8 MB (20k+ lines of
// health-host) on the serving thread to keep the last few (a 6.8 s stall on
// main, report-1797078464-u1losx). A line the ceiling cuts is dropped, a
// corrupt or torn one skipped (a half-flushed append). Rotated history
// (`channel.jsonl.N`) is intentionally NOT stitched in: rotated files are cold;
// the live file's tail is the contract. Async, so a slow disk never freezes the
// backend's thread (4–7 s `openSync` / `readSync` stalls on main when it was
// sync).
export async function readTail(
  file: AppPath,
  bound: TailBound,
): Promise<Entry[] | null> {
  if (!Number.isInteger(bound.last) || bound.last < 1)
    throw new RangeError(
      `readTail: last must be a positive integer, got ${bound.last}`,
    );
  let handle: Awaited<ReturnType<typeof open>>;
  try {
    handle = await open(file, "r");
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === "ENOENT") return null;
    throw err;
  }
  try {
    const size = (await handle.stat()).size;
    const floor = Math.max(0, size - READ_TAIL_BYTES);
    const newestFirst: Entry[] = [];
    // Bytes after the last newline seen so far, read but not yet a whole line.
    let carry = Buffer.alloc(0);
    let pos = size;
    let chunkBytes = FIRST_CHUNK_BYTES;
    // Parse one complete line; false once the bound is met.
    const take = (buf: Buffer, from: number, to: number): boolean => {
      if (to <= from) return true;
      const entry = tryParseEntry(buf.toString("utf8", from, to));
      if (!entry) return true;
      if (bound.since !== undefined && entry.t < bound.since) return false;
      newestFirst.push(entry);
      return newestFirst.length < bound.last;
    };
    walk: while (pos > floor) {
      const start = Math.max(floor, pos - chunkBytes);
      chunkBytes *= 2;
      const length = pos - start;
      const chunk = Buffer.allocUnsafe(length + carry.length);
      let offset = 0;
      while (offset < length) {
        const { bytesRead } = await handle.read(
          chunk,
          offset,
          length - offset,
          start + offset,
        );
        // Truncated in place under us (rotation renames, so the open handle
        // keeps its whole file): joining what was read to the carry would
        // splice two unrelated lines, so the read ends here.
        if (bytesRead === 0) break walk;
        offset += bytesRead;
      }
      carry.copy(chunk, offset);
      const buf = chunk.subarray(0, offset + carry.length);
      pos = start;
      // Lines end at each newline; the bytes before the first one are the tail
      // of a line that starts in an earlier chunk.
      let end = buf.length;
      for (
        let i = buf.lastIndexOf(NEWLINE, end - 1);
        i !== -1;
        i = i === 0 ? -1 : buf.lastIndexOf(NEWLINE, i - 1)
      ) {
        if (!take(buf, i + 1, end)) break walk;
        end = i;
      }
      carry = Buffer.from(buf.subarray(0, end));
      // At the file's start the carry is a whole line; at the ceiling it is
      // (probably) cut, and dropped.
      if (pos === 0 && !take(carry, 0, carry.length)) break;
    }
    return newestFirst.reverse();
  } finally {
    await handle.close();
  }
}

export function readChannelEntries(
  worktree: string,
  channel: string,
  bound: TailBound,
): Promise<Entry[] | null> {
  return readTail(channelFile(worktree, channel), bound);
}

function channelFile(worktree: string, channel: string): AppPath {
  return joinAppPath(logsDirFor(worktree), sanitizeChannel(channel) + ".jsonl");
}

// Read a channel whose payload lines are each a JSON object of type `T`: unwrap
// the log-channel envelope, tolerantly parse the inner JSON, and schema-drop the
// rest. The tolerant parse mirrors `readTail`'s envelope handling one level in — a
// torn tail line (a half-flushed append) is skipped; any other parse error is a
// real bug and rethrown. Invalid-shape lines (old schema, corrupt payload) are
// dropped via `safeParse`.
//
// A missing/empty channel collapses to `[]` — indistinguishable from a channel
// that exists but holds no valid lines. Callers that must tell "no channel yet"
// apart from "channel present but empty" should use `readChannelEntries` directly
// (it returns `null` for a missing file).
export async function readChannelJson<T>(
  worktree: string,
  channel: string,
  bound: TailBound,
  schema: z.ZodType<T>,
): Promise<T[]> {
  return parseJsonEntries(
    await readChannelEntries(worktree, channel, bound),
    schema,
  );
}

function parseJsonEntries<T>(
  entries: { line: string }[] | null,
  schema: z.ZodType<T>,
): T[] {
  if (!entries) return [];
  const out: T[] = [];
  for (const entry of entries) {
    let obj: unknown;
    try {
      obj = JSON.parse(entry.line);
    } catch (err) {
      // Tolerate a torn tail line; surface anything else.
      if (err instanceof SyntaxError) continue;
      throw err;
    }
    const parsed = schema.safeParse(obj);
    if (parsed.success) out.push(parsed.data);
  }
  return out;
}
