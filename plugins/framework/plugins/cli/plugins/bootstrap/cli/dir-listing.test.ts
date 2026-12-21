import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  statSync,
  symlinkSync,
  utimesSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  type ChangeSource,
  NO_CHANGE_SOURCE,
  type TreeChanges,
  walkFilesWithListing,
} from "./dir-listing";

const SKIP = new Set(["node_modules", ".git"]);
const KEEP = new Set([
  "package.json",
  "new.json",
  "inner.json",
  "sneaky.json",
  "later.json",
]);
const keep = (name: string): boolean => KEEP.has(name);

/** The answer a plain recursive readdir walk gives: the oracle. */
function fullWalk(root: string, rel: string, out: string[]): string[] {
  const abs = rel === "" ? root : join(root, rel);
  for (const e of readdirSync(abs, { withFileTypes: true })) {
    const child = rel === "" ? e.name : `${rel}/${e.name}`;
    if (e.isDirectory()) {
      if (!SKIP.has(e.name)) fullWalk(root, child, out);
    } else if (e.isFile() && keep(e.name)) out.push(child);
  }
  return out;
}

let root: string;
let listing: string;

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "dir-listing-"));
  listing = join(root, "listing.json");
  mkdirSync(join(root, "ws/a/sub/b"), { recursive: true });
  mkdirSync(join(root, "ws/a/node_modules/x"), { recursive: true });
  writeFileSync(join(root, "ws/a/package.json"), "{}");
  writeFileSync(join(root, "ws/a/sub/b/package.json"), "{}");
  writeFileSync(join(root, "ws/a/node_modules/x/package.json"), "{}");
  writeFileSync(join(root, "ws/a/ignored.txt"), "");
});

afterEach(() => rmSync(root, { recursive: true, force: true }));

async function walk(
  changes: ChangeSource = NO_CHANGE_SOURCE,
): Promise<{ files: string[]; relisted: number; statted: number }> {
  const w = await walkFilesWithListing(
    root,
    ["ws"],
    SKIP,
    KEEP,
    listing,
    changes,
  );
  return {
    files: w.files.map((f) => f.rel).sort(),
    relisted: w.relisted,
    statted: w.statted,
  };
}

/**
 * A change source like git's fsmonitor daemon: it issues tokens, and answers
 * a token it issued with the paths `changed()` recorded since — `unknown` for
 * any other.
 */
let daemons = 0;
function fakeDaemon(): {
  source: ChangeSource;
  changed: (...paths: string[]) => void;
} {
  // log[i]: the paths changed after answer i was made.
  const log: string[][] = [];
  const prefix = `builtin:fake${++daemons}:`;
  const source: ChangeSource = (token): Promise<TreeChanges> => {
    const now = `${prefix}${log.length}`;
    const at = token?.startsWith(prefix)
      ? Number(token.slice(prefix.length))
      : NaN;
    const paths = Number.isNaN(at) ? null : log.slice(at).flat();
    log.push([]);
    if (paths === null) return Promise.resolve({ kind: "unknown", token: now });
    return Promise.resolve({ kind: "since", token: now, paths });
  };
  return { source, changed: (...paths) => log.at(-1)!.push(...paths) };
}

function oracle(): string[] {
  return fullWalk(root, "ws", []).sort();
}

