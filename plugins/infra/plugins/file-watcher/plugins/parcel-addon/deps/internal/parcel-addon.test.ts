import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import {
  appendFileSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  renameSync,
  rmSync,
  symlinkSync,
  unlinkSync,
  writeFileSync,
} from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { execFileSync, spawn } from "node:child_process";
import type * as parcel from "@parcel/watcher";
import { createWrapper } from "@parcel/watcher/wrapper";
import { ensureDep } from "@plugins/infra/plugins/deps/deps";
import { builtFile } from "@plugins/infra/plugins/deps/plugins/build/deps";
import { execContextForTests } from "@plugins/infra/plugins/jobs/plugins/supervised-job/core/testing";
import { parcelWatcherAddon } from "./parcel-addon";

// The patched addon, loaded on its own (not through the checkout's
// `build/Release` copy, which only `./equin build` writes), under kqueue: every
// descriptor a watch took is given back when what it watched goes. Upstream
// 2.6.0 kept them for the life of the process — a followed file deleted or
// renamed, the entries of a watched directory that went, and a path two
// overlapping watches both held.

const N = 40;
const KQUEUE = { backend: "kqueue" as parcel.BackendType }; // the binding takes it; the published type leaves it out
const dirs: string[] = [];
/** Errors a watch reported: asserted empty at each test's end, never thrown off-thread. */
const watchErrors: Error[] = [];
let watcher: typeof parcel;
let warm: parcel.AsyncSubscription;

const tempDir = (prefix: string): string => {
  const dir = mkdtempSync(join(tmpdir(), `parcel-addon-${prefix}-`));
  dirs.push(dir);
  return dir;
};

/**
 * The ignore the file-watcher engine follows named files with
 * (`shared/follow-files.ts`' `onlyNames`): everything but these direct entries.
 */
const onlyNames = (names: string[]): RegExp =>
  new RegExp(
    `^(?!(?:${names.map((n) => n.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("|")})$)`,
  );

/** This process's open descriptors. */
const openFds = (): number => readdirSync("/dev/fd").length;

/** Resolves once `seen()` holds, or rejects naming what it waited for. */
function until(seen: () => boolean, ms: number, what: string): Promise<void> {
  const start = Date.now();
  return new Promise((resolve, reject) => {
    const tick = (): void => {
      if (seen()) return resolve();
      if (Date.now() - start > ms)
        return reject(new Error(`timed out: ${what}`));
      setTimeout(tick, 20);
    };
    tick();
  });
}

/**
 * Waits up to 5 s for the descriptor count to reach `base + held`, and asserts
 * the reading that ended the wait. Never a second reading: a folder diff holds
 * a `dup` of its folder while a worker lists it, so the count may rise again
 * for a moment. A leaked descriptor keeps it from ever reaching `held`.
 */
async function expectHeld(base: number, held: number): Promise<void> {
  const deadline = Date.now() + 5_000;
  let now = openFds() - base;
  while (now !== held && Date.now() < deadline) {
    await new Promise((resolve) => setTimeout(resolve, 20));
    now = openFds() - base;
  }
  expect(now).toBe(held);
}

/** A kqueue subscription recording its events; its errors go to `watchErrors`. */
async function subscribe(
  dir: string,
  opts: parcel.Options = {},
): Promise<{ sub: parcel.AsyncSubscription; events: parcel.Event[] }> {
  const events: parcel.Event[] = [];
  const sub = await watcher.subscribe(
    dir,
    (err, batch) => {
      if (err) watchErrors.push(err);
      events.push(...batch);
    },
    { ...KQUEUE, ...opts },
  );
  return { sub, events };
}

/**
 * A libc interposer (DYLD_INSERT_LIBRARIES): every lstat / stat / fstatat /
 * open of a path naming SLOWFS sleeps 1 s first — a stat on cold metadata
 * during a host I/O stall, on demand.
 */
const SLOW_FS_C = `
#include <sys/stat.h>
#include <fcntl.h>
#include <stdarg.h>
#include <string.h>
#include <unistd.h>
#define INTERPOSE(r, f) __attribute__((used)) static struct { const void *r; const void *f; } interpose_##f \\
  __attribute__((section("__DATA,__interpose"))) = { (const void *)&r, (const void *)&f };
static void slow(const char *p) { if (p && strstr(p, "SLOWFS")) usleep(1000000); }
static int slow_lstat(const char *p, struct stat *s) { slow(p); return lstat(p, s); }
static int slow_stat(const char *p, struct stat *s) { slow(p); return stat(p, s); }
static int slow_fstatat(int fd, const char *p, struct stat *s, int f) { slow(p); return fstatat(fd, p, s, f); }
static int slow_open(const char *p, int flags, ...) {
  int mode = 0;
  if (flags & O_CREAT) { va_list a; va_start(a, flags); mode = va_arg(a, int); va_end(a); }
  slow(p);
  return open(p, flags, mode);
}
INTERPOSE(slow_lstat, lstat)
INTERPOSE(slow_stat, stat)
INTERPOSE(slow_fstatat, fstatat)
INTERPOSE(slow_open, open)
`;

/**
 * Runs `body` (an async function body: `addon`, `slow`, `writeFileSync`,
 * `renameSync` and `join` in scope; returns an object) in a child whose libc is slowed by
 * SLOW_FS_C, while a kqueue watcher of another folder hears a write every
 * 10 ms. Resolves to what `body` returned, plus `maxLag`: the longest that
 * watcher went without hearing a write made (ms).
 */
async function runSlowFs(slow: string, body: string): Promise<unknown> {
  const ready = await ensureDep(parcelWatcherAddon, execContextForTests());
  const build = tempDir("slow-fs-lib");
  writeFileSync(join(build, "slowfs.c"), SLOW_FS_C);
  execFileSync("cc", [
    "-dynamiclib",
    "-o",
    join(build, "slowfs.dylib"),
    join(build, "slowfs.c"),
  ]);
  const probed = tempDir("slow-fs-probed");
  const script = `
    const [wrapperPath, addonPath, probed, slow] = process.argv.slice(-4);
    const { appendFileSync, renameSync, writeFileSync } = require("node:fs");
    const { join } = require("node:path");
    const addon = require(wrapperPath).createWrapper(require(addonPath));
    let pending = [];
    let maxLag = 0;
    const probe = await addon.subscribe(probed, () => {
      const now = performance.now();
      for (const t of pending) maxLag = Math.max(maxLag, now - t);
      pending = [];
    }, { backend: "kqueue" });
    let writing = true;
    const writer = (async () => {
      for (let i = 0; writing; i++) {
        appendFileSync(join(probed, "probe.log"), i + "\\n");
        pending.push(performance.now());
        await new Promise((r) => setTimeout(r, 10));
      }
    })();
    const result = await (async () => {${body}
    })();
    writing = false;
    await writer;
    await probe.unsubscribe();
    console.log(JSON.stringify({ ...result, maxLag }));
    process.exit(0);`;
  const child = spawn(
    process.execPath,
    [
      "-e",
      script,
      createRequire(import.meta.url).resolve("@parcel/watcher/wrapper"),
      builtFile(ready),
      probed,
      slow,
    ],
    {
      stdio: ["ignore", "pipe", "pipe"],
      env: {
        ...process.env,
        DYLD_INSERT_LIBRARIES: join(build, "slowfs.dylib"),
      },
    },
  );
  let out = "";
  let err = "";
  child.stdout.on("data", (chunk: Buffer) => (out += chunk.toString()));
  child.stderr.on("data", (chunk: Buffer) => (err += chunk.toString()));
  const code = await new Promise<number | null>((resolve) =>
    child.on("exit", (c) => resolve(c)),
  );
  expect({ code, err }).toEqual({ code: 0, err: "" });
  return JSON.parse(out);
}

