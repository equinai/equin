import { describe, expect, test } from "bun:test";
import {
  parseRelPath,
  relPath,
  type Mount,
} from "@plugins/infra/plugins/paths/plugins/data-files/core";
import { createMemoryDataFiles } from "@plugins/infra/plugins/paths/plugins/data-files/plugins/memory/server/testing";
import { systemOrigin } from "@plugins/infra/plugins/request-origin/core";
import { listPrototypeMetas } from "../../shared/list-metas";
import type { KeptScansStore, TreeChanges } from "./kept-scans-store";
import { PrototypeRecords } from "./records";

// The server's per-folder records: a list composes every meta from them and
// reads only the folders that moved since the last list, and answers exactly
// what a whole read of the tree does.

const A = "proto-1790000000-aaaa";
const B = "proto-1790000001-bbbb";
const C = "proto-1790000002-cccc";
const writer = systemOrigin("records test");

/**
 * A memory tree, and the files read from it (by path) since the last `take`.
 * Its journal logs the top-level name of every write and removal; `journal`
 * says what it answers (`off`: no journal, `unknown`: cannot vouch).
 */
function tree() {
  const log: string[] = [];
  let journal: "on" | "off" | "unknown" = "on";
  const listed: string[] = [];
  /** Runs once, inside the next stat: a write landing mid-load. */
  let duringStat: (() => Promise<unknown>) | null = null;
  const root = createMemoryDataFiles().root({
    id: "prototypes.records-test",
    dir: "apps/records-test",
  });
  const reads: string[] = [];
  const mount: Mount = {
    ...root,
    list: (dir) => {
      listed.push(`list ${dir}`);
      return root.list(dir);
    },
    stat: async (path) => {
      listed.push(`stat ${path}`);
      const during = duringStat;
      duringStat = null;
      if (during !== null) await during();
      return root.stat(path);
    },
    read: (path) => {
      reads.push(path);
      return root.read(path);
    },
  };
  // What a previous process kept: the host's store, outliving each records.
  let keptListings: string | null = null;
  let keptScans: string | null = null;
  const writes = { listings: 0, scans: 0 };
  const kept: KeptScansStore = {
    readListings: () => Promise.resolve(keptListings),
    writeListings: (encoded) => {
      keptListings = encoded;
      writes.listings += 1;
      return Promise.resolve();
    },
    readScans: () => Promise.resolve(keptScans),
    writeScans: (encoded) => {
      keptScans = encoded;
      writes.scans += 1;
      return Promise.resolve();
    },
    mark: () => Promise.resolve(journal === "off" ? null : String(log.length)),
    changedSince: (mark): Promise<TreeChanges> =>
      Promise.resolve(
        journal === "unknown"
          ? { kind: "unknown", reason: "test" }
          : { kind: "changed", names: new Set(log.slice(Number(mark))) },
      ),
  };
  return {
    mount,
    kept,
    keptWrites: () => ({ ...writes }),
    /** What new scanning code finds: no scan of its own, the listings as they were. */
    dropScans: () => {
      keptScans = null;
    },
    /** What new listing code finds: no listing, the scans as they were. */
    dropListings: () => {
      keptListings = null;
    },
    write: (path: string, text: string) => {
      log.push(path.split("/")[0]!);
      return root.write(parseRelPath(path), text, { writer });
    },
    remove: (name: string) => {
      log.push(name);
      return root.remove(relPath(name), { writer, recursive: true });
    },
    take: () => reads.splice(0).sort(),
    /** The stats and listings made since the last call. */
    takeListed: () => listed.splice(0).sort(),
    /** Run `write` inside the next stat (after a load's mark, before its listing). */
    duringNextStat: (write: () => Promise<unknown>) => {
      duringStat = write;
    },
    setJournal: (to: "on" | "off" | "unknown") => {
      journal = to;
    },
  };
}

async function seeded() {
  const t = tree();
  await t.write(`${A}/index.html`, "<title>A</title>");
  await t.write(`${A}/app.js`, "const a = 1;");
  await t.write(`${B}/index.html`, `<title>B</title><a href="${C}/x">c</a>`);
  const records = new PrototypeRecords(t.mount, t.kept);
  await records.refresh("all");
  return { ...t, records };
}

/** The records' list, checked against a whole read of the tree. */
async function list(t: Awaited<ReturnType<typeof seeded>>) {
  const metas = await t.records.list();
  const reads = t.take();
  expect(metas).toEqual(await listPrototypeMetas(t.mount));
  t.take();
  return { metas, reads };
}

/** Let a triggered keep finish: two store writes, each a microtask or two. */
async function settled(): Promise<void> {
  for (let i = 0; i < 10; i++) await Promise.resolve();
}

