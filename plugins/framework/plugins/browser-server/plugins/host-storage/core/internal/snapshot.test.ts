import { describe, expect, test } from "bun:test";
import {
  decodeHostSnapshot,
  encodeHostSnapshot,
  isSnapshotBlobRef,
  sha256Hex,
  SNAPSHOT_BLOB_MIN_BYTES,
  snapshotBlobPath,
  storedByteLength,
  type SnapshotBlobRef,
} from "./snapshot";

const big = (fill: number, length = SNAPSHOT_BLOB_MIN_BYTES) =>
  new Uint8Array(length).fill(fill);

describe("a host snapshot file", () => {
  test("round-trips the database, the facts and every store value", async () => {
    const database = new Blob([new Uint8Array([1, 2, 3, 4])], {
      type: "application/gzip",
    });
    const { file } = await encodeHostSnapshot({
      takenAt: 1_790_000_000_000,
      migrations: ["a", "b"],
      database,
      stores: {
        transcripts: [
          ["conv-1", { jsonl: new Uint8Array([10, 11]), version: 3 }],
        ],
        "attachment-blobs": [["att-1", new Uint8Array([7, 8, 9])]],
        config: [["doc", { content: { a: [1, "x", null, true] }, hash: null }]],
      },
    });
    const back = decodeHostSnapshot(file);
    expect(back.takenAt).toBe(1_790_000_000_000);
    expect(back.migrations).toEqual(["a", "b"]);
    expect(back.database.type).toBe("application/gzip");
    expect([...new Uint8Array(await back.database.arrayBuffer())]).toEqual([
      1, 2, 3, 4,
    ]);
    const [[, transcript]] = back.stores.transcripts! as [
      [string, { jsonl: Uint8Array; version: number }],
    ];
    expect(transcript.jsonl).toBeInstanceOf(Uint8Array);
    expect([...transcript.jsonl]).toEqual([10, 11]);
    expect(transcript.version).toBe(3);
    const [[, bytes]] = back.stores["attachment-blobs"]! as [
      [string, Uint8Array],
    ];
    expect(bytes).toBeInstanceOf(Uint8Array);
    expect([...bytes]).toEqual([7, 8, 9]);
    expect(back.stores.config).toEqual([
      ["doc", { content: { a: [1, "x", null, true] }, hash: null }],
    ]);
  });

  test("refuses a store value that is not plain data", async () => {
    const take = encodeHostSnapshot({
      takenAt: 0,
      migrations: [],
      database: new Blob([]),
      stores: { s: [["k", { when: new Date(0) }]] },
    });
    await expect(take).rejects.toThrow(/s\[k\]\.when is not plain data/);
  });

  test("refuses a Blob in a store value: a store keeps bytes", async () => {
    const take = encodeHostSnapshot({
      takenAt: 0,
      migrations: [],
      database: new Blob([]),
      stores: { s: [["k", { file: new Blob([new Uint8Array([1])]) }]] },
    });
    await expect(take).rejects.toThrow(/s\[k\]\.file is not plain data/);
  });

  test("refuses a file of another format", async () => {
    const { file } = await encodeHostSnapshot({
      takenAt: 0,
      migrations: [],
      database: new Blob([]),
      stores: {},
    });
    const length = new DataView(file.buffer).getUint32(0, true);
    const header = JSON.parse(
      new TextDecoder().decode(file.subarray(4, 4 + length)),
    ) as Record<string, unknown>;
    const other = new TextEncoder().encode(
      JSON.stringify({ ...header, format: 99 }),
    );
    const forged = new Uint8Array(4 + other.byteLength);
    new DataView(forged.buffer).setUint32(0, other.byteLength, true);
    forged.set(other, 4);
    expect(() => decodeHostSnapshot(forged)).toThrow(/format 99/);
  });
});