/**
 * A libc interposer (DYLD_INSERT_LIBRARIES): every `kevent` returns at most one
 * event. Two events kqueue has queued together — a folder's NOTE_WRITE and its
 * renamed-over file's NOTE_DELETE — then always reach the backend in
 * successive batches, a split real hosts make only now and then. The child's
 * own event loop is clamped too: it takes one ready event per poll, slower
 * but the same.
 */
const ONE_EVENT_HARVEST_C = `
#include <sys/event.h>
#define INTERPOSE(r, f) __attribute__((used)) static struct { const void *r; const void *f; } interpose_##f \\
  __attribute__((section("__DATA,__interpose"))) = { (const void *)&r, (const void *)&f };
static int one_kevent(int kq, const struct kevent *cl, int nc, struct kevent *el, int ne, const struct timespec *t) {
  return kevent(kq, cl, nc, el, ne > 1 ? 1 : ne, t);
}
INTERPOSE(one_kevent, kevent)
`;

/**
 * Runs `body` (an async function body: `addon`, `root` — an empty dir of its
 * own — `onlyNames`, `mkdirSync`, `writeFileSync`, `renameSync`, `unlinkSync`
 * and `join` in scope; returns an object) in a child whose `kevent` hands
 * over one event per call (ONE_EVENT_HARVEST_C). Resolves to what `body`
 * returned.
 */
async function runOneEventHarvest(body: string): Promise<unknown> {
  const ready = await ensureDep(parcelWatcherAddon, execContextForTests());
  const build = tempDir("one-event-lib");
  writeFileSync(join(build, "one-event.c"), ONE_EVENT_HARVEST_C);
  execFileSync("cc", [
    "-dynamiclib",
    "-o",
    join(build, "one-event.dylib"),
    join(build, "one-event.c"),
  ]);
  const root = tempDir("one-event-root");
  const script = `
    const [wrapperPath, addonPath, root] = process.argv.slice(-3);
    const { mkdirSync, renameSync, unlinkSync, writeFileSync } = require("node:fs");
    const { join } = require("node:path");
    const onlyNames = ${onlyNames.toString()};
    const addon = require(wrapperPath).createWrapper(require(addonPath));
    const result = await (async () => {${body}
    })();
    console.log(JSON.stringify(result));
    process.exit(0);`;
  const child = spawn(
    process.execPath,
    [
      "-e",
      script,
      createRequire(import.meta.url).resolve("@parcel/watcher/wrapper"),
      builtFile(ready),
      root,
    ],
    {
      stdio: ["ignore", "pipe", "pipe"],
      env: {
        ...process.env,
        DYLD_INSERT_LIBRARIES: join(build, "one-event.dylib"),
      },
    },
  );
  let out = "";
  let err = "";
  child.stdout.on("data", (chunk: Buffer) => (out += chunk.toString()));
  child.stderr.on("data", (chunk: Buffer) => (err += chunk.toString()));
  const code = await new Promise<number | null>((resolve) =>
    child.on("exit", (c) => resolve(c)),
  );
  expect({ code, err }).toEqual({ code: 0, err: "" });
  return JSON.parse(out);
}

