/**
 * An on-read store loaded from a snapshot: its large bytes are refs until a
 * reader asks (`HostStore.resolveBlob`) — fetched once per hash however many
 * ask, checked against the ref, and a failure is loud and not kept.
 */

import { describe, expect, test } from "bun:test";
import { openHostStorage } from "./open";
import { SnapshotBlobUnavailableError } from "./errors";
import {
  encodeHostSnapshot,
  isSnapshotBlobRef,
  SNAPSHOT_BLOB_MIN_BYTES,
  type SnapshotBlobRef,
} from "./snapshot";
import { memoryHostStorage } from "./host-storage";

const TAKEN_AT = 1_790_000_000_000;
const BYTES = new Uint8Array(SNAPSHOT_BLOB_MIN_BYTES).map((_, i) => i % 251);

/**
 * A storage opened from a snapshot whose `files` store is on-read, its blobs
 * served by `serve` (every call counted). Bun has no Web Locks, so it opens
 * in memory (`open-no-locks.test.ts`) — the same resolver a persistent one has.
 */
async function openWith(
  serve: (hash: string, blobs: Map<string, Uint8Array>) => Promise<Uint8Array>,
) {
  const { file, blobs } = await encodeHostSnapshot({
    takenAt: TAKEN_AT,
    migrations: ["m1"],
    database: new Blob([new Uint8Array([1])]),
    bytesOnRead: ["files"],
    stores: {
      files: [
        ["a", BYTES],
        ["b", new Uint8Array(BYTES)],
      ],
    },
  });
  const fetched: string[] = [];
  const storage = await openHostStorage({
    kind: "persistent",
    name: "blob-test",
    migrations: ["m1"],
    start: {
      snapshot: {
        version: "v1",
        takenAt: TAKEN_AT,
        load: () => Promise.resolve(file),
        loadBlob: (hash) => {
          fetched.push(hash);
          return serve(hash, blobs);
        },
      },
      whenOutdated: "reset",
    },
    identity: { build: "b1", worker: "blob-test@1" },
    onSuperseded: () => Promise.resolve(),
  });
  const store = storage.store<Uint8Array, "on-read">("files", {
    bytes: "on-read",
    shiftTime: (v) => v,
  });
  return { store, fetched };
}

const refOf = (
  v: Uint8Array | SnapshotBlobRef | undefined,
): SnapshotBlobRef => {
  if (!isSnapshotBlobRef(v)) throw new Error("expected a ref");
  return v;
};

describe("resolveBlob", () => {
  test("fetches a hash once, however many entries and readers ask", async () => {
    const { store, fetched } = await openWith(async (hash, blobs) =>
      blobs.get(hash)!,
    );
    const a = refOf(store.loaded.get("a"));
    const b = refOf(store.loaded.get("b"));
    expect(a).toEqual(b);
    const [one, two, three] = await Promise.all([
      store.resolveBlob(a),
      store.resolveBlob(a),
      store.resolveBlob(b),
    ]);
    expect(one).toEqual(BYTES);
    expect(two).toBe(one);
    expect(three).toBe(one);
    expect(await store.resolveBlob(a)).toBe(one);
    expect(fetched).toHaveLength(1);
  });

  test("a failed fetch is loud and not kept: a later read asks again", async () => {
    let online = false;
    const { store, fetched } = await openWith(async (hash, blobs) => {
      if (!online) throw new TypeError("Failed to fetch");
      return blobs.get(hash)!;
    });
    const a = refOf(store.loaded.get("a"));
    const failed = store.resolveBlob(a);
    await expect(failed).rejects.toBeInstanceOf(SnapshotBlobUnavailableError);
    await expect(failed).rejects.toThrow(
      /fetching it failed \(Failed to fetch\)/,
    );
    await failed.catch((err: unknown) => {
      if (!(err instanceof SnapshotBlobUnavailableError)) throw err;
    });
    online = true;
    expect(await store.resolveBlob(a)).toEqual(BYTES);
    expect(fetched).toHaveLength(2);
  });

  test("refuses bytes that are not the ref's: never other or empty bytes", async () => {
    const short = await openWith(async () => new Uint8Array(0));
    await expect(
      short.store.resolveBlob(refOf(short.store.loaded.get("a"))),
    ).rejects.toThrow(/answered 0 bytes, the snapshot recorded 16384/);
    const other = await openWith(
      async () => new Uint8Array(SNAPSHOT_BLOB_MIN_BYTES),
    );
    await expect(
      other.store.resolveBlob(refOf(other.store.loaded.get("a"))),
    ).rejects.toThrow(/answered other bytes/);
  });

  test("a storage holding no snapshot refuses, saying why", async () => {
    const store = memoryHostStorage().store<Uint8Array, "on-read">("x", {
      bytes: "on-read",
      shiftTime: (v) => v,
    });
    await expect(
      store.resolveBlob({
        $hostSnapshotBlob: { hash: "a".repeat(64), length: 1 },
      }),
    ).rejects.toBeInstanceOf(SnapshotBlobUnavailableError);
  });

  test("an on-read store's values admit the ref; an inline store's do not", () => {
    const storage = memoryHostStorage();
    const onRead = storage.store<{ bytes: Uint8Array }, "on-read">("r", {
      bytes: "on-read",
      shiftTime: (v) => v,
    });
    const v = onRead.loaded.get("k");
    // @ts-expect-error -- the bytes may still be a ref: handle it first
    void v?.bytes.byteLength;
    const inline = storage.store<{ bytes: Uint8Array }>("i", {
      shiftTime: (v) => v,
    });
    void inline.loaded.get("k")?.bytes.byteLength;
    // @ts-expect-error -- on-read is declared with its type argument
    storage.store<Uint8Array>("bad", { bytes: "on-read", shiftTime: (v) => v });
  });
});
