import { describe, expect, test } from "bun:test";
import type {
  DirWatchRequest,
  FileChangeEvent,
} from "@plugins/infra/plugins/file-watcher/server";
import {
  classifyCommonDirEvent,
  classifyGitDirEvent,
  classifyRootEvent,
  classifyStateDirEvent,
  configAsRead,
  createCheckoutWatchHub,
  GIT_SEQUENCE_QUIET_MS,
  GIT_WRITE_HOLD_MAX_MS,
  isGitWriteProgress,
  refAt,
  type CheckoutBranch,
  type CheckoutChange,
  type CheckoutRefs,
  type GitWriteProbe,
  type HoldClock,
} from "./hub";

const ev = (path: string): FileChangeEvent => ({ type: "update", path });

describe("classifyRootEvent", () => {
  test("a working-tree file is a worktree change", () => {
    expect(classifyRootEvent("/r", ev("/r/src/a.ts"))?.area).toBe("worktree");
  });
  test("HEAD, the index and refs under .git are git changes", () => {
    for (const p of [
      "/r/.git/HEAD",
      "/r/.git/index",
      "/r/.git/refs/heads/main",
    ]) {
      expect(classifyRootEvent("/r", ev(p))?.area).toBe("git");
    }
  });
  test("objects, reflogs, other worktrees' git dirs and node_modules are noise", () => {
    for (const p of [
      "/r/.git/objects/ab/cd",
      "/r/.git/logs/HEAD",
      "/r/.git/worktrees/other/index",
      "/r/node_modules/x/index.js",
      "/r/pkg/node_modules/y",
    ]) {
      expect(classifyRootEvent("/r", ev(p))).toBeNull();
    }
  });
  test("a path outside the root is not this checkout's", () => {
    expect(classifyRootEvent("/r", ev("/rr/a"))).toBeNull();
  });
  test("git-dir writes no reader reads are not changes: other commands' pseudo-refs, lock files, scratch copies", () => {
    // Measured on the main checkout: each of these re-ran every reader for an
    // answer equal to the last.
    for (const p of [
      "/r/.git/FETCH_HEAD",
      "/r/.git/ORIG_HEAD",
      "/r/.git/AUTO_MERGE.lock",
      "/r/.git/packed-refs.lock",
      "/r/.git/config.lock",
      "/r/.git/index.lock",
      "/r/.git/HEAD.lock",
      "/r/.git/refs/heads/main.lock",
      "/r/.git/index.refresh-123-abcd",
      "/r/.git/COMMIT_EDITMSG",
      "/r/.git/hooks/pre-push",
    ]) {
      expect(classifyRootEvent("/r", ev(p))).toBeNull();
    }
    for (const p of [
      "/r/.git/config",
      "/r/.git/packed-refs",
      "/r/.git/shallow",
      "/r/.git/info/exclude",
      "/r/.git/config.worktree",
    ]) {
      expect(classifyRootEvent("/r", ev(p))?.area).toBe("git");
    }
  });
});

describe("classifyGitDirEvent", () => {
  test("a linked worktree's own HEAD / index are git changes; its reflog is noise", () => {
    const gd = "/main/.git/worktrees/wt";
    expect(classifyGitDirEvent(gd, ev(`${gd}/HEAD`))?.area).toBe("git");
    expect(classifyGitDirEvent(gd, ev(`${gd}/index`))?.area).toBe("git");
    expect(classifyGitDirEvent(gd, ev(`${gd}/logs/HEAD`))).toBeNull();
    for (const p of ["index.lock", "HEAD.lock", "ORIG_HEAD", "FETCH_HEAD"]) {
      expect(classifyGitDirEvent(gd, ev(`${gd}/${p}`))).toBeNull();
    }
  });
  test("the fsmonitor daemon's socket and cookies are noise (every read writes a cookie)", () => {
    const gd = "/main/.git/worktrees/wt";
    expect(
      classifyGitDirEvent(gd, ev(`${gd}/fsmonitor--daemon/cookies/123-0`)),
    ).toBeNull();
    expect(
      classifyGitDirEvent(gd, ev(`${gd}/fsmonitor--daemon.ipc`)),
    ).toBeNull();
    expect(
      classifyRootEvent("/r", ev("/r/.git/fsmonitor--daemon/cookies/1-2")),
    ).toBeNull();
  });
});