describe("walkFilesWithListing", () => {
  test("equals a full walk, and a second walk re-lists nothing", async () => {
    const first = await walk();
    expect(first.files).toEqual(oracle());
    expect(first.files).not.toContain("ws/a/node_modules/x/package.json");
    expect(first.relisted).toBeGreaterThan(0);
    const second = await walk();
    expect(second.files).toEqual(oracle());
    expect(second.relisted).toBe(0);
  });

  test("follows every kind of change", async () => {
    await walk();
    const steps: Array<() => void> = [
      // a new file in an existing directory
      () => writeFileSync(join(root, "ws/a/sub/b/new.json"), "{}"),
      // a new nested directory with an input inside
      () => {
        mkdirSync(join(root, "ws/c/sub/d"), { recursive: true });
        writeFileSync(join(root, "ws/c/sub/d/package.json"), "{}");
      },
      // a removed directory
      () => rmSync(join(root, "ws/c"), { recursive: true }),
      // a directory renamed
      () => renameSync(join(root, "ws/a/sub/b"), join(root, "ws/a/sub/e")),
      // a file replaced by a directory of the same name
      () => {
        rmSync(join(root, "ws/a/package.json"));
        mkdirSync(join(root, "ws/a/package.json"));
        writeFileSync(join(root, "ws/a/package.json/inner.json"), "{}");
      },
      // a change whose directory mtime is then restored (ctime still moves)
      () => {
        const dir = join(root, "ws/a/sub/e");
        const before = statSync(dir);
        writeFileSync(join(dir, "sneaky.json"), "{}");
        utimesSync(dir, before.atime, before.mtime);
      },
      // a symlink to a directory is never followed
      () => symlinkSync(join(root, "ws/a"), join(root, "ws/link")),
    ];
    for (const step of steps) {
      step();
      expect((await walk()).files).toEqual(oracle());
    }
  });

  test("a record made under another filter is no record", async () => {
    await walk();
    writeFileSync(join(root, "ws/a/extra.txt"), "");
    const wider = new Set([...KEEP, "extra.txt"]);
    // Same directory stamps; only the filter moved.
    const w = await walkFilesWithListing(
      root,
      ["ws"],
      SKIP,
      wider,
      listing,
      NO_CHANGE_SOURCE,
    );
    expect(w.files.map((f) => f.rel)).toContain("ws/a/extra.txt");
  });

  test("never creates the record's directory", async () => {
    const nested = join(root, "absent-dir", "listing.json");
    await walkFilesWithListing(
      root,
      ["ws"],
      SKIP,
      KEEP,
      nested,
      NO_CHANGE_SOURCE,
    );
    expect(existsSync(join(root, "absent-dir"))).toBe(false);
  });

  test("an unreadable record is a full walk", async () => {
    await walk();
    writeFileSync(listing, "{not json");
    writeFileSync(join(root, "ws/a/later.json"), "{}");
    expect((await walk()).files).toEqual(oracle());
  });
});

