import { AsyncLocalStorage } from "node:async_hooks";
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import {
  createSemaphore,
  installLeaseContextRuntime,
  type LeaseScope,
} from "@plugins/packages/plugins/semaphore/core";
import { installAsyncContextRuntime } from "@plugins/infra/plugins/runtime-profiler/core";
import type { LeaseRecord } from "./watched-memo";
import { createWatchedMemo } from "./watched-memo";

beforeAll(() => {
  const als = new AsyncLocalStorage<LeaseScope>();
  installLeaseContextRuntime({
    run: (scope, fn) => als.run(scope, fn),
    current: () => als.getStore(),
  });
});
afterAll(() => installLeaseContextRuntime(null));

interface Deferred<T> {
  promise: Promise<T>;
  resolve: (v: T) => void;
  reject: (err: unknown) => void;
}

function deferred<T = void>(): Deferred<T> {
  let resolve!: (v: T) => void;
  let reject!: (err: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

/** Let every queued continuation run. */
const settle = () => new Promise<void>((r) => setTimeout(r, 0));

/**
 * A fake source: `content` is what compute reads LIVE (a diff of the tree),
 * `dirty` what facts read (a status scan). `gateNext` holds each compute,
 * after its read, until its gate is released; `fail` makes facts throw.
 */
function world(linger?: { ms: number; max: number }) {
  const w = {
    content: "c0",
    dirty: "d0",
    facts: 0,
    computes: 0,
    signatures: 0,
    stillHolds: 0,
    moved: [] as string[],
    fail: null as Error | null,
    gates: [] as Deferred<void>[],
    gateNext: false,
    trigger: null as
      ((how?: { resync: true } | { moved: string }) => void) | null,
    stops: 0,
    opens: 0,
    open: null as Deferred<void> | null,
    openError: null as Error | null,
  };
  const memo = createWatchedMemo<
    { content: string; dirty: string },
    string,
    string
  >({
    name: "test",
    ...(linger !== undefined ? { linger } : {}),
    facts: async () => {
      w.facts += 1;
      if (w.fail !== null) throw w.fail;
      return w.dirty;
    },
    signatureOf: async (_key, facts) => {
      w.signatures += 1;
      return `${facts}|${w.content}`;
    },
    compute: async (_key, facts) => {
      w.computes += 1;
      // Read first, then (maybe) held: a change landing while held is one
      // this pass has not seen.
      const content = w.content;
      if (w.gateNext) {
        const gate = deferred();
        w.gates.push(gate);
        await gate.promise;
      }
      return { content, dirty: facts };
    },
    // A narrowed trigger names `dirty` moving: the held value stands while
    // the facts it was computed over still read the same.
    stillHolds: async (_key, held, moved) => {
      w.stillHolds += 1;
      w.moved.push(...moved);
      return held === w.dirty;
    },
    changes: async (_key, trigger) => {
      w.opens += 1;
      if (w.open !== null) await w.open.promise;
      if (w.openError !== null) throw w.openError;
      w.trigger = trigger;
      return () => {
        w.stops += 1;
        w.trigger = null;
      };
    },
  });
  return { w, memo };
}

describe("createWatchedMemo — watched", () => {
  test("N gets while opening cost one facts read and one compute", async () => {
    const { w, memo } = world();
    const stop = await memo.watch("k", () => {});
    const gets = await Promise.all(
      Array.from({ length: 5 }, () => memo.get("k")),
    );
    expect(w.facts).toBe(1);
    expect(w.computes).toBe(1);
    expect(w.signatures).toBe(0);
    expect(new Set(gets).size).toBe(1);
    expect(gets[0]).toEqual({ content: "c0", dirty: "d0" });
    stop();
  });

  test("a watched get reads nothing", async () => {
    const { w, memo } = world();
    const stop = await memo.watch("k", () => {});
    await memo.get("k");
    const before = { facts: w.facts, computes: w.computes };
    await memo.get("k");
    await memo.get("k");
    expect({ facts: w.facts, computes: w.computes }).toEqual(before);
    stop();
  });

  test("pass 1 notifies nobody", async () => {
    const { memo } = world();
    let notified = 0;
    const stop = await memo.watch("k", () => {
      notified += 1;
    });
    await memo.get("k");
    await settle();
    expect(notified).toBe(0);
    stop();
  });

  test("a change is one pass and one notify, the value set before it", async () => {
    const { w, memo } = world();
    const seen: unknown[] = [];
    const stop = await memo.watch("k", () => {
      seen.push(memo.get("k"));
    });
    await memo.get("k");
    w.content = "c1";
    w.trigger!();
    await settle();
    expect(seen.length).toBe(1);
    expect(await seen[0]).toEqual({ content: "c1", dirty: "d0" });
    stop();
  });

  test("triggers landing mid-pass are one trailing pass and one notify", async () => {
    const { w, memo } = world();
    let notified = 0;
    const stop = await memo.watch("k", () => {
      notified += 1;
    });
    await memo.get("k");
    w.gateNext = true;
    w.content = "c1";
    w.trigger!();
    await settle();
    expect(w.computes).toBe(2);
    // Three more changes while the pass is held.
    w.content = "c2";
    w.trigger!();
    w.trigger!();
    w.trigger!();
    w.gateNext = false;
    w.gates[0]!.resolve();
    await settle();
    expect(w.computes).toBe(3);
    // c1 then c2: each a real move. The held c1 pass started before c2.
    expect(notified).toBe(2);
    expect(await memo.get("k")).toEqual({ content: "c2", dirty: "d0" });
    stop();
  });

  test("a write made and undone mid-pass is corrected by the trailing pass", async () => {
    const { w, memo } = world();
    let notified = 0;
    const stop = await memo.watch("k", () => {
      notified += 1;
    });
    await memo.get("k");
    w.gateNext = true;
    w.content = "c1"; // the write
    w.trigger!();
    await settle(); // the pass has read c1, and is held
    w.content = "c0"; // undone — the dirty facts never moved
    w.trigger!();
    w.gateNext = false;
    w.gates[0]!.resolve();
    await settle();
    expect(w.computes).toBe(3);
    expect(notified).toBe(2); // c1, then back to c0
    expect(await memo.get("k")).toEqual({ content: "c0", dirty: "d0" });
    stop();
  });

  test("an equal value keeps the held object and notifies nobody", async () => {
    const { w, memo } = world();
    let notified = 0;
    const stop = await memo.watch("k", () => {
      notified += 1;
    });
    const before = await memo.get("k");
    w.trigger!();
    await settle();
    expect(w.computes).toBe(2);
    expect(notified).toBe(0);
    expect(await memo.get("k")).toBe(before);
    stop();
  });

  test("a failed pass demotes: watchers hear it, get throws through the probe path, a later pass restores", async () => {
    const { w, memo } = world();
    let notified = 0;
    const stop = await memo.watch("k", () => {
      notified += 1;
    });
    await memo.get("k");
    w.fail = new Error("gone");
    w.trigger!();
    await settle();
    expect(notified).toBe(1);
    await expect(memo.get("k")).rejects.toThrow("gone");
    await settle();

    w.fail = null;
    w.content = "c1";
    w.trigger!();
    await settle();
    expect(notified).toBe(2);
    const facts = w.facts;
    expect(await memo.get("k")).toEqual({ content: "c1", dirty: "d0" });
    // Watched again: no probe.
    expect(w.facts).toBe(facts);
    stop();
  });

  test("a resync triggers a pass", async () => {
    const { w, memo } = world();
    let notified = 0;
    const stop = await memo.watch("k", () => {
      notified += 1;
    });
    await memo.get("k");
    w.content = "c1";
    w.trigger!({ resync: true });
    await settle();
    expect(w.computes).toBe(2);
    expect(notified).toBe(1);
    stop();
  });

  test("watchers of one key share one source and one pass", async () => {
    const { w, memo } = world();
    let a = 0;
    let b = 0;
    const stopA = await memo.watch("k", () => {
      a += 1;
    });
    const stopB = await memo.watch("k", () => {
      b += 1;
    });
    await memo.get("k");
    w.content = "c1";
    w.trigger!();
    await settle();
    expect(w.computes).toBe(2);
    expect([a, b]).toEqual([1, 1]);
    stopA();
    expect(w.stops).toBe(0);
    stopB();
    expect(w.stops).toBe(1);
  });
});

describe("createWatchedMemo — narrowed triggers", () => {
  test("a narrowed trigger whose input did not move ends the pass unread", async () => {
    const { w, memo } = world();
    let notified = 0;
    const stop = await memo.watch("k", () => {
      notified += 1;
    });
    await memo.get("k");
    w.trigger!({ moved: "dirty" });
    await settle();
    expect(w.stillHolds).toBe(1);
    expect(w.moved).toEqual(["dirty"]);
    expect(w.facts).toBe(1);
    expect(w.computes).toBe(1);
    expect(notified).toBe(0);
    stop();
  });

  test("a narrowed trigger whose input moved runs the full pass", async () => {
    const { w, memo } = world();
    let notified = 0;
    const stop = await memo.watch("k", () => {
      notified += 1;
    });
    await memo.get("k");
    w.dirty = "d1";
    w.trigger!({ moved: "dirty" });
    await settle();
    expect(w.stillHolds).toBe(1);
    expect(w.computes).toBe(2);
    expect(notified).toBe(1);
    expect(await memo.get("k")).toEqual({ content: "c0", dirty: "d1" });
    // The held facts are the new pass's: the same narrowed change again holds.
    w.trigger!({ moved: "dirty" });
    await settle();
    expect(w.stillHolds).toBe(2);
    expect(w.computes).toBe(2);
    stop();
  });

  test("a narrowed trigger folded with any other runs the full pass, unasked", async () => {
    const { w, memo } = world();
    const stop = await memo.watch("k", () => {});
    await memo.get("k");
    w.gateNext = true;
    w.content = "c1";
    w.trigger!();
    await settle();
    // Mid-pass: one narrowed and one plain trigger fold into one trailing pass.
    w.trigger!({ moved: "dirty" });
    w.trigger!();
    w.gateNext = false;
    w.gates.shift()!.resolve();
    await settle();
    await settle();
    expect(w.stillHolds).toBe(0);
    expect(w.computes).toBe(3);
    stop();
  });

  test("a narrowed trigger after a failed pass runs the full pass", async () => {
    const { w, memo } = world();
    const stop = await memo.watch("k", () => {});
    await memo.get("k");
    w.fail = new Error("status failed");
    w.trigger!();
    await settle();
    w.fail = null;
    w.trigger!({ moved: "dirty" });
    await settle();
    expect(w.stillHolds).toBe(0);
    expect(w.computes).toBe(2);
    expect(await memo.get("k")).toEqual({ content: "c0", dirty: "d0" });
    stop();
  });
});

describe("createWatchedMemo — first settles", () => {
  test("on open failure: watch rejects, a waiting get takes the probe path", async () => {
    const { w, memo } = world();
    w.open = deferred();
    w.openError = new Error("unwatchable");
    const watching = memo.watch("k", () => {});
    const got = memo.get("k");
    w.open.resolve();
    await expect(watching).rejects.toThrow("unwatchable");
    expect(await got).toEqual({ content: "c0", dirty: "d0" });
    // Probe path: facts + signature + compute + re-probe.
    expect(w.signatures).toBe(2);
  });

  test("on pass-1 failure: the waiting get raises through the probe path", async () => {
    const { w, memo } = world();
    w.fail = new Error("broken");
    let notified = 0;
    const stop = await memo.watch("k", () => {
      notified += 1;
    });
    await expect(memo.get("k")).rejects.toThrow("broken");
    await settle();
    expect(notified).toBe(0);
    stop();
  });

  test("a get waiting on pass 1 holds no use-scoped gate slot", async () => {
    const { w, memo } = world();
    w.gateNext = true;
    const stop = await memo.watch("k", () => {});
    const gate = createSemaphore(1);
    const got = gate.run(() => memo.get("k"), { heldFor: ["db", "fs"] });
    await settle();
    // Pass 1 is the watch's work: the reader holds no slot while it waits.
    expect(gate.stats().active).toBe(0);
    let ranBeside = false;
    await gate.run(async () => {
      ranBeside = true;
    });
    expect(ranBeside).toBe(true);
    w.gates[0]!.resolve();
    expect(await got).toEqual({ content: "c0", dirty: "d0" });
    expect(gate.stats().active).toBe(0);
    stop();
  });

  test("on release while pass 1 runs: the waiting get takes pass 1's value, no second read", async () => {
    const { w, memo } = world();
    w.gateNext = true;
    const stop = await memo.watch("k", () => {});
    let settled = false;
    const got = memo.get("k").finally(() => {
      settled = true;
    });
    await settle();
    expect(w.facts).toBe(1);
    stop();
    await settle();
    expect(settled).toBe(false);
    w.content = "c1";
    w.gates[0]!.resolve();
    // Pass 1 read c0 after the get asked; nothing re-read for it.
    expect(await got).toEqual({ content: "c0", dirty: "d0" });
    expect(w.facts).toBe(1);
    expect(w.computes).toBe(1);
    expect(w.signatures).toBe(0);
  });

  test("on release while pass 1 runs: a pass-1 failure sends the waiting get to the probe path", async () => {
    const { w, memo } = world();
    w.gateNext = true;
    const stop = await memo.watch("k", () => {});
    let settled = false;
    const got = memo.get("k").finally(() => {
      settled = true;
    });
    await settle();
    stop();
    w.gateNext = false;
    await settle();
    // Still waiting on the started pass 1, not sent to the probe by the close.
    expect(settled).toBe(false);
    w.gates[0]!.reject(new Error("boom"));
    expect(await got).toEqual({ content: "c0", dirty: "d0" });
    // Pass 1's read, then the probe's (and its re-check before caching).
    expect(w.facts).toBe(3);
  });
});

describe("createWatchedMemo — close", () => {
  test("a pass landing after close writes nothing and notifies nobody", async () => {
    const { w, memo } = world();
    let notified = 0;
    const stop = await memo.watch("k", () => {
      notified += 1;
    });
    await memo.get("k");
    w.gateNext = true;
    w.content = "c1";
    w.trigger!();
    await settle();
    stop();
    w.gates[0]!.resolve();
    await settle();
    expect(notified).toBe(0);
    // Reopened: a fresh pass 1, not the late write.
    w.gateNext = false;
    w.content = "c2";
    const again = await memo.watch("k", () => {});
    expect(await memo.get("k")).toEqual({ content: "c2", dirty: "d0" });
    again();
  });
});

describe("createWatchedMemo — probe path (unwatched)", () => {
  test("a hit reads facts and the signature, never computes", async () => {
    const { w, memo } = world();
    const first = await memo.get("k");
    expect(w.computes).toBe(1);
    const second = await memo.get("k");
    expect(second).toBe(first);
    expect(w.computes).toBe(1);
  });

  test("a miss computes over the probe's facts", async () => {
    const { w, memo } = world();
    await memo.get("k");
    w.dirty = "d1";
    expect(await memo.get("k")).toEqual({ content: "c0", dirty: "d1" });
    expect(w.computes).toBe(2);
  });

  test("concurrent misses at one signature are one compute", async () => {
    const { w, memo } = world();
    const all = await Promise.all([
      memo.get("k"),
      memo.get("k"),
      memo.get("k"),
    ]);
    expect(w.computes).toBe(1);
    expect(new Set(all).size).toBe(1);
  });

  test("a value whose signature moved during its compute is not cached", async () => {
    const { w, memo } = world();
    w.gateNext = true;
    const got = memo.get("k");
    await settle();
    w.content = "c1";
    w.gateNext = false;
    w.gates[0]!.resolve();
    await got;
    // The re-probe read c1, so nothing was cached: the next get computes.
    await memo.get("k");
    expect(w.computes).toBe(2);
  });

  test("evict drops the cached entry", async () => {
    const { w, memo } = world();
    await memo.get("k");
    memo.evict("k");
    await memo.get("k");
    expect(w.computes).toBe(2);
  });
});

describe("createWatchedMemo — linger", () => {
  const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

  test("the last watcher leaving leases the key: a reader coming back reads the held value with no pass, the one that left hears nothing", async () => {
    const { w, memo } = world({ ms: 60_000, max: 4 });
    let heard = 0;
    const stop = await memo.watch("k", () => {
      heard += 1;
    });
    await memo.get("k");
    stop();
    expect(w.stops).toBe(0);
    const before = w.facts;
    const back = await memo.watch("k", () => {});
    expect(await memo.get("k")).toEqual({ content: "c0", dirty: "d0" });
    expect(w.facts).toBe(before);
    expect(w.opens).toBe(1);
    expect(heard).toBe(0);
    back();
  });

  test("a change on a key only a lease holds runs no pass; the next reader waits for one pass over every change", async () => {
    const { w, memo } = world({ ms: 60_000, max: 4 });
    await memo.warm("k");
    await settle();
    expect(w.facts).toBe(1);
    w.content = "c1";
    w.trigger!();
    w.content = "c2";
    w.trigger!();
    w.trigger!({ resync: true });
    await settle();
    expect(w.facts).toBe(1);
    expect(await memo.get("k")).toEqual({ content: "c2", dirty: "d0" });
    expect(w.facts).toBe(2);
    // Caught up: the next read is the held value.
    expect(await memo.get("k")).toEqual({ content: "c2", dirty: "d0" });
    expect(w.facts).toBe(2);
  });

  test("a lease ending while a get waits for the deferred pass: the get never returns the value from before the changes", async () => {
    const { w, memo } = world({ ms: 60_000, max: 1 });
    await memo.warm("k");
    await settle();
    w.content = "c1";
    w.trigger!();
    w.gateNext = true;
    const read = memo.get("k");
    await settle();
    // The catch-up pass is held in its compute; another warm evicts k's lease.
    w.gateNext = false;
    await memo.warm("j");
    w.gates[0]!.resolve();
    expect(await read).toEqual({ content: "c1", dirty: "d0" });
  });

  test("a reader watching a stale leased key hears the deferred pass's value", async () => {
    const { w, memo } = world({ ms: 60_000, max: 4 });
    await memo.warm("k");
    await settle();
    w.content = "c1";
    w.trigger!();
    let heard = 0;
    const stop = await memo.watch("k", () => {
      heard += 1;
    });
    await settle();
    expect(heard).toBe(1);
    expect(await memo.get("k")).toEqual({ content: "c1", dirty: "d0" });
    expect(w.facts).toBe(2);
    // Watched now: a change runs its pass at once.
    w.content = "c2";
    w.trigger!();
    await settle();
    expect(w.facts).toBe(3);
    stop();
  });

  test("warm renewing a stale lease runs its deferred pass now: the reader then reads nothing", async () => {
    const { w, memo } = world({ ms: 60_000, max: 4 });
    await memo.warm("k");
    await settle();
    w.content = "c1";
    w.trigger!();
    await settle();
    expect(w.facts).toBe(1);
    await memo.warm("k");
    await settle();
    expect(w.facts).toBe(2);
    expect(await memo.get("k")).toEqual({ content: "c1", dirty: "d0" });
    expect(w.facts).toBe(2);
    // Renewing an unchanged lease runs nothing.
    await memo.warm("k");
    await settle();
    expect(w.facts).toBe(2);
  });

  test("deferred changes that only narrowed triggers named catch up through stillHolds", async () => {
    const { w, memo } = world({ ms: 60_000, max: 4 });
    await memo.warm("k");
    await settle();
    w.trigger!({ moved: "dirty" });
    w.trigger!({ moved: "dirty" });
    await settle();
    expect(w.stillHolds).toBe(0);
    await memo.get("k");
    expect(w.stillHolds).toBe(1);
    expect(w.moved).toEqual(["dirty", "dirty"]);
    expect(w.facts).toBe(1);
  });

  test("a lease ends after its ms, closing the key", async () => {
    const { w, memo } = world({ ms: 20, max: 4 });
    const stop = await memo.watch("k", () => {});
    await memo.get("k");
    stop();
    expect(w.stops).toBe(0);
    await sleep(40);
    expect(w.stops).toBe(1);
  });

  test("a reader joining a leased key ends its lease; leaving, it leases the key anew", async () => {
    const { w, memo } = world({ ms: 30, max: 4 });
    const a = await memo.watch("k", () => {});
    a();
    await sleep(20);
    const b = await memo.watch("k", () => {});
    b();
    await sleep(20);
    // 40 ms after the first lease began, the renewed one still holds.
    expect(w.stops).toBe(0);
    await sleep(30);
    expect(w.stops).toBe(1);
  });

  test("warm opens the key and starts pass 1 before any reader: the reader reads nothing", async () => {
    const { w, memo } = world({ ms: 60_000, max: 4 });
    await memo.warm("k");
    await settle();
    expect(w.opens).toBe(1);
    expect(w.facts).toBe(1);
    const stop = await memo.watch("k", () => {});
    expect(await memo.get("k")).toEqual({ content: "c0", dirty: "d0" });
    expect(w.facts).toBe(1);
    stop();
  });

  test("warm on a key a reader holds takes no lease: the reader's leaving does", async () => {
    const { w, memo } = world({ ms: 20, max: 4 });
    const stop = await memo.watch("k", () => {});
    await memo.warm("k");
    stop();
    expect(w.stops).toBe(0);
    await sleep(40);
    expect(w.stops).toBe(1);
  });

  test("at most max leases: the oldest ends first", async () => {
    const { w, memo } = world({ ms: 60_000, max: 2 });
    await memo.warm("a");
    await memo.warm("b");
    await memo.warm("a"); // renewed: b is now the oldest
    await memo.warm("c");
    expect(w.opens).toBe(3);
    expect(w.stops).toBe(1);
    const before = w.opens;
    const stop = await memo.watch("a", () => {});
    expect(w.opens).toBe(before);
    stop();
  });

  test("warm whose open fails rejects and leaves no lease", async () => {
    const { w, memo } = world({ ms: 60_000, max: 1 });
    w.openError = new Error("no checkout");
    await expect(memo.warm("k")).rejects.toThrow("no checkout");
    await settle();
    w.openError = null;
    // Not a lease taking room: another key warms without evicting anything.
    await memo.warm("j");
    expect(w.opens).toBe(2);
    expect(w.stops).toBe(0);
  });

  test("a lease is held only while nobody reads the key: a reader on a leased key frees its room", async () => {
    const { w, memo } = world({ ms: 60_000, max: 1 });
    await memo.warm("a");
    const reader = await memo.watch("a", () => {});
    // a's lease ended when the reader joined: warming b evicts nothing.
    await memo.warm("b");
    expect(w.stops).toBe(0);
    reader();
    // The reader leaving leases a again, which takes b's room.
    expect(w.stops).toBe(1);
  });

  test("warm leases are evicted before the keys a reader just left", async () => {
    const { w, memo } = world({ ms: 60_000, max: 2 });
    const stop = await memo.watch("left", () => {});
    stop(); // leased as "left" (the oldest)
    await memo.warm("w1");
    await memo.warm("w2"); // evicts w1, not the older "left"
    expect(w.stops).toBe(1);
    const before = w.opens;
    const back = await memo.watch("left", () => {});
    expect(w.opens).toBe(before);
    back();
  });

  test("warm without linger throws", async () => {
    const { memo } = world();
    await expect(memo.warm("k")).rejects.toThrow("needs `linger`");
  });
});

describe("createWatchedMemo — leases across a restart", () => {
  const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

  /** Every notice `onLeasesChange` gave, the last one first to read. */
  function heard(memo: {
    onLeasesChange: (l: (r: readonly LeaseRecord[]) => void) => () => void;
  }) {
    const h = { notices: 0, last: [] as readonly LeaseRecord[] };
    memo.onLeasesChange((records) => {
      h.notices += 1;
      h.last = records;
    });
    return h;
  }

  test("every lease change is heard with the leases held and their ends", async () => {
    const { memo } = world({ ms: 60_000, max: 4 });
    const h = heard(memo);
    const t0 = Date.now();
    const stop = await memo.watch("left", () => {});
    stop();
    await memo.warm("warm");
    await settle();
    expect(h.last.map((r) => [r.key, r.kind])).toEqual([
      ["left", "left"],
      ["warm", "warm"],
    ]);
    for (const r of h.last) expect(r.until).toBeGreaterThanOrEqual(t0 + 60_000);
    // A reader joining ends that lease: the listener hears it gone.
    const back = await memo.watch("warm", () => {});
    await settle();
    expect(h.last.map((r) => r.key)).toEqual(["left"]);
    back();
  });

  test("one lease operation is one notice, even when it ends, evicts and begins leases", async () => {
    const { memo } = world({ ms: 60_000, max: 1 });
    const h = heard(memo);
    await memo.warm("a");
    await settle();
    const before = h.notices;
    await memo.warm("b"); // evicts a, leases b
    await settle();
    expect(h.notices - before).toBe(1);
    expect(h.last.map((r) => r.key)).toEqual(["b"]);
  });

  test("restore leases each unexpired record again: its pass 1 runs, a reader reads the held value", async () => {
    const now = Date.now();
    const { w, memo } = world({ ms: 60_000, max: 4 });
    expect(
      await memo.restoreLeases([
        { key: "a", kind: "left", until: now + 60_000 },
        { key: "gone", kind: "warm", until: now - 1 },
      ]),
    ).toEqual({ restored: 1, failed: [] });
    await settle();
    expect(w.opens).toBe(1);
    expect(w.facts).toBe(1);
    const stop = await memo.watch("a", () => {});
    expect(await memo.get("a")).toEqual({ content: "c0", dirty: "d0" });
    expect(w.facts).toBe(1);
    stop();
  });

  test("a restored lease ends at its saved end, not a full linger later", async () => {
    const { w, memo } = world({ ms: 60_000, max: 4 });
    await memo.restoreLeases([
      { key: "a", kind: "warm", until: Date.now() + 20 },
    ]);
    expect(w.stops).toBe(0);
    await sleep(40);
    expect(w.stops).toBe(1);
  });

  test("a restored lease never lasts past a full linger", async () => {
    const { w, memo } = world({ ms: 20, max: 4 });
    await memo.restoreLeases([
      { key: "a", kind: "warm", until: Date.now() + 10 * 60_000 },
    ]);
    await sleep(40);
    expect(w.stops).toBe(1);
  });

  test("restore takes only the room left, keys a reader left first", async () => {
    const now = Date.now();
    const { w, memo } = world({ ms: 60_000, max: 3 });
    await memo.warm("held-now"); // takes one of the 3
    const before = w.opens;
    const out = await memo.restoreLeases([
      { key: "w-late", kind: "warm", until: now + 50_000 },
      { key: "l-early", kind: "left", until: now + 10_000 },
      { key: "l-late", kind: "left", until: now + 40_000 },
      { key: "w-early", kind: "warm", until: now + 5_000 },
    ]);
    expect(out.restored).toBe(2);
    expect(w.opens - before).toBe(2);
    expect(w.stops).toBe(0); // nothing evicted to make room
    const opens = w.opens;
    const held = [];
    for (const key of ["l-late", "l-early", "held-now"]) {
      held.push(await memo.watch(key, () => {}));
    }
    expect(w.opens).toBe(opens);
    const late = await memo.watch("w-late", () => {});
    expect(w.opens).toBe(opens + 1);
    for (const stop of [...held, late]) stop();
  });

  test("past the left records, the latest-ending warm one is restored first", async () => {
    const now = Date.now();
    const { w, memo } = world({ ms: 60_000, max: 2 });
    const out = await memo.restoreLeases([
      { key: "w-early", kind: "warm", until: now + 5_000 },
      { key: "w-late", kind: "warm", until: now + 50_000 },
      { key: "l", kind: "left", until: now + 1_000 },
    ]);
    expect(out.restored).toBe(2);
    const opens = w.opens;
    const late = await memo.watch("w-late", () => {});
    const left = await memo.watch("l", () => {});
    expect(w.opens).toBe(opens);
    const early = await memo.watch("w-early", () => {});
    expect(w.opens).toBe(opens + 1);
    late();
    left();
    early();
  });

  test("restore skips a key a reader watches now, and one a lease already holds", async () => {
    const now = Date.now();
    const { w, memo } = world({ ms: 60_000, max: 4 });
    const reader = await memo.watch("read", () => {});
    await memo.warm("leased");
    const out = await memo.restoreLeases([
      { key: "read", kind: "left", until: now + 60_000 },
      { key: "leased", kind: "left", until: now + 60_000 },
    ]);
    expect(out.restored).toBe(0);
    expect(w.opens).toBe(2);
    reader();
  });

  test("a record whose watch cannot open is reported failed, never thrown, and leaves no lease", async () => {
    const { w, memo } = world({ ms: 60_000, max: 1 });
    const h = heard(memo);
    w.openError = new Error("no checkout");
    const out = await memo.restoreLeases([
      { key: "k", kind: "left", until: Date.now() + 60_000 },
    ]);
    expect(out.restored).toBe(0);
    expect(out.failed.map((f) => f.key)).toEqual(["k"]);
    await settle();
    expect(h.last).toEqual([]);
    w.openError = null;
    await memo.warm("j"); // the room is free: j is the one lease
    await settle();
    expect(h.last.map((r) => r.key)).toEqual(["j"]);
  });

  test("restore without linger throws", async () => {
    const { memo } = world();
    await expect(memo.restoreLeases([])).rejects.toThrow("needs `linger`");
  });
});

describe("createWatchedMemo — a pass is the watch's own work", () => {
  // What the caller that opened or triggered the watch holds in its async
  // context (a warm-up's heavy-read slot, a read's gate lease).
  const caller = new AsyncLocalStorage<string>();
  // The root context, as the server installs it: a snapshot taken outside
  // every caller.
  const inRoot = AsyncLocalStorage.snapshot();
  beforeAll(() => {
    installAsyncContextRuntime({
      root: (fn) => inRoot(fn),
      capture: () => AsyncLocalStorage.snapshot(),
    });
  });
  afterAll(() => {
    installAsyncContextRuntime({
      root: (fn) => fn(),
      capture: () => (fn) => fn(),
    });
  });

  test("no pass runs in the context of the caller that opened or triggered it", async () => {
    const seen: (string | undefined)[] = [];
    let trigger!: () => void;
    const memo = createWatchedMemo<string, string>({
      name: "ctx",
      facts: async () => "f",
      signatureOf: async () => "s",
      compute: async () => {
        seen.push(caller.getStore());
        return "v";
      },
      changes: async (_key, t) => {
        trigger = () => t();
        return () => {};
      },
    });
    // Opened inside a caller (restoreLeases in a warm-up's slot): pass 1.
    const stop = await caller.run("warm-up", () => memo.watch("k", () => {}));
    await memo.get("k");
    // Triggered inside another caller: pass 2.
    caller.run("reader", () => trigger());
    await settle();
    await memo.get("k");
    stop();
    expect(seen).toEqual([undefined, undefined]);
  });
});