/** Fake dir watches: each acquire recorded, emitting by dir on demand. */
function fakeDirs() {
  const live = new Map<string, DirWatchRequest["onChange"]>();
  const losers = new Map<string, DirWatchRequest["onLost"]>();
  const acquired: string[] = [];
  const released: string[] = [];
  const acquireDirWatch = async (req: DirWatchRequest) => {
    if (req.dir.includes("missing")) throw new Error(`ENOENT ${req.dir}`);
    acquired.push(req.dir);
    live.set(req.dir, req.onChange);
    losers.set(req.dir, req.onLost);
    return () => {
      released.push(req.dir);
      live.delete(req.dir);
    };
  };
  // The hub's own listeners are synchronous: the dir watch hears no promise.
  const emit = (dir: string, ...paths: string[]) =>
    void live.get(dir)!(paths.map(ev));
  const lose = (dir: string) => {
    const onLost = losers.get(dir);
    if (onLost === undefined) throw new Error(`no onLost on ${dir}`);
    onLost(new Error("overflow"));
  };
  return { acquireDirWatch, acquired, released, emit, lose };
}

describe("classifyCommonDirEvent", () => {
  test("of a common dir's own entries, only what git status reads there is a change", () => {
    const cd = "/m/.git";
    for (const p of ["config", "packed-refs", "info", "shallow"]) {
      expect(classifyCommonDirEvent(cd, ev(`${cd}/${p}`))?.area).toBe("git");
    }
    // The main checkout's own state, and lock files, are not this checkout's.
    for (const p of [
      "HEAD",
      "index",
      "FETCH_HEAD",
      "config.lock",
      "packed-refs.lock",
      "refs",
    ]) {
      expect(classifyCommonDirEvent(cd, ev(`${cd}/${p}`))).toBeNull();
    }
    expect(classifyCommonDirEvent(cd, ev("/elsewhere/config"))).toBeNull();
  });
});

describe("classifyStateDirEvent", () => {
  test("anything in a dir that is state whole, but a lock", () => {
    const refs = "/m/.git/refs";
    expect(classifyStateDirEvent(refs, ev(`${refs}/heads/a`))?.area).toBe(
      "git",
    );
    expect(classifyStateDirEvent(refs, ev(`${refs}/heads/a.lock`))).toBeNull();
  });
});

describe("configAsRead", () => {
  const config = [
    "[core]",
    "\tbare = false",
    '[branch "other"]',
    "\tremote = origin",
    '[branch "mine/x"]',
    "\tmerge = refs/heads/main",
    '[remote "origin"]',
    "\turl = u",
  ].join("\n");
  test("drops other branches' sections, keeps the own branch's and the rest", () => {
    expect(configAsRead(config, "refs/heads/mine/x")).toBe(
      [
        "[core]",
        "\tbare = false",
        '[branch "mine/x"]',
        "\tmerge = refs/heads/main",
        '[remote "origin"]',
        "\turl = u",
      ].join("\n"),
    );
  });
  test("another branch's section added or dropped reads the same", () => {
    const more = `${config}\n[branch "third"]\n\tremote = origin`;
    expect(configAsRead(more, "refs/heads/mine/x")).toBe(
      configAsRead(config, "refs/heads/mine/x"),
    );
  });
  test("the own branch's upstream or any other setting changing reads different", () => {
    const own = config.replace(
      "merge = refs/heads/main",
      "merge = refs/heads/b",
    );
    expect(configAsRead(own, "refs/heads/mine/x")).not.toBe(
      configAsRead(config, "refs/heads/mine/x"),
    );
    const excl = `${config}\n[core]\n\texcludesFile = x`;
    expect(configAsRead(excl, "refs/heads/mine/x")).not.toBe(
      configAsRead(config, "refs/heads/mine/x"),
    );
  });
  test("detached: every branch section is another's", () => {
    expect(configAsRead(config, null)).not.toContain("branch");
  });
});

describe("refAt", () => {
  test("a loose ref is the ref; anything else is none", () => {
    expect(refAt("/m/.git", "/m/.git/refs/heads/a/b")).toBe("refs/heads/a/b");
    expect(refAt("/m/.git", "/m/.git/HEAD")).toBeUndefined();
    expect(refAt("/m/.git", "/m/.git/packed-refs")).toBeUndefined();
  });
});

const LINKED = {
  gitDir: "/main/.git/worktrees/wt",
  commonDir: "/main/.git",
  infoDir: "/main/.git/info",
};
const ALSO_NONE: CheckoutRefs = { also: [] };
const tick = () => new Promise<void>((r) => setTimeout(r, 0));

/** Git is writing nothing. */
const NO_WRITE = async (): Promise<GitWriteProbe> => ({
  lock: null,
  sequence: false,
});

/** No path is ignored. */
const IGNORES_NONE = async () => new Set<string>();