describe("an on-read store's large bytes", () => {
  test("become refs to blobs beside the file, each distinct hash once", async () => {
    const a = big(1);
    const b = big(2, SNAPSHOT_BLOB_MIN_BYTES + 5);
    const { file, blobs } = await encodeHostSnapshot({
      takenAt: 0,
      migrations: [],
      database: new Blob([]),
      bytesOnRead: ["files"],
      stores: {
        files: [
          ["one", { kind: "file", bytes: a }],
          // The same bytes again (a copy, not the same array): shipped once.
          ["two", { kind: "file", bytes: new Uint8Array(a) }],
          ["three", b],
          ["small", new Uint8Array(SNAPSHOT_BLOB_MIN_BYTES - 1)],
        ],
        // Not on-read: its bytes stay in the file, however large.
        inline: [["x", big(3)]],
      },
    });
    const hashA = await sha256Hex(a);
    const hashB = await sha256Hex(b);
    expect([...blobs.keys()].sort()).toEqual([hashA, hashB].sort());
    expect(blobs.get(hashA)).toEqual(a);
    // Neither blob's bytes are in the file: only the two inline values and
    // the header (the blobs would add 32 KB more).
    expect(file.byteLength).toBeLessThan(2 * SNAPSHOT_BLOB_MIN_BYTES + 4096);

    const back = decodeHostSnapshot(file);
    expect(
      [...back.blobs].sort((x, y) => x.hash.localeCompare(y.hash)),
    ).toEqual(
      [
        { hash: hashA, length: a.byteLength },
        { hash: hashB, length: b.byteLength },
      ].sort((x, y) => x.hash.localeCompare(y.hash)),
    );
    const files = new Map(back.stores.files!);
    const one = files.get("one") as { kind: string; bytes: SnapshotBlobRef };
    expect(isSnapshotBlobRef(one.bytes)).toBe(true);
    expect(one.bytes).toEqual({
      $hostSnapshotBlob: { hash: hashA, length: a.byteLength },
    });
    expect(storedByteLength(one.bytes)).toBe(a.byteLength);
    expect((files.get("two") as { bytes: SnapshotBlobRef }).bytes).toEqual(
      one.bytes,
    );
    expect(isSnapshotBlobRef(files.get("three"))).toBe(true);
    const small = files.get("small");
    expect(small).toBeInstanceOf(Uint8Array);
    expect(storedByteLength(small as Uint8Array)).toBe(
      SNAPSHOT_BLOB_MIN_BYTES - 1,
    );
    const [[, inline]] = back.stores.inline! as [[string, Uint8Array]];
    expect(inline).toBeInstanceOf(Uint8Array);
    expect(inline.byteLength).toBe(SNAPSHOT_BLOB_MIN_BYTES);
  });

  test("refuses a store value holding the ref's reserved key", async () => {
    const take = encodeHostSnapshot({
      takenAt: 0,
      migrations: [],
      database: new Blob([]),
      stores: { s: [["k", { $hostSnapshotBlob: { hash: "x", length: 1 } }]] },
    });
    await expect(take).rejects.toThrow(/reserved key "\$hostSnapshotBlob"/);
  });

  test("refuses bytesOnRead naming a store it does not hold", async () => {
    const take = encodeHostSnapshot({
      takenAt: 0,
      migrations: [],
      database: new Blob([]),
      bytesOnRead: ["gone"],
      stores: {},
    });
    await expect(take).rejects.toThrow(/bytesOnRead names store "gone"/);
  });

  test("refuses a file whose refs name a blob its list does not hold", async () => {
    const { file } = await encodeHostSnapshot({
      takenAt: 0,
      migrations: [],
      database: new Blob([]),
      bytesOnRead: ["files"],
      stores: { files: [["a", big(1)]] },
    });
    const length = new DataView(file.buffer).getUint32(0, true);
    const header = JSON.parse(
      new TextDecoder().decode(file.subarray(4, 4 + length)),
    ) as Record<string, unknown>;
    const other = new TextEncoder().encode(
      JSON.stringify({ ...header, blobs: [] }),
    );
    const forged = new Uint8Array(4 + other.byteLength);
    new DataView(forged.buffer).setUint32(0, other.byteLength, true);
    forged.set(other, 4);
    expect(() => decodeHostSnapshot(forged)).toThrow(/blob list does not hold/);
  });

  test("a blob sits at its hash's path; anything else is refused", () => {
    const hash = "a".repeat(64);
    expect(snapshotBlobPath(hash)).toBe(`blobs/${hash}.bin`);
    expect(() => snapshotBlobPath("../x")).toThrow(/not a sha256/);
  });
});
