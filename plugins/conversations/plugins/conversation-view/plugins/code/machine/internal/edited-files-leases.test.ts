import { describe, expect, test } from "bun:test";
import { mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  createLeasesFileStore,
  mergeLeaseRecords,
} from "./edited-files-leases";

describe("mergeLeaseRecords", () => {
  test("one record per key, the latest end winning, the expired dropped", () => {
    const now = 1_000;
    expect(
      mergeLeaseRecords(
        [
          { key: "a", kind: "warm", until: 5_000 },
          { key: "b", kind: "left", until: 900 },
          { key: "c", kind: "left", until: 3_000 },
        ],
        [
          { key: "a", kind: "left", until: 4_000 },
          { key: "c", kind: "warm", until: 6_000 },
        ],
        now,
      ),
    ).toEqual([
      { key: "a", kind: "warm", until: 5_000 },
      { key: "c", kind: "warm", until: 6_000 },
    ]);
  });
});

describe("createLeasesFileStore", () => {
  async function tempFile(): Promise<string> {
    const dir = await mkdtemp(join(tmpdir(), "edited-files-leases-"));
    return join(dir, "nested", "leases.json");
  }

  test("no file yet loads no record", async () => {
    const file = await tempFile();
    expect(await createLeasesFileStore(() => file).load()).toEqual([]);
  });

  test("a save keeps another process's unexpired records beside its own", async () => {
    const file = await tempFile();
    const until = Date.now() + 60_000;
    // The old backend saved its leases; the new one saves its own after.
    const old = createLeasesFileStore(() => file);
    await old.save([{ key: "/wt/a", kind: "left", until }]);
    const next = createLeasesFileStore(() => file);
    await next.save([{ key: "/wt/b", kind: "warm", until }]);
    // …and the old one, saving again (a lease of its ending), clobbers nothing.
    await old.save([]);
    const loaded = await next.load();
    expect(loaded.map((r) => r.key).sort()).toEqual(["/wt/a", "/wt/b"]);
  });

  test("a malformed file fails loudly", async () => {
    const file = await tempFile();
    const store = createLeasesFileStore(() => file);
    await store.save([]);
    await writeFile(file, JSON.stringify([{ key: 1 }]));
    await expect(store.load()).rejects.toThrow();
  });
});