function linkedHub(
  branch: () => CheckoutBranch = () => OWN,
  ignored: (
    root: string,
    relPaths: readonly string[],
  ) => Promise<ReadonlySet<string>> = IGNORES_NONE,
) {
  const dirs = fakeDirs();
  let probes = 0;
  const ignoreCalls: string[][] = [];
  const refreshes: string[] = [];
  const refreshedIndexFiles: string[] = [];
  const refreshedCommonDirs: string[] = [];
  const config = { text: "" };
  const git: { probe: GitWriteProbe } = {
    probe: { lock: null, sequence: false },
  };
  const clock = fakeClock();
  const hub = createCheckoutWatchHub({
    probeGitWrite: async () => git.probe,
    clock: clock.clock,
    acquireDirWatch: dirs.acquireDirWatch,
    locate: async () => {
      probes++;
      return LINKED;
    },
    readBranch: async () => branch(),
    ignored: (root, relPaths) => {
      ignoreCalls.push([...relPaths]);
      return ignored(root, relPaths);
    },
    refreshIndex: async (root, indexFile, commonDir) => {
      refreshes.push(root);
      refreshedIndexFiles.push(indexFile);
      refreshedCommonDirs.push(commonDir);
    },
    readConfig: async () => config.text,
  });
  return {
    dirs,
    hub,
    probes: () => probes,
    ignoreCalls,
    refreshes,
    refreshedIndexFiles,
    refreshedCommonDirs,
    config,
    git,
    clock,
  };
}

/** A clock the test moves by hand; its timers fire as it passes them. */
function fakeClock() {
  let t = 0;
  const timers = new Set<{ at: number; fn: () => void }>();
  const clock: HoldClock = {
    now: () => t,
    after: (ms, fn) => {
      const timer = { at: t + ms, fn };
      timers.add(timer);
      return () => void timers.delete(timer);
    },
  };
  return {
    clock,
    /** Move time to `t + ms`, firing each timer passed. */
    advance(ms: number): void {
      t += ms;
      for (const timer of [...timers]) {
        if (timer.at <= t) {
          timers.delete(timer);
          timer.fn();
        }
      }
    },
    pendingTimers: () => timers.size,
  };
}

const OWN: CheckoutBranch = {
  own: "refs/heads/wt-branch",
  upstream: "refs/remotes/origin/wt-branch",
};