describe("walkFilesWithListing with a change source", () => {
  test("an answer naming nothing stats no directory", async () => {
    const d = fakeDaemon();
    const first = await walk(d.source);
    expect(first.statted).toBeGreaterThan(0);
    const before = readFileSync(listing, "utf8");
    const second = await walk(d.source);
    expect(second.files).toEqual(oracle());
    expect(second.statted).toBe(0);
    // Nothing moved: the record (and its token) is left as it was.
    expect(readFileSync(listing, "utf8")).toBe(before);
  });

  test("follows every kind of change, looking only where the answer says", async () => {
    const d = fakeDaemon();
    await walk(d.source);
    const steps: Array<[() => void, string[]]> = [
      [
        () => writeFileSync(join(root, "ws/a/sub/b/new.json"), "{}"),
        ["ws/a/sub/b/new.json"],
      ],
      [
        () => {
          mkdirSync(join(root, "ws/c/sub/d"), { recursive: true });
          writeFileSync(join(root, "ws/c/sub/d/package.json"), "{}");
        },
        ["ws/c/", "ws/c/sub/", "ws/c/sub/d/", "ws/c/sub/d/package.json"],
      ],
      [
        () => rmSync(join(root, "ws/c"), { recursive: true }),
        ["ws/c/", "ws/c/sub/", "ws/c/sub/d/", "ws/c/sub/d/package.json"],
      ],
      [
        () => renameSync(join(root, "ws/a/sub/b"), join(root, "ws/a/sub/e")),
        ["ws/a/sub/b/", "ws/a/sub/e/"],
      ],
      [
        () => {
          rmSync(join(root, "ws/a/package.json"));
          mkdirSync(join(root, "ws/a/package.json"));
          writeFileSync(join(root, "ws/a/package.json/inner.json"), "{}");
        },
        ["ws/a/package.json/", "ws/a/package.json/inner.json"],
      ],
      [
        () => symlinkSync(join(root, "ws/a"), join(root, "ws/link")),
        ["ws/link"],
      ],
    ];
    for (const [step, paths] of steps) {
      step();
      d.changed(...paths);
      const w = await walk(d.source);
      expect(w.files).toEqual(oracle());
      // Each step's directories, never the whole tree.
      expect(w.statted).toBeLessThanOrEqual(paths.length * 2);
    }
  });

  test("a tree moved in from outside is stat'ed whole, though only its root is named", async () => {
    const d = fakeDaemon();
    await walk(d.source);
    const outside = mkdtempSync(join(tmpdir(), "dir-listing-outside-"));
    try {
      mkdirSync(join(outside, "t/deep/er"), { recursive: true });
      writeFileSync(join(outside, "t/deep/er/package.json"), "{}");
      renameSync(join(outside, "t"), join(root, "ws/t"));
      d.changed("ws/t/");
      expect((await walk(d.source)).files).toEqual(oracle());
      expect(oracle()).toContain("ws/t/deep/er/package.json");
    } finally {
      rmSync(outside, { recursive: true, force: true });
    }
  });

  test("a directory swapped for another under the same name is stat'ed whole", async () => {
    const d = fakeDaemon();
    await walk(d.source);
    mkdirSync(join(root, "ws/x/sub"), { recursive: true });
    writeFileSync(join(root, "ws/x/sub/package.json"), "{}");
    // ws/a/sub is replaced by ws/x, whose own children are never named.
    renameSync(join(root, "ws/a/sub"), join(root, "ws/a-sub-old"));
    renameSync(join(root, "ws/x"), join(root, "ws/a/sub"));
    d.changed("ws/a/sub/", "ws/a-sub-old/", "ws/x/");
    expect((await walk(d.source)).files).toEqual(oracle());
  });

  test("a directory moved out, edited and moved back (same inode) is stat'ed whole", async () => {
    const d = fakeDaemon();
    const fp = async (): Promise<string | undefined> =>
      (
        await walkFilesWithListing(root, ["ws"], SKIP, KEEP, listing, d.source)
      ).files.find((f) => f.rel === "ws/a/sub/b/package.json")?.fingerprint;
    await fp();
    const outside = mkdtempSync(join(tmpdir(), "dir-listing-away-"));
    try {
      renameSync(join(root, "ws/a/sub"), join(outside, "sub"));
      // Edited where no event reaches the checkout's source.
      writeFileSync(
        join(outside, "sub/b/package.json"),
        '{"name":"edited away"}',
      );
      renameSync(join(outside, "sub"), join(root, "ws/a/sub"));
      d.changed("ws/a/sub/", "ws/a/sub/");
      const st = statSync(join(root, "ws/a/sub/b/package.json"));
      expect(await fp()).toBe(`${st.mtimeMs}\t${st.size}`);
    } finally {
      rmSync(outside, { recursive: true, force: true });
    }
  });

  test("a content edit the answer names moves the file's fingerprint", async () => {
    const d = fakeDaemon();
    const fp = async (): Promise<string | undefined> =>
      (
        await walkFilesWithListing(root, ["ws"], SKIP, KEEP, listing, d.source)
      ).files.find((f) => f.rel === "ws/a/package.json")?.fingerprint;
    const before = await fp();
    writeFileSync(join(root, "ws/a/package.json"), '{"name":"longer"}');
    d.changed("ws/a/package.json");
    const after = await fp();
    expect(after).not.toBe(before);
    expect(after).toBe(
      `${statSync(join(root, "ws/a/package.json")).mtimeMs}\t${statSync(join(root, "ws/a/package.json")).size}`,
    );
  });

  test("a token the source did not issue stats every directory", async () => {
    const d = fakeDaemon();
    await walk(d.source);
    writeFileSync(join(root, "ws/a/later.json"), "{}");
    // Another daemon: it never issued the record's token.
    const other = fakeDaemon();
    const w = await walk(other.source);
    expect(w.files).toEqual(oracle());
    expect(w.statted).toBeGreaterThan(1);
  });

  test("a record written without a token is never trusted", async () => {
    await walk(NO_CHANGE_SOURCE);
    writeFileSync(join(root, "ws/a/later.json"), "{}");
    // A source that claims nothing changed, against a record it never kept.
    const liar: ChangeSource = () =>
      Promise.resolve({ kind: "since", token: "builtin:liar:1", paths: [] });
    expect((await walk(liar)).files).toEqual(oracle());
  });
});