describe.skipIf(process.platform !== "darwin")(
  "parcel-watcher-addon (kqueue)",
  () => {
    beforeAll(async () => {
      const ready = await ensureDep(parcelWatcherAddon, execContextForTests());
      watcher = createWrapper(
        createRequire(import.meta.url)(builtFile(ready)),
      ) as typeof parcel;
      // The backend holds its own kqueue and wake-up pipe while any
      // subscription is open: hold one of an empty dir throughout, so every
      // baseline includes them.
      warm = await watcher.subscribe(tempDir("warm"), () => undefined, KQUEUE);
    }, 15 * 60_000);
    afterAll(async () => {
      await warm.unsubscribe();
      for (const d of dirs) rmSync(d, { recursive: true, force: true });
    });

    test("a followed file deleted or renamed closes its descriptor", async () => {
      const dir = tempDir("follow");
      const names = Array.from({ length: N }, (_, i) => `f${i}.jsonl`);
      for (const n of names) writeFileSync(join(dir, n), "x\n");

      const base = openFds();
      // The engine's `writesWhileOpen` shape: only the named files.
      const { sub, events } = await subscribe(dir, {
        ignore: [onlyNames(names)],
      });
      // One per named file, plus the directory's.
      await expectHeld(base, N + 1);

      appendFileSync(join(dir, names[0]!), "y\n");
      await until(
        () => events.some((e) => e.type === "update"),
        5_000,
        "a write to a followed file",
      );

      for (const [i, n] of names.entries()) {
        if (i % 2) unlinkSync(join(dir, n));
        else renameSync(join(dir, n), join(dir, `${n}.old`));
      }
      await until(
        () => events.filter((e) => e.type === "delete").length === N,
        5_000,
        "every followed file reported gone",
      );
      // Only the directory's descriptor is left.
      await expectHeld(base, 1);

      // The names come back: followed again, one descriptor each.
      for (const n of names) writeFileSync(join(dir, n), "z\n");
      await until(
        () => events.filter((e) => e.type === "create").length === N,
        5_000,
        "every recreated file heard",
      );
      await expectHeld(base, N + 1);

      await sub.unsubscribe();
      await expectHeld(base, 0);
      expect(watchErrors).toEqual([]);
    });

    test("a watched directory renamed away or deleted closes its entries' descriptors", async () => {
      const dir = tempDir("tree");
      for (const s of ["moved", "removed"]) {
        mkdirSync(join(dir, s));
        for (let i = 0; i < 10; i++) writeFileSync(join(dir, s, `f${i}`), "x");
      }
      const away = join(tempDir("away"), "moved");

      const base = openFds();
      const { sub } = await subscribe(dir);
      // The root, two directories, twenty files.
      await expectHeld(base, 23);

      renameSync(join(dir, "moved"), away);
      rmSync(join(dir, "removed"), { recursive: true });
      await expectHeld(base, 1);

      await sub.unsubscribe();
      await expectHeld(base, 0);
      expect(watchErrors).toEqual([]);
    });

    test("a removed directory's entries are reported deleted, and one recreated is watched afresh", async () => {
      const dir = tempDir("events");
      mkdirSync(join(dir, "s"));
      for (let i = 0; i < 5; i++) writeFileSync(join(dir, "s", `f${i}`), "x");

      const base = openFds();
      const { sub, events } = await subscribe(dir);
      const seen = (type: string, rel: string): boolean =>
        events.some((e) => e.type === type && e.path === join(dir, rel));

      rmSync(join(dir, "s"), { recursive: true });
      const gone = ["s", ...Array.from({ length: 5 }, (_, i) => `s/f${i}`)];
      await until(
        () => gone.every((rel) => seen("delete", rel)),
        5_000,
        "the directory and each of its entries reported deleted",
      );
      await expectHeld(base, 1);

      mkdirSync(join(dir, "s"));
      await until(() => seen("create", "s"), 5_000, "the directory recreated");
      writeFileSync(join(dir, "s", "g"), "y");
      await until(() => seen("create", "s/g"), 5_000, "a file in it created");
      appendFileSync(join(dir, "s", "g"), "z");
      await until(() => seen("update", "s/g"), 5_000, "a write to it heard");
      await expectHeld(base, 3);

      await sub.unsubscribe();
      await expectHeld(base, 0);
      expect(watchErrors).toEqual([]);
    });

    test("an entry kqueue cannot watch (socket, FIFO) is listed with no descriptor, at open and when created; a dangling symlink is held as the link", async () => {
      const dir = tempDir("kinds");
      // A socket file left by another process (bound, never unlinked), so no
      // listening descriptor of this one is counted.
      const bindSocket = (path: string): void => {
        execFileSync(process.execPath, [
          "-e",
          `require("node:net").createServer().listen(${JSON.stringify(path)}, () => process.exit(0))`,
        ]);
      };
      bindSocket(join(dir, "a.sock"));
      execFileSync("mkfifo", [join(dir, "a.fifo")]);
      symlinkSync(join(dir, "nowhere"), join(dir, "a.dangling"));
      writeFileSync(join(dir, "f"), "x");

      const base = openFds();
      // Upstream (and the patch before it) opened every entry: the socket
      // failed the whole subscribe ("Operation not supported on socket").
      const { sub, events } = await subscribe(dir);
      const seen = (type: string, rel: string): boolean =>
        events.some((e) => e.type === type && e.path === join(dir, rel));
      // The dir, `f` and the dangling link: an entry is opened as the link
      // (O_SYMLINK), so a link to nothing is watched like any other.
      await expectHeld(base, 3);

      // Created while watched, in one diff with a file: the file after them is
      // still created and watched (a failed entry used to end the diff).
      bindSocket(join(dir, "b.sock"));
      execFileSync("mkfifo", [join(dir, "b.fifo")]);
      writeFileSync(join(dir, "g"), "y");
      await until(
        () => ["b.sock", "b.fifo", "g"].every((rel) => seen("create", rel)),
        5_000,
        "the socket, the FIFO and the file created",
      );
      appendFileSync(join(dir, "g"), "z");
      await until(
        () => seen("update", "g"),
        5_000,
        "a write to the file heard",
      );
      await expectHeld(base, 4);

      for (const name of [
        "a.sock",
        "b.sock",
        "a.fifo",
        "b.fifo",
        "a.dangling",
      ]) {
        rmSync(join(dir, name), { force: true });
      }
      await until(
        () =>
          ["a.sock", "b.sock", "a.fifo", "b.fifo", "a.dangling"].every((rel) =>
            seen("delete", rel),
          ),
        5_000,
        "each of them reported deleted",
      );

      await sub.unsubscribe();
      await expectHeld(base, 0);
      expect(watchErrors).toEqual([]);
    }, 30_000);

    test("a depth-1 watch hears its entries only, and is not the same watcher as an unlimited one of the dir", async () => {
      const dir = tempDir("depth");
      mkdirSync(join(dir, "s"));
      for (let i = 0; i < 50; i++) writeFileSync(join(dir, "s", `f${i}`), "x");
      writeFileSync(join(dir, "a"), "x");

      const base = openFds();
      // The engine's kqueue children watch (`KQUEUE_CHILDREN_DEPTH`).
      const shallow = await subscribe(dir, { depth: 1 } as parcel.Options);
      // The dir and `a`: the entry folder `s` is its parent's to hear, never
      // opened (report-1797821961-pwxk0f).
      await expectHeld(base, 2);
      const deep = await subscribe(dir);
      const seen = (w: { events: parcel.Event[] }, type: string, rel: string) =>
        w.events.some((e) => e.type === type && e.path === join(dir, rel));

      writeFileSync(join(dir, "s", "g"), "y");
      await until(
        () => seen(deep, "create", "s/g"),
        5_000,
        "the unlimited watch hears s/g",
      );
      writeFileSync(join(dir, "b"), "y");
      appendFileSync(join(dir, "a"), "z");
      await until(
        () => seen(shallow, "create", "b") && seen(shallow, "update", "a"),
        5_000,
        "the depth-1 watch hears its entries",
      );
      rmSync(join(dir, "s"), { recursive: true });
      await until(
        () => seen(shallow, "delete", "s"),
        5_000,
        "an entry folder going",
      );
      expect(
        shallow.events.filter((e) => e.path.startsWith(join(dir, "s/"))),
      ).toEqual([]);

      await shallow.sub.unsubscribe();
      await deep.sub.unsubscribe();
      await expectHeld(base, 0);

      // A depth that is not a positive integer is refused before anything is
      // watched (not a no-limit watch left with no handle to close it).
      await expect(
        subscribe(dir, { depth: 1.5 } as parcel.Options),
      ).rejects.toThrow("depth must be a positive integer");
      await expectHeld(base, 0);
      expect(watchErrors).toEqual([]);
    });

    test("a depth-1 watch hears an entry folder replaced, removed or made again, with no descriptor on it", async () => {
      const dir = tempDir("depth-replaced");
      const at = (rel: string): string => join(dir, rel);
      for (const name of ["swap", "again", "tofile", "still"])
        mkdirSync(at(name));
      const outside = tempDir("depth-outside");
      mkdirSync(join(outside, "new"));

      const base = openFds();
      const w = await subscribe(dir, { depth: 1 } as parcel.Options);
      await expectHeld(base, 1);
      const heard = (rel: string): boolean =>
        w.events.some((e) => e.path === at(rel));

      // Each swap is made in one go, so a diff can meet only its result: the
      // same name, another inode.
      for (let round = 0; round < 20; round++) {
        w.events.length = 0;
        mkdirSync(join(outside, `next${round}`));
        renameSync(at("swap"), join(outside, `old${round}`));
        renameSync(join(outside, `next${round}`), at("swap"));
        rmSync(at("again"), { recursive: true });
        mkdirSync(at("again"));
        await until(
          () => heard("swap") && heard("again"),
          5_000,
          `round ${round}: a folder swapped and one made again`,
        );
        expect(heard("still")).toBe(false);
      }

      // A file in a folder's place is watched like any other file.
      rmSync(at("tofile"), { recursive: true });
      writeFileSync(at("tofile"), "x");
      await until(() => heard("tofile"), 5_000, "a file in its place");
      await expectHeld(base, 2);
      w.events.length = 0;
      appendFileSync(at("tofile"), "y");
      await until(() => heard("tofile"), 5_000, "a write to that file");

      // A folder made while watched takes no descriptor either.
      mkdirSync(at("late"));
      await until(() => heard("late"), 5_000, "a folder created");
      await expectHeld(base, 2);
      w.events.length = 0;
      rmSync(at("late"), { recursive: true });
      await until(
        () =>
          w.events.some((e) => e.type === "delete" && e.path === at("late")),
        5_000,
        "that folder going",
      );

      await w.sub.unsubscribe();
      await expectHeld(base, 0);
      expect(watchErrors).toEqual([]);
    }, 60_000);

    test("a path two nested watches both hold closes both descriptors", async () => {
      const dir = tempDir("nested");
      const inner = join(dir, "inner");
      mkdirSync(inner);
      for (let i = 0; i < 10; i++) writeFileSync(join(inner, `f${i}`), "x");

      const base = openFds();
      // Two trees: the outer holds root + inner + ten files, the inner its
      // own inner + ten files.
      const outer = await subscribe(dir);
      const nested = await subscribe(inner);
      await expectHeld(base, 23);

      for (let i = 0; i < 10; i++) unlinkSync(join(inner, `f${i}`));
      await expectHeld(base, 3);

      await nested.sub.unsubscribe();
      await outer.sub.unsubscribe();
      await expectHeld(base, 0);
      expect(watchErrors).toEqual([]);
    });
    test("a folder removed from an outer watch leaves the watches rooted below it whole", async () => {
      // A removal erased every subscription of each path it removed — those
      // of a separate watch rooted there included, whose tree is not the
      // remover's. Renaming an ancestor away is heard by the outer watch
      // alone (the inner roots' own vnodes stay), so it is deterministic:
      // the inner watches lost every subscription, their descriptors stayed
      // open past their unsubscribe, and a later delete of their root
      // found no subscription to report to.
      const dir = tempDir("rooted");
      const mid = join(dir, "parent", "mid");
      const deep = join(mid, "deep");
      mkdirSync(deep, { recursive: true });
      for (let i = 0; i < 5; i++) writeFileSync(join(deep, `f${i}`), "x");
      const away = join(tempDir("rooted-away"), "parent");

      const base = openFds();
      // The outer: root, parent, mid, deep, five files.
      const outer = await subscribe(dir);
      // Rooted at mid (mid, deep, five files) and at deep (deep, five files).
      const atMid = await subscribe(mid);
      const atDeep = await subscribe(deep);
      await expectHeld(base, 9 + 7 + 6);

      renameSync(join(dir, "parent"), away);
      await until(
        () => outer.events.some((e) => e.type === "delete" && e.path === deep),
        5_000,
        "the outer watch hearing the folder and its entries gone",
      );
      // The outer holds its root; the inner watches are untouched.
      await expectHeld(base, 1 + 7 + 6);

      await atDeep.sub.unsubscribe();
      await expectHeld(base, 1 + 7);

      // The path comes back as other folders, which the outer watch follows
      // while the watch rooted at mid still watches the folder moved away.
      const seenByOuter = (type: string, path: string): boolean =>
        outer.events.some((e) => e.type === type && e.path === path);
      mkdirSync(join(dir, "parent"));
      await until(
        () => seenByOuter("create", join(dir, "parent")),
        5_000,
        "parent recreated",
      );
      mkdirSync(mid);
      await until(() => seenByOuter("create", mid), 5_000, "mid recreated");
      await expectHeld(base, 3 + 7);
      const outerDeletes = (): number =>
        outer.events.filter((e) => e.type === "delete").length;
      const deletesBefore = outerDeletes();

      // The watch rooted at mid hears its own root go, by the path it was
      // opened with; the outer watch's folder at that path is not touched.
      rmSync(away, { recursive: true });
      await until(
        () => atMid.events.some((e) => e.type === "delete" && e.path === mid),
        5_000,
        "the watch rooted at mid hearing its root deleted",
      );
      await expectHeld(base, 3);
      expect(outerDeletes()).toBe(deletesBefore);
      writeFileSync(join(mid, "new"), "x");
      await until(
        () => seenByOuter("create", join(mid, "new")),
        5_000,
        "the outer watch still following the recreated mid",
      );
      await expectHeld(base, 4);

      await atMid.sub.unsubscribe();
      await outer.sub.unsubscribe();
      await expectHeld(base, 0);
      expect(watchErrors).toEqual([]);
    }, 30_000);

    test("a subscribe that fails holds nothing, and the next one of the directory opens", async () => {
      // Upstream left the subscriptions it had made before the failure in the
      // backend — their descriptors, and the directory's cached listing, held
      // for the life of the process; every later subscription of the directory
      // reused that listing, met an entry its own ignore excludes and failed
      // with whatever errno the thread last held. The failure here is the
      // process's descriptor limit (EMFILE) partway through 200 files — in a
      // child, whose limit is lowered alone; every kind of entry kqueue cannot
      // watch is listed instead of failing the subscribe (test above).
      const ready = await ensureDep(parcelWatcherAddon, execContextForTests());
      const warmDir = tempDir("rollback-warm");
      const dir = tempDir("rollback");
      const names = Array.from({ length: 200 }, (_, i) => `f${i}.log`);
      for (const n of names) writeFileSync(join(dir, n), "x\n");
      const other = Array.from({ length: 5 }, (_, i) => `g${i}.log`);
      for (const n of other) writeFileSync(join(dir, n), "x\n");
      const script = `
        const [wrapperPath, addonPath, warmDir, dir, followed, ignore] = process.argv.slice(-6);
        const { appendFileSync, readdirSync } = require("node:fs");
        const { join } = require("node:path");
        const addon = require(wrapperPath).createWrapper(require(addonPath));
        const fds = () => readdirSync("/dev/fd").length;
        // The backend's own kqueue and pipe, in the baseline.
        const warm = await addon.subscribe(warmDir, () => {}, { backend: "kqueue" });
        const base = fds();
        const failed = await addon.subscribe(dir, () => {}, { backend: "kqueue" }).then(
          () => "resolved",
          (err) => err.message,
        );
        const heldAfterFailure = fds() - base;
        const events = [];
        const sub = await addon.subscribe(dir, (err, batch) => {
          if (err) throw err;
          events.push(...batch);
        }, { backend: "kqueue", ignore: [new RegExp(ignore)] });
        const heldByNext = fds() - base;
        appendFileSync(join(dir, followed), "y");
        const start = Date.now();
        while (!events.some((e) => e.path === join(dir, followed)) && Date.now() - start < 5000) {
          await new Promise((r) => setTimeout(r, 20));
        }
        const heard = events.some((e) => e.path === join(dir, followed));
        await sub.unsubscribe();
        const heldAtEnd = fds() - base;
        await warm.unsubscribe();
        console.log(JSON.stringify({ failed, heldAfterFailure, heldByNext, heard, heldAtEnd }));
        process.exit(0);`;
      const child = spawn(
        "/bin/sh",
        [
          "-c",
          // Room for bun and the 5 followed files, none for the 200: set
          // above what the child inherits (a test runner holds many).
          'ulimit -n $(( $(ls /dev/fd | wc -l) + 80 )) && exec "$0" -e "$1" "$2" "$3" "$4" "$5" "$6" "$7"',
          process.execPath,
          script,
          createRequire(import.meta.url).resolve("@parcel/watcher/wrapper"),
          builtFile(ready),
          warmDir,
          dir,
          other[0]!,
          onlyNames(other).source,
        ],
        { stdio: ["ignore", "pipe", "pipe"] },
      );
      let out = "";
      let err = "";
      child.stdout.on("data", (chunk: Buffer) => (out += chunk.toString()));
      child.stderr.on("data", (chunk: Buffer) => (err += chunk.toString()));
      const code = await new Promise<number | null>((resolve) =>
        child.on("exit", (c) => resolve(c)),
      );
      expect({ code, err }).toEqual({ code: 0, err: "" });
      const result = JSON.parse(out) as Record<string, unknown>;
      expect(result.failed).toMatch(/Too many open files/);
      expect(result).toMatchObject({
        heldAfterFailure: 0,
        heldByNext: other.length + 1,
        heard: true,
        heldAtEnd: 0,
      });
    }, 60_000);

    test("a subscribe whose stat is slow never holds another watcher's delivery", async () => {
      // Every kqueue watcher of a process shares one backend thread, which
      // handles each batch under the backend's lock. A subscribe used to read
      // its tree and open its entries under that lock, so one slow stat (cold
      // metadata during a host I/O stall) deafened every other watcher for
      // as long (report-1795610730-j1bceo). Here, in a child, every stat and
      // open of a path naming SLOWFS takes 1 s (an interposed libc): the
      // subscribe of a folder holding one takes ~3 s, and a watcher of
      // another folder written every 10 ms must keep hearing it.
      const slow = tempDir("slow-fs-slow");
      writeFileSync(join(slow, "SLOWFS"), "x");
      const result = (await runSlowFs(
        slow,
        `
        const start = performance.now();
        const sub = await addon.subscribe(slow, () => {}, { backend: "kqueue" });
        const subscribeMs = performance.now() - start;
        await new Promise((r) => setTimeout(r, 200));
        await sub.unsubscribe();
        return { subscribeMs };`,
      )) as { subscribeMs: number; maxLag: number };
      // The interposer took: the subscribe met its slow calls.
      expect(result.subscribeMs).toBeGreaterThan(2_000);
      // Before: the probe heard nothing for the whole subscribe (~3 s).
      expect(result.maxLag).toBeLessThan(1_000);
    }, 60_000);

    test("a folder diff whose stat is slow never holds another watcher's delivery", async () => {
      // The backend thread that delivers every kqueue watcher's batches used
      // to list a written folder itself — off the lock, but on that thread —
      // so a diff meeting cold metadata deafened every watcher of the
      // process as long (report-1795610730-j1bceo, during host I/O stalls).
      // Here a file naming SLOWFS is created in a watched folder: its diff
      // stats and opens it, ~3 s of calls (1 s each, an interposed libc),
      // while a watcher of another folder written every 10 ms must keep
      // hearing it. A file created in the slow folder while its diff is being
      // listed is heard by the diff after it.
      const slow = tempDir("slow-diff-slow");
      const staging = tempDir("slow-diff-staging");
      const result = (await runSlowFs(
        slow,
        `
        const staging = ${JSON.stringify(staging)};
        const heard = [];
        const sub = await addon.subscribe(slow, (err, events) => {
          if (err) throw err;
          for (const e of events) heard.push({ type: e.type, name: e.path.slice(slow.length + 1), at: performance.now() });
        }, { backend: "kqueue" });
        // Renamed in: the child's own open of a SLOWFS path would stall its
        // JS thread, and with it the probe.
        writeFileSync(join(staging, "slow.log"), "x");
        const start = performance.now();
        renameSync(join(staging, "slow.log"), join(slow, "SLOWFS.log"));
        await new Promise((r) => setTimeout(r, 300));
        writeFileSync(join(slow, "late.log"), "x");
        const deadline = performance.now() + 15000;
        while (heard.filter((h) => h.type === "create").length < 2 && performance.now() < deadline) {
          await new Promise((r) => setTimeout(r, 20));
        }
        const slowAt = heard.find((h) => h.name === "SLOWFS.log");
        await sub.unsubscribe();
        return { heard: heard.map((h) => h.type + " " + h.name).sort(), diffMs: slowAt ? slowAt.at - start : null };`,
      )) as { heard: string[]; diffMs: number | null; maxLag: number };
      expect(result.heard).toEqual(
        ["create SLOWFS.log", "create late.log"].sort(),
      );
      // The interposer took: the diff met its slow calls.
      expect(result.diffMs).toBeGreaterThan(2_000);
      // Before: the probe heard nothing for the whole diff (~3 s).
      expect(result.maxLag).toBeLessThan(1_000);
    }, 60_000);

    test("a folder diff that cannot watch a created entry reports every create and the loss", async () => {
      // Upstream's diff stopped at the first entry it could not watch and
      // start() ignored its answer: the rest of the diff (other creates,
      // every delete) went unreported, with no error, until the folder
      // changed again. The failure here is EMFILE once the diff has its
      // folder open — in a child, whose descriptors are used up alone: every
      // descriptor but one is taken, the files are renamed in (no descriptor
      // needed), and the diff's dup takes the last, so each open fails.
      const ready = await ensureDep(parcelWatcherAddon, execContextForTests());
      const dir = tempDir("diff-fails");
      const staging = tempDir("diff-fails-staging");
      const names = ["a.log", "b.log", "c.log"];
      const script = `
        const [wrapperPath, addonPath, dir, staging, names] = process.argv.slice(-5);
        const { closeSync, openSync, renameSync, writeFileSync } = require("node:fs");
        const { join } = require("node:path");
        const addon = require(wrapperPath).createWrapper(require(addonPath));
        const events = [];
        const errors = [];
        const sub = await addon.subscribe(dir, (err, batch) => {
          if (err) errors.push(err.message);
          events.push(...batch);
        }, { backend: "kqueue" });
        const files = names.split(",");
        for (const n of files) writeFileSync(join(staging, n), "x");
        const fillers = [];
        while (true) {
          try { fillers.push(openSync("/dev/null", "r")); }
          catch (err) { if (err.code === "EMFILE") break; throw err; }
        }
        closeSync(fillers.pop());
        for (const n of files) renameSync(join(staging, n), join(dir, n));
        const start = Date.now();
        while (errors.length === 0 && Date.now() - start < 5000) {
          await new Promise((r) => setTimeout(r, 20));
        }
        await new Promise((r) => setTimeout(r, 300));
        for (const fd of fillers) closeSync(fd);
        await sub.unsubscribe();
        const created = [...new Set(events.filter((e) => e.type === "create").map((e) => e.path))].sort();
        console.log(JSON.stringify({ created, errors }));
        process.exit(0);`;
      const child = spawn(
        "/bin/sh",
        [
          "-c",
          'ulimit -n $(( $(ls /dev/fd | wc -l) + 80 )) && exec "$0" -e "$1" "$2" "$3" "$4" "$5" "$6"',
          process.execPath,
          script,
          createRequire(import.meta.url).resolve("@parcel/watcher/wrapper"),
          builtFile(ready),
          dir,
          staging,
          names.join(","),
        ],
        { stdio: ["ignore", "pipe", "pipe"] },
      );
      let out = "";
      let err = "";
      child.stdout.on("data", (chunk: Buffer) => (out += chunk.toString()));
      child.stderr.on("data", (chunk: Buffer) => (err += chunk.toString()));
      const code = await new Promise<number | null>((resolve) =>
        child.on("exit", (c) => resolve(c)),
      );
      expect({ code, err }).toEqual({ code: 0, err: "" });
      const result = JSON.parse(out) as { created: string[]; errors: string[] };
      expect(result.created).toEqual(names.map((n) => join(dir, n)));
      expect(result.errors.length).toBeGreaterThan(0);
      for (const message of result.errors)
        expect(message).toMatch(
          /^error diffing .*: watch .*: Too many open files$/,
        );
    }, 60_000);

    test("a folder diff that cannot even list reports the loss with no event", async () => {
      // Every descriptor taken, so the diff's dup fails before any entry is
      // read: the batch holds an error and no event. A watcher delivers its
      // own batches (no process-wide debounce), so an error-only batch must
      // go on its own — nothing else would carry it to `onLost`.
      const ready = await ensureDep(parcelWatcherAddon, execContextForTests());
      const dir = tempDir("diff-error-only");
      const staging = tempDir("diff-error-only-staging");
      const script = `
        const [wrapperPath, addonPath, dir, staging] = process.argv.slice(-4);
        const { closeSync, openSync, renameSync, writeFileSync } = require("node:fs");
        const { join } = require("node:path");
        const addon = require(wrapperPath).createWrapper(require(addonPath));
        const events = [];
        const errors = [];
        const sub = await addon.subscribe(dir, (err, batch) => {
          if (err) errors.push(err.message);
          events.push(...batch);
        }, { backend: "kqueue" });
        writeFileSync(join(staging, "a.log"), "x");
        const fillers = [];
        while (true) {
          try { fillers.push(openSync("/dev/null", "r")); }
          catch (err) { if (err.code === "EMFILE") break; throw err; }
        }
        renameSync(join(staging, "a.log"), join(dir, "a.log"));
        const start = Date.now();
        while (errors.length === 0 && Date.now() - start < 5000) {
          await new Promise((r) => setTimeout(r, 20));
        }
        for (const fd of fillers) closeSync(fd);
        await sub.unsubscribe();
        console.log(JSON.stringify({ events: events.length, errors }));
        process.exit(0);`;
      const child = spawn(
        "/bin/sh",
        [
          "-c",
          'ulimit -n $(( $(ls /dev/fd | wc -l) + 80 )) && exec "$0" -e "$1" "$2" "$3" "$4" "$5"',
          process.execPath,
          script,
          createRequire(import.meta.url).resolve("@parcel/watcher/wrapper"),
          builtFile(ready),
          dir,
          staging,
        ],
        { stdio: ["ignore", "pipe", "pipe"] },
      );
      let out = "";
      let err = "";
      child.stdout.on("data", (chunk: Buffer) => (out += chunk.toString()));
      child.stderr.on("data", (chunk: Buffer) => (err += chunk.toString()));
      const code = await new Promise<number | null>((resolve) =>
        child.on("exit", (c) => resolve(c)),
      );
      expect({ code, err }).toEqual({ code: 0, err: "" });
      const result = JSON.parse(out) as { events: number; errors: string[] };
      expect(result.events).toBe(0);
      expect(result.errors.length).toBeGreaterThan(0);
      for (const message of result.errors)
        expect(message).toMatch(/^error diffing .*: dup: Too many open files$/);
    }, 60_000);

    test("an entry gone between a folder's listing and its open is no loss", async () => {
      // The vanished-entry race is expected, not a failure: an entry created
      // and removed while its folder is diffed is skipped (its create and
      // removal cancel out), and the diff goes on — every lasting file heard,
      // no error reported.
      const dir = tempDir("vanish");
      const { sub, events } = await subscribe(dir);
      const churn = spawn(
        "/bin/sh",
        [
          "-c",
          `cd ${JSON.stringify(dir)} && i=0; while :; do i=$((i+1)); : > tmp-$i; mkdir d-$i; rm -f tmp-$i; rmdir d-$i; done`,
        ],
        { stdio: "ignore" },
      );
      const kept = Array.from({ length: 100 }, (_, i) => `keep-${i}.log`);
      try {
        for (const n of kept) {
          writeFileSync(join(dir, n), "x");
          await new Promise((resolve) => setTimeout(resolve, 5));
        }
        const heard = (): number =>
          new Set(
            events
              .filter((e) => e.type === "create" && e.path.includes("/keep-"))
              .map((e) => e.path),
          ).size;
        await until(() => heard() === kept.length, 10_000, "every kept file");
      } finally {
        churn.kill("SIGKILL");
      }
      await sub.unsubscribe();
      expect(watchErrors).toEqual([]);
    }, 60_000);

    test("subscriptions of one directory with different ignores each see exactly their own files", async () => {
      const dir = tempDir("shared");
      const a = ["a0.log", "a1.log"];
      const b = ["b0.log", "b1.log"];
      for (const n of [...a, ...b]) writeFileSync(join(dir, n), "x\n");

      const base = openFds();
      // Upstream shared one cached listing per directory between them, read
      // through the FIRST one's ignore: the second failed outright (`error
      // watching <dir>: Undefined error: 0`) or missed its files.
      const first = await subscribe(dir, { ignore: [onlyNames(a)] });
      const second = await subscribe(dir, { ignore: [onlyNames(b)] });
      await expectHeld(base, a.length + b.length + 2);

      for (const n of [...a, ...b]) appendFileSync(join(dir, n), "y\n");
      const paths = (events: parcel.Event[]): string[] =>
        [...new Set(events.map((e) => e.path))].sort();
      await until(
        () =>
          paths(first.events).length === a.length &&
          paths(second.events).length === b.length,
        5_000,
        "each subscription hearing its own files",
      );
      expect(paths(first.events)).toEqual(a.map((n) => join(dir, n)));
      expect(paths(second.events)).toEqual(b.map((n) => join(dir, n)));

      await first.sub.unsubscribe();
      await second.sub.unsubscribe();
      await expectHeld(base, 0);
      expect(watchErrors).toEqual([]);
    });

    test("every atomic rewrite of a followed file is heard, whichever batches its folder's write and its delete land in", async () => {
      // An atomic rewrite (write a sibling, rename it over the file) fires the
      // folder's NOTE_WRITE and the old file's NOTE_DELETE; kevent sometimes
      // hands them over in successive batches, the folder's first. The patch
      // before diffed the folder (the old file still in the tree: nothing new),
      // then the delete dropped the path, and the new file went unwatched and
      // unreported until another entry of the folder changed — main's 45 s
      // `git-watcher.refs` notice (2026-11-25). The split cannot be forced
      // from user space, so the watcher runs in a child whose `kevent` hands
      // over one event per call (ONE_EVENT_HARVEST_C): every rewrite's two
      // events then land in successive batches. With the rediff removed from
      // the patch this missed 20 of 20 rewrites on one folder (and 0 of 200
      // without the interposer); the fixed build misses none. It replaced a
      // stress run of 64 folders × 500 rewrites (~68k FSEvents a run, which
      // the patch before failed only 2–4 times in 32k).
      const result = (await runOneEventHarvest(`
        const folders = 4;
        const rewrites = 25;
        let missed = 0;
        const subs = [];
        await Promise.all(Array.from({ length: folders }, async (_, f) => {
          const dir = join(root, "rewrite-" + f);
          mkdirSync(dir);
          const file = join(dir, "main");
          writeFileSync(file, "0");
          const events = [];
          subs.push(await addon.subscribe(dir, (err, batch) => {
            if (err) throw err;
            events.push(...batch);
          }, { backend: "kqueue", ignore: [onlyNames(["main"])] }));
          for (let i = 0; i < rewrites; i++) {
            events.length = 0;
            writeFileSync(file + ".lock", String(i));
            renameSync(file + ".lock", file);
            const start = Date.now();
            let heard = false;
            // A miss waits for the folder's next change, so a generous bound
            // only keeps a loaded host from failing a fixed build.
            while (!heard && Date.now() - start < 2000) {
              heard = events.some((e) => e.path === file && e.type !== "delete");
              if (!heard) await new Promise((r) => setTimeout(r, 1));
            }
            if (heard) continue;
            missed += 1;
            // Make the folder change so the next round starts watched.
            writeFileSync(join(dir, "nudge"), "");
            unlinkSync(join(dir, "nudge"));
            await new Promise((r) => setTimeout(r, 20));
          }
        }));
        for (const sub of subs) await sub.unsubscribe();
        return { missed, total: folders * rewrites };`)) as {
        missed: number;
        total: number;
      };
      expect(result).toEqual({ missed: 0, total: 100 });
    }, 120_000);

    test("re-opening a follow while its directory keeps changing never fails", async () => {
      const dir = tempDir("churn");
      // The runs dir's size on main: every diff of it is a long readdir.
      for (let i = 0; i < 1_200; i++)
        writeFileSync(join(dir, `old-${i}.log`), "");
      const base = openFds();
      // The supervised runs dir under a burst of starts: other processes
      // create and delete entries the follow does not name while it is
      // re-opened over a changing set of names. Upstream's event thread diffed
      // the directory into the subscription's cached listing — unignored
      // entries included — while `subscribe` iterated it on another thread:
      // the open met an entry it ignores and failed with a stale errno
      // ("File exists", "No such file or directory", "Undefined error: 0").
      const writer = spawn(
        "/bin/sh",
        [
          "-c",
          `cd ${JSON.stringify(dir)} && i=0; while :; do i=$((i+1)); : > other-$i.log; rm -f other-$((i-40)).log; done`,
        ],
        { stdio: "ignore" },
      );
      try {
        for (let round = 0; round < 150; round++) {
          const names = Array.from(
            { length: 1 + (round % 7) },
            (_, i) => `run-${round}-${i}.log`,
          );
          for (const n of names) writeFileSync(join(dir, n), "x\n");
          const { sub } = await subscribe(dir, { ignore: [onlyNames(names)] });
          await sub.unsubscribe();
        }
      } finally {
        writer.kill("SIGKILL");
      }
      await expectHeld(base, 0);
      expect(watchErrors).toEqual([]);
    }, 60_000);

    test("a follow of a few names in a big folder hears its own files, and nothing of the entries it ignores", async () => {
      // The open and every folder diff list the folder and now stat only the
      // entries the follow wants: the ignored ones stay bare names in the tree
      // (the patch before stat'ed all ~1,800 of the runs dir's under the
      // backend's lock — seconds with cold metadata, report-1795610730-j1bceo).
      // What a stat would decide for an ignored entry must not leak: none is
      // reported, created, written or deleted, and the named files still are.
      const dir = tempDir("big");
      for (let i = 0; i < 2_000; i++)
        writeFileSync(join(dir, `old-${i}.log`), "");
      mkdirSync(join(dir, "old-folder"));
      writeFileSync(join(dir, "old-folder", "inside"), "");
      writeFileSync(join(dir, "run.log"), "x\n");

      const base = openFds();
      const { sub, events } = await subscribe(dir, {
        ignore: [onlyNames(["run.log", "run.exit"])],
      });
      // run.log and the folder: run.exit is not there yet.
      await expectHeld(base, 2);

      // A diff with the ignored entries not in the tree yet: they go in as names.
      writeFileSync(join(dir, "new-0.log"), "");
      appendFileSync(join(dir, "run.log"), "y\n");
      await until(
        () => events.some((e) => e.path === join(dir, "run.log")),
        5_000,
        "a write to the followed file",
      );
      // The next diffs find them there; ignored ones come and go unheard.
      rmSync(join(dir, "old-folder"), { recursive: true });
      for (let i = 0; i < 100; i++) unlinkSync(join(dir, `old-${i}.log`));
      writeFileSync(join(dir, "run.exit"), "0\n");
      await until(
        () =>
          events.some(
            (e) => e.type === "create" && e.path === join(dir, "run.exit"),
          ),
        5_000,
        "the second named file created",
      );
      await expectHeld(base, 3);
      appendFileSync(join(dir, "run.exit"), "1\n");
      unlinkSync(join(dir, "run.log"));
      await until(
        () =>
          events.some(
            (e) => e.type === "delete" && e.path === join(dir, "run.log"),
          ),
        5_000,
        "the followed file deleted",
      );
      const named = new Set(["run.log", "run.exit"].map((n) => join(dir, n)));
      expect(events.filter((e) => !named.has(e.path))).toEqual([]);

      await sub.unsubscribe();
      await expectHeld(base, 0);
      expect(watchErrors).toEqual([]);
    });

    test("beside upstream's prebuild in one process, a subscribe that fails rejects in either load order", async () => {
      // A test run that covers the engine and this file loads both: the
      // engine's `@parcel/watcher` (the prebuild, in a checkout `./equin
      // build` never linked) and the built file above. Built with default
      // visibility, the two exported the same weak C++ definitions and dyld
      // bound one image's async work to the other's `PromiseRunner::onExecute`:
      // the failed subscribe's rethrow found no handler and the process died
      // of SIGABRT. In a child, since that kills whoever runs it.
      const ready = await ensureDep(parcelWatcherAddon, execContextForTests());
      const prebuild = createRequire(
        createRequire(import.meta.url).resolve("@parcel/watcher/package.json"),
      ).resolve(`@parcel/watcher-darwin-${process.arch}`);
      const missing = join(tempDir("two-images"), "missing");
      const script = `
        const [first, second, dir] = process.argv.slice(-3);
        require(first);
        const addon = require(second);
        for (const backend of ["kqueue", "fs-events"]) {
          await addon.subscribe(dir, () => {}, { backend }).then(
            () => console.log(backend, "resolved"),
            () => console.log(backend, "rejected"),
          );
        }`;
      for (const [first, second] of [
        [prebuild, builtFile(ready)],
        [builtFile(ready), prebuild],
      ]) {
        const child = spawn(
          process.execPath,
          ["-e", script, first!, second!, missing],
          { stdio: ["ignore", "pipe", "pipe"] },
        );
        let out = "";
        let err = "";
        child.stdout.on("data", (chunk: Buffer) => (out += chunk.toString()));
        child.stderr.on("data", (chunk: Buffer) => (err += chunk.toString()));
        const exit = await new Promise<{
          code: number | null;
          signal: string | null;
        }>((resolve) =>
          child.on("exit", (code, signal) => resolve({ code, signal })),
        );
        expect({ exit, out, err }).toEqual({
          exit: { code: 0, signal: null },
          out: "kqueue rejected\nfs-events rejected\n",
          err: "",
        });
      }
    }, 60_000);
  },
);

