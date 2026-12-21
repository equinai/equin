import { describe, expect, test } from "bun:test";
import {
  CONFORMANCE_ROOT,
  describeDataFilesConformance,
} from "@plugins/infra/plugins/paths/plugins/data-files/server/testing";
import { parseRelPath } from "@plugins/infra/plugins/paths/plugins/data-files/core";
import { systemOrigin } from "@plugins/infra/plugins/request-origin/core";
import type { SnapshotBlobRef } from "@plugins/framework/plugins/browser-server/plugins/host-storage/core";
import { createMemoryDataFiles } from "./memory-store";

describeDataFilesConformance("memory", async () => ({
  store: createMemoryDataFiles(),
  dispose: async () => undefined,
}));

const w = { writer: systemOrigin("memory-store test") };

test("two writes in one millisecond still move the mtime", async () => {
  const s = createMemoryDataFiles().root(CONFORMANCE_ROOT);
  await s.write(parseRelPath("a.txt"), "1", w);
  const before = await s.stat(parseRelPath("a.txt"));
  await s.write(parseRelPath("a.txt"), "2", w);
  const after = await s.stat(parseRelPath("a.txt"));
  if (before.kind !== "found" || after.kind !== "found")
    throw new Error("missing");
  expect(after.entry.mtimeMs).toBeGreaterThan(before.entry.mtimeMs);
  expect(after.entry.birthtimeMs).toBe(before.entry.birthtimeMs);
});

test("one microtask's mutations reach a subscriber as one change", async () => {
  const s = createMemoryDataFiles().root(CONFORMANCE_ROOT);
  const seen: unknown[] = [];
  const sub = await s.watch((change) => {
    seen.push(change);
  });
  await Promise.all([
    s.write(parseRelPath("a.txt"), "a", w),
    s.write(parseRelPath("b.txt"), "b", w),
  ]);
  await Promise.resolve();
  await sub.dispose();
  expect(seen).toEqual([{ kind: "changed", paths: ["a.txt", "b.txt"] }]);
});

describe("a file loaded from a snapshot as a ref", () => {
  const BYTES = new TextEncoder().encode("hello");
  const REF: SnapshotBlobRef = {
    $hostSnapshotBlob: { hash: "b".repeat(64), length: BYTES.byteLength },
  };
  /** The host store the provider keeps its trees in. */
  type Persisted = ReturnType<
    NonNullable<
      NonNullable<Parameters<typeof createMemoryDataFiles>[0]>["persist"]
    >
  >;
  function persisted(resolve: () => Promise<Uint8Array>) {
    const puts: Array<[string, unknown]> = [];
    let resolved = 0;
    const key = (path: string) => `${CONFORMANCE_ROOT.id}\0${path}`;
    const store: Persisted = {
      loaded: new Map([
        [key(""), { kind: "dir", mtimeMs: 1, birthtimeMs: 1 }],
        [
          key("a.png"),
          { kind: "file", bytes: REF, mtimeMs: 5, birthtimeMs: 2 },
        ],
      ]),
      put: (k, v) => void puts.push([k, v]),
      delete() {},
      resolveBlob: () => {
        resolved++;
        return resolve();
      },
    };
    return {
      persist: () => store,
      puts,
      resolved: () => resolved,
    };
  }

  test("lists and stats by the ref's length, without fetching", async () => {
    const p = persisted(() => Promise.resolve(BYTES));
    const s = createMemoryDataFiles({ persist: p.persist }).root(
      CONFORMANCE_ROOT,
    );
    const listed = await s.list(parseRelPath(""));
    if (listed.kind !== "listed") throw new Error("missing");
    expect(listed.entries.map((e) => [e.name, e.size])).toEqual([
      ["a.png", BYTES.byteLength],
    ]);
    expect(p.resolved()).toBe(0);
  });

  test("a read fetches once and keeps the bytes, mtime unmoved", async () => {
    const p = persisted(() => Promise.resolve(BYTES));
    const s = createMemoryDataFiles({ persist: p.persist }).root(
      CONFORMANCE_ROOT,
    );
    const read = await s.read(parseRelPath("a.png"));
    if (read.kind !== "file") throw new Error("missing");
    expect(new Uint8Array(await read.blob.arrayBuffer())).toEqual(BYTES);
    expect(read.entry.mtimeMs).toBe(5);
    expect(p.puts).toEqual([
      [
        `${CONFORMANCE_ROOT.id}\0a.png`,
        { kind: "file", bytes: BYTES, mtimeMs: 5, birthtimeMs: 2 },
      ],
    ]);
    await s.read(parseRelPath("a.png"));
    expect(p.resolved()).toBe(1);
  });

  test("a fetch that fails throws: never an empty file", async () => {
    const p = persisted(() =>
      Promise.reject(
        new Error(
          "stored bytes are not here yet and could not be fetched: offline",
        ),
      ),
    );
    const s = createMemoryDataFiles({ persist: p.persist }).root(
      CONFORMANCE_ROOT,
    );
    await expect(s.read(parseRelPath("a.png"))).rejects.toThrow(
      /could not be fetched/,
    );
  });
});