describe("createCheckoutWatchHub", () => {
  test("a checkout's readers are heard: its watch opening, once per first reader, and whether it is watched", async () => {
    const { hub } = linkedHub();
    const early: string[] = [];
    const stopEarly = hub.onOpened((root) => void early.push(root));
    expect(hub.roots()).toEqual([]);
    const r1 = await hub.acquire("/wt", {
      refs: ALSO_NONE,
      onChange: () => {},
    });
    const r2 = await hub.acquire("/wt", {
      refs: ALSO_NONE,
      onChange: () => {},
    });
    await tick();
    // One open, however many readers share it.
    expect(early).toEqual(["/wt"]);
    expect(hub.roots()).toEqual(["/wt"]);
    // A listener added later hears the checkouts already watched.
    const late: string[] = [];
    const stopLate = hub.onOpened((root) => void late.push(root));
    await tick();
    expect(late).toEqual(["/wt"]);
    r1();
    expect(hub.roots()).toEqual(["/wt"]);
    r2();
    expect(hub.roots()).toEqual([]);
    // Its readers coming back is a new open; a removed listener hears nothing.
    stopLate();
    const r3 = await hub.acquire("/wt", {
      refs: ALSO_NONE,
      onChange: () => {},
    });
    await tick();
    expect(early).toEqual(["/wt", "/wt"]);
    expect(late).toEqual(["/wt"]);
    r3();
    stopEarly();
  });

  test("a listener that throws fails the open: its readers' acquire rejects and nothing stays watched", async () => {
    const { dirs, hub } = linkedHub();
    const stop = hub.onOpened(() => {
      throw new Error("listener broke");
    });
    const acquired = hub.acquire("/wt", {
      refs: ALSO_NONE,
      onChange: () => {},
    });
    await expect(acquired).rejects.toThrow("listener broke");
    await acquired.catch((err: unknown) => {
      if (!(err instanceof Error && err.message === "listener broke"))
        throw err;
    });
    expect(hub.roots()).toEqual([]);
    expect(dirs.released.length).toBe(dirs.acquired.length);
    stop();
  });

  test("a watch losing events is a resync for every reader, from any of its dirs", async () => {
    const { dirs, hub } = linkedHub();
    let a = 0;
    let b = 0;
    const changes: CheckoutChange[] = [];
    const ra = await hub.acquire("/wt", {
      refs: ALSO_NONE,
      onChange: (c) => void changes.push(...c),
      onResync: () => void a++,
    });
    const rb = await hub.acquire("/wt", {
      refs: ALSO_NONE,
      onChange: () => {},
      onResync: () => void b++,
    });
    // A reader with no onResync hears nothing of it.
    const rc = await hub.acquire("/wt", {
      refs: ALSO_NONE,
      onChange: () => {},
    });
    dirs.lose("/wt");
    dirs.lose("/main/.git/worktrees/wt");
    expect([a, b]).toEqual([2, 2]);
    // A loss is not a change batch.
    await tick();
    expect(changes).toEqual([]);
    ra();
    dirs.lose("/wt");
    expect([a, b]).toEqual([2, 3]);
    rb();
    rc();
  });

  test("a linked worktree watches its root plus its git dirs outside; readers share one watch", async () => {
    const { dirs, hub, probes } = linkedHub();
    const a: CheckoutChange[] = [];
    const b: CheckoutChange[] = [];
    const also: CheckoutRefs = { also: ["refs/heads/main"] };
    const ra = await hub.acquire("/wt", {
      refs: also,
      onChange: (c) => void a.push(...c),
    });
    const rb = await hub.acquire("/wt", {
      refs: also,
      onChange: (c) => void b.push(...c),
    });
    expect(probes()).toBe(1);
    expect(dirs.acquired).toEqual([
      "/wt",
      "/main/.git/worktrees/wt",
      "/main/.git/refs",
      "/main/.git/info",
      "/main/.git",
    ]);

    dirs.emit("/wt", "/wt/src/a.ts", "/wt/node_modules/x");
    dirs.emit("/main/.git/refs", "/main/.git/refs/heads/main");
    await tick();
    expect(a.map((c) => [c.path, c.area, c.ref])).toEqual([
      ["/wt/src/a.ts", "worktree", undefined],
      ["/main/.git/refs/heads/main", "git", "refs/heads/main"],
    ]);
    expect(b).toEqual(a);

    // Only noise: nobody is called.
    let calls = 0;
    const rc = await hub.acquire("/wt", {
      refs: ALSO_NONE,
      onChange: () => void calls++,
    });
    dirs.emit("/main/.git/worktrees/wt", "/main/.git/worktrees/wt/logs/HEAD");
    expect(calls).toBe(0);

    ra();
    rb();
    expect(dirs.released).toEqual([]);
    rc();
    expect(dirs.released).toEqual([
      "/wt",
      "/main/.git/worktrees/wt",
      "/main/.git/refs",
      "/main/.git/info",
      "/main/.git",
    ]);
    expect(hub.roots()).toEqual([]);
  });

  test("other worktrees' refs reach nobody; the own branch, its upstream when asked, and named refs do", async () => {
    const { dirs, hub } = linkedHub();
    const plain: (string | undefined)[] = [];
    const withUpstream: (string | undefined)[] = [];
    await hub.acquire("/wt", {
      refs: { also: ["refs/heads/main"] },
      onChange: (c) => void plain.push(...c.map((x) => x.ref)),
    });
    await hub.acquire("/wt", {
      refs: { also: [], upstream: true },
      onChange: (c) => void withUpstream.push(...c.map((x) => x.ref)),
    });
    dirs.emit(
      "/main/.git/refs",
      "/main/.git/refs/heads/other-wt",
      "/main/.git/refs/heads/other-wt.lock",
      "/main/.git/refs/remotes/origin/other-wt",
    );
    await tick();
    expect(plain).toEqual([]);
    expect(withUpstream).toEqual([]);

    dirs.emit(
      "/main/.git/refs",
      "/main/.git/refs/heads/wt-branch",
      "/main/.git/refs/heads/main",
      "/main/.git/refs/remotes/origin/wt-branch",
    );
    await tick();
    expect(plain).toEqual(["refs/heads/wt-branch", "refs/heads/main"]);
    expect(withUpstream).toEqual([
      "refs/heads/wt-branch",
      "refs/remotes/origin/wt-branch",
    ]);
  });

  test("a HEAD change re-reads the branch before the batch is filtered", async () => {
    let branch: CheckoutBranch = OWN;
    const { dirs, hub } = linkedHub(() => branch);
    const heard: (string | undefined)[] = [];
    await hub.acquire("/wt", {
      refs: ALSO_NONE,
      onChange: (c) => void heard.push(...c.map((x) => x.ref ?? x.path)),
    });
    branch = { own: "refs/heads/next", upstream: null };
    dirs.emit("/main/.git/worktrees/wt", "/main/.git/worktrees/wt/HEAD");
    dirs.emit("/main/.git/refs", "/main/.git/refs/heads/next");
    dirs.emit("/main/.git/refs", "/main/.git/refs/heads/wt-branch");
    await tick();
    expect(heard).toEqual(["/main/.git/worktrees/wt/HEAD", "refs/heads/next"]);
  });

  test("a flood against a slow reader: at most one running plus one pending, and a final run after the last batch", async () => {
    const { dirs, hub } = linkedHub();
    const gates: (() => void)[] = [];
    const runs: number[] = [];
    let running = 0;
    let maxRunning = 0;
    await hub.acquire("/wt", {
      refs: ALSO_NONE,
      onChange: async (changes) => {
        running += 1;
        maxRunning = Math.max(maxRunning, running);
        runs.push(changes.length);
        await new Promise<void>((r) => gates.push(r));
        running -= 1;
      },
    });
    dirs.emit("/wt", "/wt/f0.ts");
    await tick();
    for (let i = 1; i < 500; i++) dirs.emit("/wt", `/wt/f${i}.ts`);
    await tick();
    expect(runs).toEqual([1]);
    gates.shift()!();
    await tick();
    // The 499 batches that landed mid-run are ONE trailing run.
    expect(runs).toEqual([1, 499]);
    dirs.emit("/wt", "/wt/last.ts");
    gates.shift()!();
    await tick();
    expect(runs).toEqual([1, 499, 1]);
    gates.shift()!();
    await tick();
    expect(runs.length).toBe(3);
    expect(maxRunning).toBe(1);
  });

  test("a reader released mid-run is not called again", async () => {
    const { dirs, hub } = linkedHub();
    let calls = 0;
    let open!: () => void;
    const release = await hub.acquire("/wt", {
      refs: ALSO_NONE,
      onChange: async () => {
        calls += 1;
        await new Promise<void>((r) => (open = r));
      },
    });
    dirs.emit("/wt", "/wt/a.ts");
    await tick();
    dirs.emit("/wt", "/wt/b.ts");
    await tick();
    release();
    open();
    await tick();
    expect(calls).toBe(1);
  });

  test("a git dir that cannot be watched releases what was opened and rejects", async () => {
    const dirs = fakeDirs();
    const hub = createCheckoutWatchHub({
      acquireDirWatch: dirs.acquireDirWatch,
      locate: async () => ({
        gitDir: "/missing/.git",
        commonDir: "/missing/.git",
        infoDir: null,
      }),
      readBranch: async () => OWN,
      ignored: IGNORES_NONE,
      refreshIndex: async () => {},
      readConfig: async () => "",
      probeGitWrite: NO_WRITE,
    });
    const rejected = hub.acquire("/wt", {
      refs: ALSO_NONE,
      onChange: () => {},
    });
    await expect(rejected).rejects.toThrow("ENOENT");
    expect(dirs.released).toEqual(["/wt"]);
    expect(hub.roots()).toEqual([]);
  });

  test("the index's trust is checked when the watch opens and after each index write it hears", async () => {
    const { dirs, hub, refreshes, refreshedIndexFiles, refreshedCommonDirs } =
      linkedHub();
    const release = await hub.acquire("/wt", {
      refs: ALSO_NONE,
      onChange: () => {},
    });
    await tick();
    expect(refreshes).toEqual(["/wt"]);
    // The index the watch located, handed over: the check asks git nothing.
    expect(refreshedIndexFiles).toEqual([`${LINKED.gitDir}/index`]);
    expect(refreshedCommonDirs).toEqual([LINKED.commonDir]);
    // A second reader shares the watch: no second check.
    await hub.acquire("/wt", { refs: ALSO_NONE, onChange: () => {} });
    await tick();
    expect(refreshes).toEqual(["/wt"]);
    dirs.emit("/main/.git/worktrees/wt", "/main/.git/worktrees/wt/index");
    await tick();
    expect(refreshes).toEqual(["/wt", "/wt"]);
    // Not HEAD, not a working-tree file, not the main checkout's own index.
    dirs.emit("/main/.git/worktrees/wt", "/main/.git/worktrees/wt/HEAD");
    dirs.emit("/wt", "/wt/src/a.ts");
    dirs.emit("/main/.git", "/main/.git/index");
    await tick();
    expect(refreshes).toEqual(["/wt", "/wt"]);
    release();
  });

  test("working-tree paths git ignores reach nobody; a mixed batch keeps the rest", async () => {
    const { dirs, hub, ignoreCalls } = linkedHub(
      () => OWN,
      async (_root, relPaths) =>
        new Set(relPaths.filter((p) => p.startsWith("dist/"))),
    );
    const heard: string[] = [];
    await hub.acquire("/wt", {
      refs: ALSO_NONE,
      onChange: (c) => void heard.push(...c.map((x) => x.path)),
    });

    dirs.emit("/wt", "/wt/dist/a.js", "/wt/dist/b.js", "/wt/dist/a.js");
    await tick();
    expect(heard).toEqual([]);
    // One question per batch, each path asked once, relative to the root.
    expect(ignoreCalls).toEqual([["dist/a.js", "dist/b.js"]]);

    dirs.emit("/wt", "/wt/dist/c.js", "/wt/src/a.ts");
    await tick();
    expect(heard).toEqual(["/wt/src/a.ts"]);
  });

  test("a linked worktree hears the shared config, packed-refs and info/exclude, not the main checkout's HEAD or index", async () => {
    const { dirs, hub, config } = linkedHub();
    const heard: (string | undefined)[][] = [];
    await hub.acquire("/wt", {
      refs: ALSO_NONE,
      onChange: (c) => void heard.push(...c.map((x) => [x.path, x.ref])),
    });
    dirs.emit("/main/.git", "/main/.git/HEAD", "/main/.git/index");
    config.text = "[core]\n\texcludesFile = x";
    dirs.emit("/main/.git", "/main/.git/config", "/main/.git/packed-refs");
    await tick();
    dirs.emit("/main/.git/info", "/main/.git/info/exclude");
    await tick();
    expect(heard).toEqual([
      ["/main/.git/config", undefined],
      ["/main/.git/packed-refs", undefined],
      ["/main/.git/info/exclude", undefined],
    ]);
  });

  test("a config write that only adds or drops another branch's section reaches nobody; one moving the own branch's does", async () => {
    const { dirs, hub, config } = linkedHub();
    const heard: string[] = [];
    await hub.acquire("/wt", {
      refs: ALSO_NONE,
      onChange: (c) => void heard.push(...c.map((x) => x.path)),
    });
    // Another worktree created, then reaped: its branch's section.
    config.text = '[branch "other-wt"]\n\tremote = origin';
    dirs.emit("/main/.git", "/main/.git/config");
    await tick();
    config.text = "";
    dirs.emit("/main/.git", "/main/.git/config", "/main/.git/packed-refs");
    await tick();
    expect(heard).toEqual(["/main/.git/packed-refs"]);
    // The own branch gains an upstream.
    config.text = '[branch "wt-branch"]\n\tremote = origin';
    dirs.emit("/main/.git", "/main/.git/config");
    await tick();
    expect(heard).toEqual(["/main/.git/packed-refs", "/main/.git/config"]);
  });

  test("a config write moving the own branch's upstream re-reads the branch: the new upstream's moves are heard", async () => {
    let upstream = "refs/remotes/origin/wt-branch";
    const { dirs, hub, config } = linkedHub(() => ({ ...OWN, upstream }));
    const heard: string[] = [];
    await hub.acquire("/wt", {
      refs: { also: [], upstream: true },
      onChange: (c) => void heard.push(...c.map((x) => x.path)),
    });
    upstream = "refs/remotes/origin/other";
    config.text = '[branch "wt-branch"]\n\tmerge = refs/heads/other';
    dirs.emit("/main/.git", "/main/.git/config");
    await tick();
    dirs.emit("/main/.git/refs", "/main/.git/refs/remotes/origin/other");
    await tick();
    expect(heard).toEqual([
      "/main/.git/config",
      "/main/.git/refs/remotes/origin/other",
    ]);
  });

  test("a common dir with no info dir watches the rest", async () => {
    const dirs = fakeDirs();
    const hub = createCheckoutWatchHub({
      acquireDirWatch: dirs.acquireDirWatch,
      locate: async () => ({ ...LINKED, infoDir: null }),
      readBranch: async () => OWN,
      ignored: IGNORES_NONE,
      refreshIndex: async () => {},
      readConfig: async () => "",
      probeGitWrite: NO_WRITE,
    });
    await hub.acquire("/wt", { refs: ALSO_NONE, onChange: () => {} });
    expect(dirs.acquired).toEqual([
      "/wt",
      "/main/.git/worktrees/wt",
      "/main/.git/refs",
      "/main/.git",
    ]);
  });

  test("an event on the root dir itself reaches every reader and is never asked about", async () => {
    // The native watch reports its watched dir's own create / update / delete;
    // asked about as `""`, `git check-ignore` exits 128 ("empty string is not
    // a valid pathspec") and the batch's filtering failed.
    const { dirs, hub, ignoreCalls } = linkedHub(
      () => OWN,
      async (_root, relPaths) => {
        if (relPaths.includes("")) throw new Error("empty pathspec");
        return new Set(relPaths.filter((p) => p.startsWith("dist/")));
      },
    );
    const heard: string[] = [];
    await hub.acquire("/wt", {
      refs: ALSO_NONE,
      onChange: (c) => void heard.push(...c.map((x) => x.path)),
    });

    dirs.emit("/wt", "/wt");
    await tick();
    expect(heard).toEqual(["/wt"]);
    expect(ignoreCalls).toEqual([]);

    dirs.emit("/wt", "/wt", "/wt/dist/a.js", "/wt/src/a.ts");
    await tick();
    expect(heard).toEqual(["/wt", "/wt", "/wt/src/a.ts"]);
    expect(ignoreCalls).toEqual([["dist/a.js", "src/a.ts"]]);
  });

  test("a git-dir-only batch asks nothing", async () => {
    const { dirs, hub, ignoreCalls } = linkedHub();
    const heard: string[] = [];
    await hub.acquire("/wt", {
      refs: ALSO_NONE,
      onChange: (c) => void heard.push(...c.map((x) => x.path)),
    });
    dirs.emit("/main/.git/worktrees/wt", "/main/.git/worktrees/wt/index");
    await tick();
    expect(heard).toEqual(["/main/.git/worktrees/wt/index"]);
    expect(ignoreCalls).toEqual([]);
  });

  test("readers share one ignore check per batch", async () => {
    const { dirs, hub, ignoreCalls } = linkedHub();
    const a: string[] = [];
    const b: string[] = [];
    await hub.acquire("/wt", {
      refs: ALSO_NONE,
      onChange: (c) => void a.push(...c.map((x) => x.path)),
    });
    await hub.acquire("/wt", {
      refs: { also: ["refs/heads/main"] },
      onChange: (c) => void b.push(...c.map((x) => x.path)),
    });
    dirs.emit("/wt", "/wt/src/a.ts");
    await tick();
    expect(ignoreCalls.length).toBe(1);
    expect(a).toEqual(["/wt/src/a.ts"]);
    expect(b).toEqual(["/wt/src/a.ts"]);
  });
});