describe("PrototypeRecords", () => {
  test("a list before the first refresh of the tree fails loudly", async () => {
    const t = tree();
    const records = new PrototypeRecords(t.mount, t.kept);
    await expect(records.list()).rejects.toThrow(/before their first refresh/);
  });

  test("the baseline reads no bytes; the first list reads every folder once", async () => {
    const t = await seeded();
    expect(t.take()).toEqual([]);
    const { reads } = await list(t);
    expect(reads).toEqual([
      `${A}/app.js`,
      `${A}/index.html`,
      `${B}/index.html`,
    ]);
    expect((await list(t)).reads).toEqual([]);
  });

  test("an edit re-reads that folder alone", async () => {
    const t = await seeded();
    await list(t);
    await t.write(`${A}/index.html`, "<title>Renamed A</title>");
    expect(await t.records.refresh(new Set([A]))).toEqual({
      moved: [A],
      metas: [A],
    });
    const { metas, reads } = await list(t);
    expect(reads).toEqual([`${A}/app.js`, `${A}/index.html`]);
    expect(metas.find((m) => m.name === A)?.title).toBe("Renamed A");
  });

  test("a folder whose listing did not move is not a change", async () => {
    const t = await seeded();
    expect(await t.records.refresh(new Set([A, "_template", "nope"]))).toEqual({
      moved: [],
      metas: [],
    });
  });

  test("a sibling appearing is judged from the tokens, re-reading no other folder", async () => {
    const t = await seeded();
    const before = await list(t);
    expect(before.metas.find((m) => m.name === B)?.problems).toEqual([]);
    await t.write(`${C}/index.html`, "<title>C</title>");
    expect(await t.records.refresh(new Set([C]))).toEqual({
      moved: [C],
      // Every sibling's problems are judged against the names.
      metas: [A, B, C],
    });
    const { metas, reads } = await list(t);
    expect(reads).toEqual([`${C}/index.html`]);
    expect(metas.find((m) => m.name === B)?.problems).toEqual([
      {
        path: "index.html",
        detail: `references another prototype's folder, ${C}`,
      },
    ]);
  });

  test("a removed folder leaves the list", async () => {
    const t = await seeded();
    await list(t);
    await t.remove(A);
    expect(await t.records.refresh(new Set([A]))).toEqual({
      moved: [A],
      metas: [A, B],
    });
    expect((await list(t)).metas.map((m) => m.name)).toEqual([B]);
  });

  test("a new subdir changes the list, though no file the rev hashes moved", async () => {
    const t = await seeded();
    await list(t);
    await t.write(`${A}/assets/x.svg`, "<svg/>");
    expect(await t.records.refresh(new Set([A]))).toEqual({
      moved: [],
      metas: [A],
    });
    const { metas } = await list(t);
    expect(
      metas.find((m) => m.name === A)?.problems.map((p) => p.path),
    ).toEqual(["assets/"]);
  });

  test("a rescan names what moved since, and keeps the unmoved folders' reads", async () => {
    const t = await seeded();
    await list(t);
    await t.write(`${B}/index.html`, "<title>B two</title>");
    await t.write(`${C}/index.html`, "<title>C</title>");
    const refresh = await t.records.refresh("all");
    expect(refresh.moved.sort()).toEqual([B, C]);
    expect(refresh.metas.sort()).toEqual([A, B, C]);
    expect((await list(t)).reads).toEqual([
      `${B}/index.html`,
      `${C}/index.html`,
    ]);
  });

  test("a restart reads only the folders that moved since the scans were kept", async () => {
    const t = await seeded();
    await list(t);
    // The keep runs after the list answered.
    await settled();
    expect(t.keptWrites()).toEqual({ listings: 1, scans: 1 });

    // Down: one folder edited, one minted.
    await t.write(`${B}/index.html`, "<title>B two</title>");
    await t.write(`${C}/index.html`, "<title>C</title>");
    const restarted = { ...t, records: new PrototypeRecords(t.mount, t.kept) };
    await restarted.records.refresh("all");
    const { metas, reads } = await list(restarted);
    expect(reads).toEqual([`${B}/index.html`, `${C}/index.html`]);
    expect(metas.find((m) => m.name === B)?.title).toBe("B two");
    // A sibling minted while down is judged from the kept tokens.
    expect(metas.find((m) => m.name === B)?.problems).toEqual([]);
  });

  test("a list that read nothing keeps nothing", async () => {
    const t = await seeded();
    await list(t);
    await settled();
    const writes = t.keptWrites();
    await list(t);
    await settled();
    expect(t.keptWrites()).toEqual(writes);
  });

  test("a restart lists only the folders the journal names since the kept mark", async () => {
    const t = await seeded();
    await list(t);
    await settled();
    // Down: one folder edited, one minted.
    await t.write(`${B}/index.html`, "<title>B two</title>");
    await t.write(`${C}/index.html`, "<title>C</title>");
    t.takeListed();
    const restarted = { ...t, records: new PrototypeRecords(t.mount, t.kept) };
    expect((await restarted.records.refresh("all")).metas.sort()).toEqual([
      A,
      B,
      C,
    ]);
    // No listing of the tree, nor of A: B and C only.
    expect(t.takeListed()).toEqual([
      `list ${B}`,
      `list ${C}`,
      `stat ${B}`,
      `stat ${C}`,
    ]);
    const { metas, reads } = await list(restarted);
    expect(reads).toEqual([`${B}/index.html`, `${C}/index.html`]);
    expect(metas.find((m) => m.name === B)?.title).toBe("B two");
  });

  test("new scanning code keeps the mark: no listing of the tree, every folder's bytes read once", async () => {
    const t = await seeded();
    await list(t);
    await settled();
    await t.write(`${B}/index.html`, "<title>B two</title>");
    t.dropScans();
    t.takeListed();
    const restarted = { ...t, records: new PrototypeRecords(t.mount, t.kept) };
    await restarted.records.refresh("all");
    expect(t.takeListed()).toEqual([`list ${B}`, `stat ${B}`]);
    expect((await list(restarted)).reads).toEqual([
      `${A}/app.js`,
      `${A}/index.html`,
      `${B}/index.html`,
    ]);
  });

  test("with no kept listings, a restart lists the whole tree and still uses the scans", async () => {
    const t = await seeded();
    await list(t);
    await settled();
    await t.write(`${B}/index.html`, "<title>B two</title>");
    t.dropListings();
    t.takeListed();
    const restarted = { ...t, records: new PrototypeRecords(t.mount, t.kept) };
    await restarted.records.refresh("all");
    expect(t.takeListed()).toContain(`list ${A}`);
    expect((await list(restarted)).reads).toEqual([`${B}/index.html`]);
  });

  test("a folder removed while down leaves the list after a journal load", async () => {
    const t = await seeded();
    await list(t);
    await settled();
    await t.remove(A);
    const restarted = { ...t, records: new PrototypeRecords(t.mount, t.kept) };
    await restarted.records.refresh("all");
    expect((await list(restarted)).metas.map((m) => m.name)).toEqual([B]);
  });

  test("where the journal cannot vouch, a restart lists the whole tree and keeps the scans", async () => {
    const t = await seeded();
    await list(t);
    await settled();
    await t.write(`${B}/index.html`, "<title>B two</title>");
    t.setJournal("unknown");
    t.takeListed();
    const restarted = { ...t, records: new PrototypeRecords(t.mount, t.kept) };
    await restarted.records.refresh("all");
    expect(t.takeListed()).toContain(`list ${A}`);
    expect((await list(restarted)).reads).toEqual([`${B}/index.html`]);
  });

  test("with no journal, a restart lists the whole tree and keeps no mark", async () => {
    const t = tree();
    t.setJournal("off");
    await t.write(`${A}/index.html`, "<title>A</title>");
    const records = new PrototypeRecords(t.mount, t.kept);
    await records.refresh("all");
    await records.list();
    await settled();
    expect(await records.checkpoint()).toBeNull();
    t.takeListed();
    const restarted = new PrototypeRecords(t.mount, t.kept);
    await restarted.refresh("all");
    expect(t.takeListed()).toContain(`list ${A}`);
  });

  test("a checkpoint names what moved since the mark; once advanced, a restart replays from it", async () => {
    const t = await seeded();
    await list(t);
    await settled();
    // An edit the watch did not report.
    await t.write(`${A}/index.html`, "<title>A two</title>");
    const checkpoint = await t.records.checkpoint();
    expect(checkpoint?.scope).toEqual(new Set([A]));
    expect(await t.records.refresh(checkpoint!.scope)).toEqual({
      moved: [A],
      metas: [A],
    });
    const writes = t.keptWrites();
    t.records.advance(checkpoint!);
    await settled();
    // The mark moved and no scan was read: the scans are not written again.
    expect(t.keptWrites()).toEqual({
      listings: writes.listings + 1,
      scans: writes.scans,
    });

    t.takeListed();
    const restarted = { ...t, records: new PrototypeRecords(t.mount, t.kept) };
    await restarted.records.refresh("all");
    expect(t.takeListed()).toEqual([]);
    const { metas, reads } = await list(restarted);
    // A is read once: its kept record has no scan of its new bytes.
    expect(reads).toEqual([`${A}/app.js`, `${A}/index.html`]);
    expect(metas.find((m) => m.name === A)?.title).toBe("A two");
  });

  test("a checkpoint planned before a reset moves nothing", async () => {
    const t = await seeded();
    const checkpoint = await t.records.checkpoint();
    t.records.reset();
    const writes = t.keptWrites();
    t.records.advance(checkpoint!);
    await settled();
    expect(t.keptWrites()).toEqual(writes);
  });

  test("a write landing after a load's mark, while it lists, is re-listed at the next restart", async () => {
    const t = await seeded();
    await list(t);
    await settled();
    await t.write(`${B}/index.html`, "<title>B two</title>");
    // The restart lists B (named since the kept mark); A is edited meanwhile,
    // after the new mark — this load takes A as kept.
    t.duringNextStat(() => t.write(`${A}/index.html`, "<title>A two</title>"));
    const first = new PrototypeRecords(t.mount, t.kept);
    await first.refresh("all");
    await first.list();
    await settled();
    // The next restart replays from that load's mark, which names A.
    const second = { ...t, records: new PrototypeRecords(t.mount, t.kept) };
    await second.records.refresh("all");
    const { metas } = await list(second);
    expect(metas.find((m) => m.name === A)?.title).toBe("A two");
  });
});