describe.skipIf(process.platform !== "darwin")(
  "parcel-watcher-addon (FSEvents): a folder renamed in",
  () => {
    test(
      "is marked arrivedDir; a folder made in place and a file renamed in are not",
      async () => {
        const ready = await ensureDep(
          parcelWatcherAddon,
          execContextForTests(),
        );
        const fse = createWrapper(
          createRequire(import.meta.url)(builtFile(ready)),
        ) as typeof parcel;
        // FSEvents names real paths (`/private/var/…`).
        const dir = execFileSync("realpath", [tempDir("arrive")])
          .toString()
          .trim();
        const staged = tempDir("arrive-staged");
        writeFileSync(join(staged, "index.html"), "x");
        const events: parcel.Event[] = [];
        const sub = await fse.subscribe(
          dir,
          (err, batch) => {
            if (err) watchErrors.push(err);
            events.push(...batch);
          },
          { backend: "fs-events" as parcel.BackendType },
        );
        try {
          mkdirSync(join(dir, "made"));
          writeFileSync(join(dir, "made", "a.html"), "x");
          const loose = join(tempDir("arrive-loose"), "loose.html");
          writeFileSync(loose, "x");
          renameSync(loose, join(dir, "loose.html"));
          renameSync(staged, join(dir, "arrived"));
          const at = (name: string) =>
            events.filter((e) => e.path === join(dir, name));
          await until(
            () =>
              at("arrived").length > 0 &&
              at("made").length > 0 &&
              at("loose.html").length > 0,
            10_000,
            "the three entries' events",
          );
          expect(at("arrived").some((e) => e.arrivedDir === true)).toBe(true);
          expect(at("made").some((e) => e.arrivedDir === true)).toBe(false);
          expect(at("loose.html").some((e) => e.arrivedDir === true)).toBe(
            false,
          );
          // What it held is never named: the reason for the mark.
          expect(
            events.some((e) => e.path === join(dir, "arrived", "index.html")),
          ).toBe(false);
        } finally {
          await sub.unsubscribe();
        }
        expect(watchErrors).toEqual([]);
      },
      15 * 60_000,
    );
  },
);

