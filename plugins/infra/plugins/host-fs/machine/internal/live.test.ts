/**
 * The computer's disk's live values (file-systems' `files.computer.*`), against a real temp folder: the listing's pages hold
 * the paged-source contract over every range (`checkPagedSource`) and its meta
 * says what the endpoint said beside the entries; every failure the endpoints
 * answered as a result kind is the read's declared refusal; and
 * `watchHostDir` / `watchHostPath` (over fake dir watches) hear a folder's
 * entries change, a folder (or a file's folder) created after the watch
 * opened, a symlink's target, and retry a re-arm that failed.
 */

import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import {
  mkdirSync,
  mkdtempSync,
  realpathSync,
  renameSync,
  rmSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import type { DirWatchRequest } from "@plugins/infra/plugins/file-watcher/server";
import { checkPagedSource } from "@plugins/network/plugins/live/server/testing";
import {
  computerFileListing,
  type FileEntry,
} from "@plugins/infra/plugins/paths/plugins/file-systems/core";
import { listHostDir } from "../../server/internal/list";
import { dirPeek, holdListingOver, listingMeta, listingPage } from "./listing";
import { computerVolumeServed } from "./reads";
import {
  computerFileStatServed,
  computerFileTextServed,
  computerPathKindServed,
} from "./file-system";
import { completions } from "./complete";
import { armBehind, watchHostPathOver } from "./version";
import {
  armWithin,
  watchHostDirOver,
  type AcquireDirWatch,
  type HostDirChange,
} from "./watch-dir";
import { asUserPath } from "@plugins/infra/plugins/host-fs/plugins/user-path/core";

let root: string;

beforeAll(() => {
  // Real path: the watch hub names paths as the filesystem reports them.
  root = realpathSync(mkdtempSync(join(tmpdir(), "host-fs-live-test-")));
  for (const name of ["b.txt", "A.txt", "c10.txt", "c9.txt", ".hidden"]) {
    writeFileSync(join(root, name), name);
  }
  mkdirSync(join(root, "sub"));
  writeFileSync(join(root, "binary.bin"), Buffer.from([0x61, 0x00, 0x62]));
});

afterAll(() => {
  rmSync(root, { recursive: true, force: true });
});

describe("files.computer.list", () => {
  test("pages hold the paged-source contract over every range", async () => {
    const listed = await listHostDir(asUserPath(root));
    if (listed.kind !== "ok") throw new Error(listed.kind);
    await checkPagedSource<FileEntry, { path: string }>({
      value: computerFileListing,
      query: { path: root },
      loader: listingPage,
      items: listed.entries,
      limits: [1, 3, 500],
    });
  });

  test("a page is in code-point name order", async () => {
    const page = await listingPage(
      { path: root },
      { after: null, until: null, limit: 500 },
    );
    expect(page.map((e) => e.name)).toEqual([
      ".hidden",
      "A.txt",
      "b.txt",
      "binary.bin",
      "c10.txt",
      "c9.txt",
      "sub",
    ]);
  });

  test("the meta says what the folder is", async () => {
    expect(await listingMeta({ path: root })).toEqual({
      path: root,
      parent: join(root, ".."),
      total: 7,
    });
  });

  test("failures are refusals", async () => {
    await expect(
      listingMeta({ path: join(root, "nope") }),
    ).rejects.toMatchObject({
      code: "missing",
    });
    await expect(
      listingMeta({ path: join(root, "b.txt") }),
    ).rejects.toMatchObject({
      code: "not-a-dir",
    });
    await expect(listingMeta({ path: "relative" })).rejects.toMatchObject({
      code: "invalid-path",
    });
  });
});

describe("files.computer.peek / stat / text / volume", () => {
  test("peek names the children, and refuses a missing folder", async () => {
    const peek = await dirPeek(root);
    expect(peek.kind).toBe("ok");
    await expect(dirPeek(join(root, "nope"))).rejects.toMatchObject({
      code: "missing",
    });
  });

  test("stat describes a path, and refuses a missing one", async () => {
    const stat = await computerFileStatServed.load({
      path: join(root, "b.txt"),
    });
    expect(stat.entry.kind).toBe("file");
    await expect(
      computerFileStatServed.load({ path: join(root, "nope") }),
    ).rejects.toMatchObject({ code: "missing" });
  });

  test("kind says what a path is, and refuses a missing one", async () => {
    expect(
      await computerPathKindServed.load({ path: join(root, "sub") }),
    ).toEqual({ path: join(root, "sub"), kind: "dir" });
    expect(
      (await computerPathKindServed.load({ path: join(root, "b.txt") })).kind,
    ).toBe("file");
    await expect(
      computerPathKindServed.load({ path: join(root, "nope") }),
    ).rejects.toMatchObject({ code: "missing" });
  });

  test("text reads a file, and refuses a binary one or a folder", async () => {
    const text = await computerFileTextServed.load({
      path: join(root, "b.txt"),
    });
    expect(text.content).toBe("b.txt");
    await expect(
      computerFileTextServed.load({ path: join(root, "binary.bin") }),
    ).rejects.toMatchObject({ code: "binary" });
    await expect(
      computerFileTextServed.load({ path: join(root, "sub") }),
    ).rejects.toMatchObject({ code: "not-a-file" });
  });

  test("complete lists matching folders, and refuses what names no folder", async () => {
    const all = await completions(`${root}/`);
    expect(all).toEqual({
      dir: root,
      matches: [{ name: "sub", path: join(root, "sub") }],
      truncated: false,
    });
    expect((await completions(`${root}/S`)).matches.map((m) => m.name)).toEqual(
      ["sub"],
    );
    await expect(completions(`${root}/nope/`)).rejects.toMatchObject({
      code: "missing",
    });
    await expect(completions(`${root}/b.txt/`)).rejects.toMatchObject({
      code: "not-a-dir",
    });
    await expect(completions("relative")).rejects.toMatchObject({
      code: "invalid-path",
    });
    await expect(completions("")).rejects.toMatchObject({
      code: "invalid-path",
    });
  });

  test("volume measures the volume, and refuses a missing path", async () => {
    const volume = await computerVolumeServed.load({ path: root });
    expect(volume.total).toBeGreaterThan(0);
    await expect(
      computerVolumeServed.load({ path: join(root, "nope") }),
    ).rejects.toMatchObject({ code: "missing" });
  });
});

/** Fake dir watches: every open one, emitting by path on demand. */
function fakeDirs() {
  const live = new Set<DirWatchRequest>();
  let failNext = 0;
  const acquire: AcquireDirWatch = async (req) => {
    if (failNext > 0) {
      failNext--;
      throw new Error(`cannot watch ${req.dir}`);
    }
    // As the real hub: a children watch of anything but a folder fails.
    if (!statSync(req.dir).isDirectory()) {
      throw Object.assign(new Error(`ENOTDIR: not a directory, ${req.dir}`), {
        code: "ENOTDIR",
      });
    }
    live.add(req);
    return () => {
      live.delete(req);
    };
  };
  /** The dirs watched now, each once, sorted. */
  const watched = () => [...new Set([...live].map((r) => r.dir))].sort();
  /** The change at `path`, to every watch whose scope holds it. */
  const emit = (
    path: string,
    type: "create" | "update" | "delete" = "create",
  ) => {
    for (const req of [...live]) {
      if (path === req.dir || dirname(path) === req.dir) {
        void req.onChange([{ type, path }]);
      }
    }
  };
  /** Make the next `n` acquires fail (the hub could not open them). */
  const fail = (n: number) => {
    failNext = n;
  };
  return { acquire, watched, emit, fail, live };
}

/** Lets the watch's queued re-arm (a promise chain) run. */
const settle = () => new Promise((r) => setTimeout(r, 20));

describe("watchHostDir", () => {
  test("hears an entry of the folder change, and stops on release", async () => {
    const dir = join(root, "watched");
    mkdirSync(dir);
    const dirs = fakeDirs();
    let heard = 0;
    const release = await watchHostDirOver(
      dirs.acquire,
      asUserPath(dir),
      () => heard++,
    );
    // Nothing at arm time: the runtime reads only once the watch is live.
    expect(heard).toBe(0);
    expect(dirs.watched()).toEqual([dir]);
    dirs.emit(join(dir, "new.txt"));
    expect(heard).toBe(1);
    // Deeper changes are another folder's.
    dirs.emit(join(dir, "sub", "deep.txt"));
    expect(heard).toBe(1);
    release();
    expect(dirs.live.size).toBe(0);
  });

  test("a path that is a file is waited for beside it, never watched as a folder", async () => {
    const file = join(root, "not-a-folder");
    writeFileSync(file, "x");
    const dirs = fakeDirs();
    const heard: HostDirChange[] = [];
    const release = await watchHostDirOver(
      dirs.acquire,
      asUserPath(file),
      (c) => heard.push(c),
    );
    expect(dirs.watched()).toEqual([root]);
    rmSync(file);
    mkdirSync(file);
    dirs.emit(file);
    await settle();
    expect(heard.at(-1)).toEqual({ kind: "all" });
    expect(dirs.watched()).toEqual([file]);
    release();
    expect(dirs.live.size).toBe(0);
  });

  test("names the entries that changed; the folder going asks for all of it", async () => {
    const dir = join(root, "named");
    mkdirSync(dir);
    const dirs = fakeDirs();
    const heard: HostDirChange[] = [];
    const release = await watchHostDirOver(dirs.acquire, asUserPath(dir), (c) =>
      heard.push(c),
    );
    dirs.emit(join(dir, "a.txt"), "update");
    // The folder's own mtime changes none of its entries.
    dirs.emit(dir, "update");
    expect(heard).toEqual([{ kind: "entries", names: new Set(["a.txt"]) }]);
    // Events lost: the watch is opened again, then anything may have changed.
    const lostOn = [...dirs.live][0];
    lostOn?.onLost?.(new Error("dropped"));
    await settle();
    expect(heard.at(-1)).toEqual({ kind: "all" });
    expect([...dirs.live][0]).not.toBe(lostOn);
    expect(dirs.watched()).toEqual([dir]);
    dirs.emit(join(dir, "b.txt"));
    expect(heard.at(-1)).toEqual({
      kind: "entries",
      names: new Set(["b.txt"]),
    });
    rmSync(dir, { recursive: true });
    dirs.emit(dir, "delete");
    expect(heard.at(-1)).toEqual({ kind: "all" });
    await settle();
    release();
  });

  test("waits for a missing folder in its parent, then watches it", async () => {
    const dir = join(root, "later");
    const dirs = fakeDirs();
    let heard = 0;
    const release = await watchHostDirOver(
      dirs.acquire,
      asUserPath(dir),
      () => heard++,
    );
    expect(dirs.watched()).toEqual([root]);
    // A sibling's change is not this folder's.
    dirs.emit(join(root, "other.txt"));
    expect(heard).toBe(0);
    mkdirSync(dir);
    dirs.emit(dir);
    await settle();
    // Re-armed on the folder itself, then read: the parent's watch is given back.
    expect(heard).toBe(1);
    expect(dirs.watched()).toEqual([dir]);
    dirs.emit(join(dir, "inside.txt"));
    expect(heard).toBe(2);
    // The folder going re-arms on its parent again.
    rmSync(dir, { recursive: true });
    dirs.emit(dir, "delete");
    await settle();
    expect(dirs.watched()).toEqual([root]);
    release();
    expect(dirs.live.size).toBe(0);
  });

  test("climbs to the nearest folder that is there, and down again as the path is created", async () => {
    const top = join(root, "deep-a");
    const dir = join(top, "b", "c");
    const dirs = fakeDirs();
    let heard = 0;
    const release = await watchHostDirOver(
      dirs.acquire,
      asUserPath(dir),
      () => heard++,
    );
    expect(dirs.watched()).toEqual([root]);
    mkdirSync(join(top, "b"), { recursive: true });
    dirs.emit(top);
    await settle();
    expect(dirs.watched()).toEqual([join(top, "b")]);
    mkdirSync(dir);
    dirs.emit(dir);
    await settle();
    expect(dirs.watched()).toEqual([dir]);
    dirs.emit(join(dir, "x.txt"));
    expect(heard).toBeGreaterThanOrEqual(1);
    release();
    expect(dirs.live.size).toBe(0);
  });

  test("a failed re-arm is reported once and retried on the next event", async () => {
    const dir = join(root, "flaky");
    const dirs = fakeDirs();
    const errors: unknown[] = [];
    const original = console.error;
    console.error = (...args: unknown[]) => void errors.push(args);
    try {
      const release = await watchHostDirOver(
        dirs.acquire,
        asUserPath(dir),
        () => {},
      );
      mkdirSync(dir);
      dirs.fail(1);
      dirs.emit(dir);
      await settle();
      expect(errors.length).toBe(1);
      // Still waiting in the parent; the next event arms the folder.
      expect(dirs.watched()).toEqual([root]);
      dirs.emit(dir);
      await settle();
      expect(dirs.watched()).toEqual([dir]);
      release();
    } finally {
      console.error = original;
    }
  });
});

describe("files.computer.list while held", () => {
  test("a change re-describes only the entries it names", async () => {
    const dir = join(root, "held");
    mkdirSync(dir);
    for (const name of ["keep.txt", "edit.txt", "gone.txt"]) {
      writeFileSync(join(dir, name), name);
    }
    const dirs = fakeDirs();
    let notified = 0;
    const release = await holdListingOver(
      (path, onChange) => watchHostDirOver(dirs.acquire, path, onChange),
      asUserPath(dir),
      () => notified++,
    );
    const all = { after: null, until: null, limit: 500 } as const;
    const before = await listingPage({ path: dir }, all);
    const keep = before.find((e) => e.name === "keep.txt");

    writeFileSync(join(dir, "edit.txt"), "a longer body");
    rmSync(join(dir, "gone.txt"));
    writeFileSync(join(dir, "new.txt"), "n");
    dirs.emit(join(dir, "edit.txt"), "update");
    dirs.emit(join(dir, "gone.txt"), "delete");
    dirs.emit(join(dir, "new.txt"));
    expect(notified).toBe(3);

    const after = await listingPage({ path: dir }, all);
    expect(after.map((e) => e.name)).toEqual([
      "edit.txt",
      "keep.txt",
      "new.txt",
    ]);
    expect(after.find((e) => e.name === "edit.txt")?.size).toBe(13);
    // Not re-described: the very row the first read made.
    expect(after.find((e) => e.name === "keep.txt")).toBe(keep);
    expect((await listingMeta({ path: dir })).total).toBe(3);

    // An entry created unheard is still found by the next patch's readdir.
    writeFileSync(join(dir, "quiet.txt"), "q");
    dirs.emit(join(dir, "keep.txt"), "update");
    const later = await listingPage({ path: dir }, all);
    expect(later.map((e) => e.name)).toEqual([
      "edit.txt",
      "keep.txt",
      "new.txt",
      "quiet.txt",
    ]);

    // A change heard while a read is in flight is described by the next one.
    writeFileSync(join(dir, "racing.txt"), "r");
    dirs.emit(join(dir, "racing.txt"));
    const inFlight = listingPage({ path: dir }, all);
    writeFileSync(join(dir, "late.txt"), "l");
    dirs.emit(join(dir, "late.txt"));
    expect((await inFlight).map((e) => e.name)).toContain("racing.txt");
    expect((await listingPage({ path: dir }, all)).map((e) => e.name)).toEqual([
      "edit.txt",
      "keep.txt",
      "late.txt",
      "new.txt",
      "quiet.txt",
      "racing.txt",
    ]);
    release();
  });
});

describe("watchHostPath", () => {
  test("a symlink is heard where it points, and a folder's stat follows its entries", async () => {
    const target = join(root, "link-target");
    mkdirSync(target);
    writeFileSync(join(target, "real.txt"), "x");
    const link = join(root, "link.txt");
    symlinkSync(join(target, "real.txt"), link);
    const dirs = fakeDirs();
    let heard = 0;
    const release = await watchHostPathOver(
      dirs.acquire,
      asUserPath(link),
      "stat",
      () => heard++,
    );
    expect(dirs.watched()).toEqual([root, target].sort());
    dirs.emit(join(target, "real.txt"), "update");
    expect(heard).toBe(1);
    release();
    expect(dirs.live.size).toBe(0);

    const folder = join(root, "stat-folder");
    mkdirSync(folder);
    let folderHeard = 0;
    const stop = await watchHostPathOver(
      dirs.acquire,
      asUserPath(folder),
      "stat",
      () => folderHeard++,
    );
    writeFileSync(join(folder, "child.txt"), "c");
    dirs.emit(join(folder, "child.txt"));
    await settle();
    expect(folderHeard).toBe(1);
    // A write inside an entry leaves the folder's stat as it was: not heard.
    writeFileSync(join(folder, "child.txt"), "a longer body");
    dirs.emit(join(folder, "child.txt"), "update");
    await settle();
    expect(folderHeard).toBe(1);
    // A rename over an entry moves the folder's stat, whatever the event says.
    writeFileSync(join(folder, "next.tmp"), "n");
    renameSync(join(folder, "next.tmp"), join(folder, "child.txt"));
    dirs.emit(join(folder, "child.txt"), "update");
    await settle();
    expect(folderHeard).toBe(2);
    stop();
  });

  test("a folder read for its entry never watches its entries", async () => {
    const folder = join(root, "entry-folder");
    mkdirSync(folder);
    const dirs = fakeDirs();
    let heard = 0;
    const release = await watchHostPathOver(
      dirs.acquire,
      asUserPath(folder),
      "entry",
      () => heard++,
    );
    // Only the folder holding it: a busy folder's churn reaches no watch.
    expect(dirs.watched()).toEqual([root]);
    writeFileSync(join(folder, "child.txt"), "c");
    dirs.emit(join(folder, "child.txt"));
    await settle();
    expect(heard).toBe(0);
    // The folder itself going is heard.
    rmSync(folder, { recursive: true });
    dirs.emit(folder);
    await settle();
    expect(heard).toBeGreaterThanOrEqual(1);
    release();
    expect(dirs.live.size).toBe(0);
  });

  test("a path below a file (a linked worktree's .git) waits beside that file, and moves in once a folder replaces it", async () => {
    const checkout = join(root, "linked");
    mkdirSync(checkout);
    writeFileSync(join(checkout, ".git"), "gitdir: /elsewhere\n");
    const head = join(checkout, ".git", "HEAD");
    const dirs = fakeDirs();
    let heard = 0;
    const release = await watchHostPathOver(
      dirs.acquire,
      asUserPath(head),
      "stat",
      () => heard++,
    );
    // Never a children watch of the `.git` file: the checkout, which holds it.
    expect(dirs.watched()).toEqual([checkout]);
    rmSync(join(checkout, ".git"));
    mkdirSync(join(checkout, ".git"));
    dirs.emit(join(checkout, ".git"));
    await settle();
    expect(dirs.watched()).toEqual([join(checkout, ".git")]);
    writeFileSync(head, "ref: refs/heads/main\n");
    dirs.emit(head);
    await settle();
    expect(heard).toBeGreaterThanOrEqual(2);
    release();
    expect(dirs.live.size).toBe(0);
  });

  test("a file whose folder is missing is heard once both are created", async () => {
    const file = join(root, "dist", "out.js");
    const dirs = fakeDirs();
    let heard = 0;
    const release = await watchHostPathOver(
      dirs.acquire,
      asUserPath(file),
      "stat",
      () => heard++,
    );
    expect(dirs.watched()).toEqual([root]);
    mkdirSync(join(root, "dist"));
    dirs.emit(join(root, "dist"));
    await settle();
    expect(dirs.watched()).toEqual([join(root, "dist")]);
    writeFileSync(file, "x");
    dirs.emit(file);
    await settle();
    expect(heard).toBeGreaterThanOrEqual(2);
    release();
    expect(dirs.live.size).toBe(0);
  });
});

describe("armBehind", () => {
  /** An arm the test opens by hand, counting the watches it closed. */
  function heldArm() {
    let open!: () => void;
    let fail!: (err: Error) => void;
    let closed = 0;
    const arm = () =>
      new Promise<() => void>((resolve, reject) => {
        open = () => resolve(() => closed++);
        fail = reject;
      });
    return {
      arm,
      open: () => open(),
      fail: (e: Error) => fail(e),
      closed: () => closed,
    };
  }
  const settle = () => new Promise((r) => setTimeout(r, 20));

  test("resolves before the watch is open, and tells nothing when the path did not move meanwhile", async () => {
    const file = join(root, "arm-quiet.txt");
    writeFileSync(file, "a");
    const held = heldArm();
    let heard = 0;
    const release = await armBehind(
      held.arm,
      asUserPath(file),
      "stat",
      () => heard++,
    );
    held.open();
    await settle();
    expect(heard).toBe(0);
    release();
    expect(held.closed()).toBe(1);
  });

  test("a change before the watch opened is told once it is open", async () => {
    const file = join(root, "arm-moved.txt");
    writeFileSync(file, "a");
    const held = heldArm();
    let heard = 0;
    const release = await armBehind(
      held.arm,
      asUserPath(file),
      "stat",
      () => heard++,
    );
    writeFileSync(file, "a longer body");
    await settle();
    expect(heard).toBe(0);
    held.open();
    await settle();
    expect(heard).toBe(1);
    release();
  });

  test("a path created before the watch opened is told", async () => {
    const file = join(root, "arm-created.txt");
    const held = heldArm();
    let heard = 0;
    const release = await armBehind(
      held.arm,
      asUserPath(file),
      "stat",
      () => heard++,
    );
    writeFileSync(file, "new");
    held.open();
    await settle();
    expect(heard).toBe(1);
    release();
  });

  test("released before it opened, the watch is closed as it opens and tells nothing", async () => {
    const file = join(root, "arm-released.txt");
    writeFileSync(file, "a");
    const held = heldArm();
    let heard = 0;
    const release = await armBehind(
      held.arm,
      asUserPath(file),
      "stat",
      () => heard++,
    );
    release();
    writeFileSync(file, "changed after release");
    held.open();
    await settle();
    expect(held.closed()).toBe(1);
    expect(heard).toBe(0);
  });
});

describe("armWithin", () => {
  /** An arm the test opens by hand, counting the watches it closed. */
  function heldArm() {
    let open!: () => void;
    let fail!: (err: Error) => void;
    let closed = 0;
    const arm = () =>
      new Promise<() => void>((resolve, reject) => {
        open = () => resolve(() => closed++);
        fail = reject;
      });
    return {
      arm,
      open: () => open(),
      fail: (e: Error) => fail(e),
      closed: () => closed,
    };
  }
  const settle = () => new Promise((r) => setTimeout(r, 20));

  test("a watch armed within the grace is returned as is, with no late read", async () => {
    const held = heldArm();
    let late = 0;
    const pending = armWithin(held.arm, 1_000, () => late++, "/x");
    held.open();
    const release = await pending;
    await settle();
    expect(late).toBe(0);
    release();
    expect(held.closed()).toBe(1);
  });

  test("an arm failing within the grace throws", async () => {
    const held = heldArm();
    const pending = armWithin(held.arm, 1_000, () => {}, "/x");
    held.fail(new Error("no watch"));
    await expect(pending).rejects.toThrow("no watch");
  });

  test("past the grace it resolves unarmed, and asks for one whole re-read once armed", async () => {
    const held = heldArm();
    let late = 0;
    const release = await armWithin(held.arm, 5, () => late++, "/x");
    expect(late).toBe(0);
    held.open();
    await settle();
    expect(late).toBe(1);
    release();
    expect(held.closed()).toBe(1);
  });

  test("released before a late arm, the watch is closed as it arms and asks nothing", async () => {
    const held = heldArm();
    let late = 0;
    const release = await armWithin(held.arm, 5, () => late++, "/x");
    release();
    held.open();
    await settle();
    expect(held.closed()).toBe(1);
    expect(late).toBe(0);
  });
});

describe("files.computer.list with a late watch", () => {
  test("a change made before the watch armed is in the listing once it arms", async () => {
    const dir = join(root, "late-held");
    mkdirSync(dir);
    writeFileSync(join(dir, "first.txt"), "1");
    const dirs = fakeDirs();
    let open!: () => void;
    const gate = new Promise<void>((r) => (open = r));
    let notified = 0;
    const release = await holdListingOver(
      (path, onChange) =>
        armWithin(
          async () => {
            await gate;
            return watchHostDirOver(dirs.acquire, path, onChange);
          },
          5,
          () => onChange({ kind: "all" }),
          path,
        ),
      asUserPath(dir),
      () => notified++,
    );
    const all = { after: null, until: null, limit: 500 } as const;
    expect((await listingPage({ path: dir }, all)).map((e) => e.name)).toEqual([
      "first.txt",
    ]);
    // Unheard: no watch yet.
    writeFileSync(join(dir, "first.txt"), "a longer body");
    writeFileSync(join(dir, "second.txt"), "2");
    open();
    await settle();
    expect(notified).toBe(1);
    const after = await listingPage({ path: dir }, all);
    expect(after.map((e) => e.name)).toEqual(["first.txt", "second.txt"]);
    expect(after.find((e) => e.name === "first.txt")?.size).toBe(13);
    release();
    expect(dirs.live.size).toBe(0);
  });
});