describe("held while git writes the checkout", () => {
  const GD = LINKED.gitDir;
  async function reader() {
    const h = linkedHub();
    const runs: string[][] = [];
    await h.hub.acquire("/wt", {
      refs: ALSO_NONE,
      onChange: (c) => void runs.push(c.map((x) => x.path)),
    });
    await tick();
    return { ...h, runs };
  }

  test("a checkout under the index lock lands as one batch once the lock goes", async () => {
    const { dirs, git, runs, refreshes, clock } = await reader();
    git.probe = { lock: "1:1", sequence: false };
    dirs.emit("/wt", "/wt/a.ts");
    await tick();
    dirs.emit("/wt", "/wt/b.ts");
    dirs.emit(GD, `${GD}/index.lock`);
    await tick();
    expect(runs).toEqual([]);
    // The lock renamed onto the index: the write landed.
    git.probe = { lock: null, sequence: false };
    clock.advance(500);
    dirs.emit(GD, `${GD}/index`, `${GD}/index.lock`);
    await tick();
    expect(runs).toEqual([["/wt/a.ts", "/wt/b.ts", `${GD}/index`]]);
    // The index's trust is checked after the write, not on each batch in it.
    expect(refreshes).toEqual(["/wt", "/wt"]);
    expect(clock.pendingTimers()).toBe(0);
  });

  test("a lock dropped without landing (git aborted) ends the hold too", async () => {
    const { dirs, git, runs } = await reader();
    git.probe = { lock: "1:1", sequence: false };
    dirs.emit("/wt", "/wt/a.ts");
    await tick();
    git.probe = { lock: null, sequence: false };
    dirs.emit(GD, `${GD}/index.lock`);
    await tick();
    expect(runs).toEqual([["/wt/a.ts"]]);
  });

  test("a rebase: held across the gap between two picks, delivered when its dir goes", async () => {
    const { dirs, git, runs, clock } = await reader();
    git.probe = { lock: "1:1", sequence: true };
    dirs.emit("/wt", "/wt/a.ts");
    await tick();
    // Between picks: lock free, the pick's writes just heard.
    git.probe = { lock: null, sequence: true };
    clock.advance(200);
    dirs.emit(GD, `${GD}/HEAD`, `${GD}/rebase-merge/done`);
    await tick();
    expect(runs).toEqual([]);
    git.probe = { lock: "2:2", sequence: true };
    clock.advance(200);
    dirs.emit("/wt", "/wt/b.ts");
    await tick();
    expect(runs).toEqual([]);
    git.probe = { lock: null, sequence: false };
    clock.advance(200);
    dirs.emit(GD, `${GD}/HEAD`, `${GD}/rebase-merge`);
    await tick();
    expect(runs).toEqual([
      ["/wt/a.ts", `${GD}/HEAD`, "/wt/b.ts", `${GD}/HEAD`],
    ]);
  });

  test("a rebase stopped on a conflict is delivered once git stops writing, and edits after it are not held", async () => {
    const { dirs, git, runs, clock } = await reader();
    git.probe = { lock: null, sequence: true };
    dirs.emit(GD, `${GD}/rebase-merge/stopped-sha`, `${GD}/index`);
    await tick();
    expect(runs).toEqual([]);
    clock.advance(GIT_SEQUENCE_QUIET_MS);
    await tick();
    expect(runs).toEqual([[`${GD}/index`]]);
    // Resolving the conflict by hand: git writes nothing, nothing is held.
    clock.advance(5_000);
    dirs.emit("/wt", "/wt/conflicted.ts");
    await tick();
    expect(runs).toEqual([[`${GD}/index`], ["/wt/conflicted.ts"]]);
  });

  test("a lock a dead git left holds once, at most the bound, then never again", async () => {
    const { dirs, git, runs, clock } = await reader();
    git.probe = { lock: "9:9", sequence: false };
    dirs.emit("/wt", "/wt/a.ts");
    await tick();
    clock.advance(GIT_WRITE_HOLD_MAX_MS - 1);
    await tick();
    expect(runs).toEqual([]);
    clock.advance(1);
    await tick();
    expect(runs).toEqual([["/wt/a.ts"]]);
    dirs.emit("/wt", "/wt/b.ts");
    await tick();
    expect(runs).toEqual([["/wt/a.ts"], ["/wt/b.ts"]]);
    // A new lock (a git running again) holds again.
    git.probe = { lock: "10:10", sequence: false };
    dirs.emit("/wt", "/wt/c.ts");
    await tick();
    expect(runs.length).toBe(2);
  });

  test("a write that never ends is still delivered every bound", async () => {
    const { dirs, git, runs, clock } = await reader();
    git.probe = { lock: null, sequence: true };
    // A pick's write every 150 ms for ~60 s: never quiet for long enough.
    for (let i = 0; i < 399; i++) {
      dirs.emit(GD, `${GD}/HEAD`);
      await tick();
      clock.advance(150);
      await tick();
    }
    // One delivery at the bound, not 399, not none.
    expect(runs.length).toBe(1);
    clock.advance(GIT_SEQUENCE_QUIET_MS);
    await tick();
    expect(runs.length).toBe(2);
  });

  test("a watch released while a probe is in flight delivers nothing", async () => {
    const dirs = fakeDirs();
    let answer!: (p: GitWriteProbe) => void;
    const hub = createCheckoutWatchHub({
      acquireDirWatch: dirs.acquireDirWatch,
      locate: async () => LINKED,
      readBranch: async () => OWN,
      ignored: IGNORES_NONE,
      refreshIndex: async () => {},
      readConfig: async () => "",
      probeGitWrite: () => new Promise((r) => (answer = r)),
    });
    const runs: number[] = [];
    const release = await hub.acquire("/wt", {
      refs: ALSO_NONE,
      onChange: (c) => void runs.push(c.length),
    });
    dirs.emit("/wt", "/wt/a.ts");
    await tick();
    release();
    answer({ lock: null, sequence: false });
    await tick();
    expect(runs).toEqual([]);
  });

  test("a watch released mid-hold leaves no timer and delivers nothing", async () => {
    const h = linkedHub();
    const runs: number[] = [];
    const release = await h.hub.acquire("/wt", {
      refs: ALSO_NONE,
      onChange: (c) => void runs.push(c.length),
    });
    h.git.probe = { lock: "1:1", sequence: false };
    h.dirs.emit("/wt", "/wt/a.ts");
    await tick();
    expect(h.clock.pendingTimers()).toBe(1);
    release();
    expect(h.clock.pendingTimers()).toBe(0);
    h.clock.advance(GIT_WRITE_HOLD_MAX_MS);
    await tick();
    expect(runs).toEqual([]);
  });
});

describe("isGitWriteProgress", () => {
  test("a git command's writes in the own git dir, not other worktrees' or shared objects", () => {
    const gd = "/r/.git";
    for (const p of [
      "index.lock",
      "HEAD",
      "rebase-merge/done",
      "sequencer/todo",
    ])
      expect(isGitWriteProgress(gd, `${gd}/${p}`)).toBe(true);
    for (const p of [
      "worktrees/x/index",
      "objects/ab/cd",
      "refs/heads/x",
      "FETCH_HEAD",
    ])
      expect(isGitWriteProgress(gd, `${gd}/${p}`)).toBe(false);
    expect(isGitWriteProgress(gd, "/r/src/a.ts")).toBe(false);
  });
});