/**
 * A libc interposer (DYLD_INSERT_LIBRARIES) for the two EINTRs an open meets.
 * TCCSIM: waits 1.1 s, then fails EINTR — as macOS fails the open of a
 * privacy-protected folder (~/Desktop, ~/Documents, ~/.Trash…) whose consent
 * check tccd did not answer (after ~5 s; no signal involved, and a retry
 * waits and fails the same). ONCESIG: the first open fails EINTR at once, as
 * a signal interrupting it does; later ones go through. ALWAYSSIG: every open
 * fails EINTR at once.
 */
const OPEN_EINTR_C = `
#include <errno.h>
#include <fcntl.h>
#include <stdarg.h>
#include <string.h>
#include <unistd.h>
#define INTERPOSE(r, f) __attribute__((used)) static struct { const void *r; const void *f; } interpose_##f \\
  __attribute__((section("__DATA,__interpose"))) = { (const void *)&r, (const void *)&f };
static int interrupted_once = 0;
static int eintr_open(const char *p, int flags, ...) {
  int mode = 0;
  if (flags & O_CREAT) { va_list a; va_start(a, flags); mode = va_arg(a, int); va_end(a); }
  if (p && strstr(p, "TCCSIM")) { usleep(1100000); errno = EINTR; return -1; }
  if (p && strstr(p, "ALWAYSSIG")) { errno = EINTR; return -1; }
  if (p && strstr(p, "ONCESIG") && !interrupted_once) { interrupted_once = 1; errno = EINTR; return -1; }
  return open(p, flags, mode);
}
INTERPOSE(eintr_open, open)
`;

