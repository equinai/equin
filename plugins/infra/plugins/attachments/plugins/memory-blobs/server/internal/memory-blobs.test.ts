/**
 * Attachment bytes a snapshot kept out of its file: the store holds a ref
 * until the attachment is read, which fetches them once and keeps them in
 * place of the ref; a fetch that fails is an error, never an empty file.
 */
import { describe, expect, test } from "bun:test";
import {
  type OnReadHostStore,
  type SnapshotBlobRef,
} from "@plugins/framework/plugins/browser-server/plugins/host-storage/core";
import { createMemoryBlobs } from "./memory-blobs";

const BYTES = new Uint8Array([1, 2, 3]);
const REF: SnapshotBlobRef = {
  $hostSnapshotBlob: { hash: "a".repeat(64), length: 3 },
};

function fakeStore(resolve: () => Promise<Uint8Array>) {
  const puts: Array<[string, Uint8Array | SnapshotBlobRef]> = [];
  let resolved = 0;
  const store: OnReadHostStore<Uint8Array | SnapshotBlobRef> = {
    loaded: new Map([["att-1", REF]]),
    put: (key, value) => void puts.push([key, value]),
    delete() {},
    resolveBlob: () => {
      resolved++;
      return resolve();
    },
  };
  return { store, puts, resolved: () => resolved };
}

describe("memory-blobs reading through a snapshot ref", () => {
  test("fetches on first read, keeps the bytes in place of the ref", async () => {
    const fake = fakeStore(() => Promise.resolve(BYTES));
    const blobs = createMemoryBlobs(() => fake.store);
    expect(fake.resolved()).toBe(0);
    const blob = await blobs.read("att-1");
    expect(new Uint8Array(await blob!.arrayBuffer())).toEqual(BYTES);
    expect(fake.puts).toEqual([["att-1", BYTES]]);
    // Read again: the kept bytes, no second fetch.
    await blobs.read("att-1");
    expect(fake.resolved()).toBe(1);
  });

  test("a fetch that fails throws: never an empty file", async () => {
    const fake = fakeStore(() =>
      Promise.reject(
        new Error(
          "stored bytes are not here yet and could not be fetched: offline",
        ),
      ),
    );
    const blobs = createMemoryBlobs(() => fake.store);
    await expect(blobs.read("att-1")).rejects.toThrow(/could not be fetched/);
    expect(fake.puts).toEqual([]);
  });

  test("bytes replaced while the fetch was on its way stay replaced", async () => {
    let release!: (b: Uint8Array) => void;
    const fake = fakeStore(() => new Promise((r) => (release = r)));
    const blobs = createMemoryBlobs(() => fake.store);
    const reading = blobs.read("att-1");
    const fresh = new ReadableStream<Uint8Array>({
      start(c) {
        c.enqueue(new Uint8Array([9]));
        c.close();
      },
    });
    await blobs.write("att-1", "f", fresh, 10);
    release(BYTES);
    await reading;
    const now = await blobs.read("att-1");
    expect(new Uint8Array(await now!.arrayBuffer())).toEqual(
      new Uint8Array([9]),
    );
  });
});