describe.skipIf(process.platform !== "darwin")(
  "parcel-watcher-addon (kqueue): an open interrupted (EINTR)",
  () => {
    test(
      "after a consent wait is a protected entry, listed unwatched; a signal's is retried, then a failure",
      async () => {
        // crash-1778578729737-j7mmbv: the children watch of `~` opens each of
        // its entries, and while tccd did not answer, ~/Desktop's open failed
        // EINTR — "error watching /Users/<me>: Interrupted system call" —
        // and the whole watch with it. In a child whose libc fails opens as
        // OPEN_EINTR_C does: a watch of the folder holding a protected entry
        // opens without waiting on the protected folders (never opened:
        // report-1797821961-pwxk0f, 5 of them cost ~25 s), hears its other
        // entries and the protected ones coming and going; an entry whose open a signal interrupted once is watched (a
        // write to it heard); a watch of the protected folder itself fails,
        // naming privacy protection; one meeting a signal on every try fails,
        // naming no privacy protection.
        const ready = await ensureDep(
          parcelWatcherAddon,
          execContextForTests(),
        );
        const build = tempDir("eintr-lib");
        writeFileSync(join(build, "eintr.c"), OPEN_EINTR_C);
        execFileSync("cc", [
          "-dynamiclib",
          "-o",
          join(build, "eintr.dylib"),
          join(build, "eintr.c"),
        ]);
        const home = tempDir("eintr-home");
        for (const name of ["Desktop", "Movies", "Music"])
          mkdirSync(join(home, `TCCSIM-${name}`));
        // A protected entry that is no folder is still opened, and waited for.
        const file = tempDir("eintr-file");
        writeFileSync(join(file, "TCCSIM.db"), "x");
        writeFileSync(join(home, "plain.txt"), "x");
        writeFileSync(join(home, "ONCESIG.log"), "x");
        const noisy = tempDir("eintr-noisy");
        writeFileSync(join(noisy, "ALWAYSSIG.log"), "x");
        const script = `
          const [wrapperPath, addonPath, home, noisy, file] = process.argv.slice(-5);
          const { appendFileSync, mkdirSync, rmSync, writeFileSync } = require("node:fs");
          const { join } = require("node:path");
          const addon = require(wrapperPath).createWrapper(require(addonPath));
          const errors = [];
          const events = [];
          const until = async (seen) => {
            for (let i = 0; i < 500 && !seen(); i++) await new Promise((r) => setTimeout(r, 10));
            return seen();
          };
          const opts = { backend: "kqueue", depth: 1 };
          const failureOf = async (dir) => {
            try {
              const own = await addon.subscribe(dir, () => {}, opts);
              await own.unsubscribe();
              return null;
            } catch (err) {
              return err.message;
            }
          };
          const asked = performance.now();
          const sub = await addon.subscribe(home, (err, batch) => {
            if (err) errors.push(err.message);
            events.push(...batch);
          }, opts);
          const subscribeMs = performance.now() - asked;
          const named = (name, type) => events.some((e) => e.path === join(home, name) && e.type === type);
          writeFileSync(join(home, "plain.txt"), "y");
          const heardWrite = await until(() => named("plain.txt", "update"));
          appendFileSync(join(home, "ONCESIG.log"), "y");
          const heardInterruptedOnce = await until(() => named("ONCESIG.log", "update"));
          mkdirSync(join(home, "TCCSIM-Documents"));
          const heardNew = await until(() => named("TCCSIM-Documents", "create"));
          rmSync(join(home, "TCCSIM-Desktop"), { recursive: true });
          const heardGone = await until(() => named("TCCSIM-Desktop", "delete"));
          await sub.unsubscribe();
          const rootFailure = await failureOf(join(home, "TCCSIM-Documents"));
          const signalFailure = await failureOf(noisy);
          const fileFailure = await failureOf(file);
          console.log(JSON.stringify({ subscribeMs, fileFailure, heardWrite, heardInterruptedOnce, heardNew, heardGone, errors, rootFailure, signalFailure }));
          process.exit(0);`;
        const child = spawn(
          process.execPath,
          [
            "-e",
            script,
            createRequire(import.meta.url).resolve("@parcel/watcher/wrapper"),
            builtFile(ready),
            home,
            noisy,
            file,
          ],
          {
            stdio: ["ignore", "pipe", "pipe"],
            env: {
              ...process.env,
              DYLD_INSERT_LIBRARIES: join(build, "eintr.dylib"),
            },
          },
        );
        let out = "";
        let err = "";
        child.stdout.on("data", (chunk: Buffer) => (out += chunk.toString()));
        child.stderr.on("data", (chunk: Buffer) => (err += chunk.toString()));
        const code = await new Promise<number | null>((resolve) =>
          child.on("exit", (c) => resolve(c)),
        );
        expect({ code, err }).toEqual({ code: 0, err: "" });
        const result = JSON.parse(out) as {
          subscribeMs: number;
          rootFailure: string | null;
          signalFailure: string | null;
        };
        // Before: the subscribe of home threw "error watching <home>:
        // Interrupted system call" (the protected entry, and the signal).
        expect(result).toMatchObject({
          heardWrite: true,
          heardInterruptedOnce: true,
          heardNew: true,
          heardGone: true,
          errors: [],
          fileFailure: null,
        });
        // One wait alone is 1,100 ms; three folders opened cost 3,300.
        expect(result.subscribeMs).toBeLessThan(1_000);
        expect(result.rootFailure).toContain(
          "Interrupted system call (macOS privacy protection",
        );
        expect(result.signalFailure).toContain("Interrupted system call");
        expect(result.signalFailure).not.toContain("privacy protection");
      },
      15 * 60_000,
    );
  },
);
