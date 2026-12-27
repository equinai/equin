/**
 * The one serving code path (`serve-on.ts`) on a real `createResourceRuntime`
 * through the resource runtime's harness (a fake socket recording every
 * frame): an external collection's window, `:rows` and `all` subscribe and
 * ship keyed deltas on `notify`; every answer is checked against the row
 * schema; a silent collection has no `notify`; every window's rows carry a
 * minted `$key`. And `serveValueOn` per host mode: a `"db+external"` host
 * serves a db value, an `"external"` one refuses it (a cast past the types).
 */

import { describe, expect, test } from "bun:test";
import { z } from "zod";
import { fieldsToZodObject } from "@plugins/fields/core";
import { intField } from "@plugins/fields/plugins/int/plugins/config/core";
import { textField } from "@plugins/fields/plugins/text/plugins/config/core";
import { createHarness } from "@plugins/network/plugins/live/plugins/resource-runtime/core/testing";
import { entityRef } from "@plugins/infra/plugins/entities/core";
import { liveSetOverBudgetSink } from "@plugins/network/plugins/live/plugins/query-resource/core";
import { liveCollection } from "./live-collection";
import { liveValue } from "./live-value";
import { serveCollectionOn, serveValueOn } from "./serve-on";

const LISTED = { title: textField({ label: "Title" }) };
const CARRIED = { id: textField(), rank: intField() };
const F = { fields: LISTED, carry: { fields: CARRIED }, id: "id" } as const;
const RowSchema = fieldsToZodObject({ ...LISTED, ...CARRIED });
type Row = z.infer<typeof RowSchema>;

let seq = 0;
const key = (name: string) => `test.serve-on.${name}.${seq++}`;

const settle = async (h: ReturnType<typeof createHarness>) => {
  for (let i = 0; i < 5; i++) await h.tick();
};

/** An in-memory source: rows by id, read in rank order. */
function source(initial: Row[]) {
  const rows = new Map(initial.map((r) => [r.id, r]));
  const loads: string[] = [];
  const ordered = () => [...rows.values()].sort((a, b) => a.rank - b.rank);
  return {
    rows,
    loads,
    window: (limit: number) => {
      loads.push(`window:${limit}`);
      return ordered().slice(0, limit);
    },
    byIds: (ids: readonly string[]) => {
      loads.push(`rows:${ids.join(",")}`);
      return ids.flatMap((id) => {
        const r = rows.get(id);
        return r === undefined ? [] : [r];
      });
    },
    all: () => {
      loads.push("all");
      return ordered();
    },
  };
}

const windowCollection = (k: string) =>
  liveCollection(k, {
    ...F,
    sortable: ["rank", "title"],
    default: { orderBy: [["rank", "asc"]], limit: 10 },
    maxLimit: 50,
  });

/** `rank` is a number: its `$key` text, zero-padded so text order is its order. */
const keyText = { rank: (n: number) => String(n).padStart(4, "0") };

/** A row as a rank-ordered window ships it: with its minted `$key`. */
const keyed = (r: Row) => ({
  ...r,
  $key: JSON.stringify([keyText.rank(r.rank), r.id]),
});

const initial: Row[] = [
  { id: "a", title: "A", rank: 1 },
  { id: "b", title: "B", rank: 2 },
  { id: "c", title: "C", rank: 3 },
];

describe("serveCollectionOn — a window collection", () => {
  test("the window subscribes and a notify ships a keyed delta", async () => {
    const h = createHarness();
    const c = windowCollection(key("window"));
    const src = source(initial);
    const served = serveCollectionOn(h.runtime, c, {
      source: "external",
      changes: "notified",
      keyText,
      window: (q) => src.window(q.limit),
      rows: (ids) => src.byIds(ids),
    });
    expect(served.keys).toEqual([c.rows.key, c.key]);
    expect(served.groups).toBeNull();
    expect(served.count).toBeNull();

    await h.subscribe(c.key, c.window.defaultParams);
    const ack = h.frames.find((f) => f.kind === "sub-ack" && f.key === c.key);
    expect(ack?.value).toEqual(initial.map(keyed));

    src.rows.set("b", { id: "b", title: "B2", rank: 2 });
    served.notify();
    await settle(h);
    const pushes = h.pushesFor(c.key);
    expect(pushes.map((f) => f.kind)).toEqual(["delta"]);
    expect(pushes[0]!.upserts).toEqual([
      ["b", keyed({ id: "b", title: "B2", rank: 2 })],
    ]);
  });

  test("a source is told a reader's read from a re-read on a change", async () => {
    const h = createHarness();
    const c = windowCollection(key("cause"));
    const src = source(initial);
    const causes: string[] = [];
    const served = serveCollectionOn(h.runtime, c, {
      source: "external",
      changes: "notified",
      keyText,
      window: (q, read) => {
        causes.push(`window:${read.cause}`);
        return src.window(q.limit);
      },
      rows: (ids, read) => {
        causes.push(`rows:${read.cause}`);
        return src.byIds(ids);
      },
    });
    await h.subscribe(c.key, c.window.defaultParams);
    await h.subscribe(c.rows.key, c.rows.point.encode(["a"]));
    expect(causes.splice(0)).toEqual(["window:reader", "rows:reader"]);
    served.notify();
    await settle(h);
    expect(causes.splice(0).sort()).toEqual(["rows:change", "window:change"]);
    served.notify({ ids: ["a"] });
    await settle(h);
    expect(causes.splice(0).sort()).toEqual(["rows:change", "window:change"]);
    // Another tuple opened: its own reader's.
    await h.subscribe(c.key, { ...c.window.defaultParams, limit: "5" });
    expect(causes.splice(0)).toEqual(["window:reader"]);
    // An HTTP read is a reader's too.
    const params = { ...c.window.defaultParams, limit: "6" };
    const res = await h.runtime.handleResourceHttp(
      new Request(
        `http://test/api/resources/${c.key}?${new URLSearchParams(params)}`,
      ),
      { key: c.key },
    );
    expect(res.status).toBe(200);
    expect(causes).toEqual(["window:reader"]);
  });

  test(":rows subscribes, and notify({ ids }) re-reads only the tuples holding one", async () => {
    const h = createHarness();
    const c = windowCollection(key("rows"));
    const src = source(initial);
    const served = serveCollectionOn(h.runtime, c, {
      source: "external",
      changes: "notified",
      keyText,
      window: (q) => src.window(q.limit),
      rows: (ids) => src.byIds(ids),
    });
    await h.subscribe(c.rows.key, c.rows.point.encode(["a", "b"]));
    await h.subscribe(c.rows.key, c.rows.point.encode(["c"]));
    const ack = h.frames.find(
      (f) => f.kind === "sub-ack" && f.key === c.rows.key,
    );
    expect(ack?.value).toEqual([initial[0], initial[1]]);

    src.rows.set("a", { id: "a", title: "A2", rank: 1 });
    const at = src.loads.length;
    served.notify({ ids: ["a"] });
    await settle(h);
    // Only the tuple whose id set holds "a" re-read.
    expect(src.loads.slice(at)).toEqual(["rows:a,b"]);
    const pushes = h.pushesFor(c.rows.key);
    expect(pushes.map((f) => f.kind)).toEqual(["delta"]);
    expect(pushes[0]!.params).toEqual({ ids: "a,b" });
    expect(pushes[0]!.upserts).toEqual([
      ["a", { id: "a", title: "A2", rank: 1 }],
    ]);

    // A row it did not ask for is the source's bug.
    const bad = serveCollectionOn(
      createHarness().runtime,
      windowCollection(key("rows-bad")),
      {
        source: "external",
        changes: "notified",
        keyText,
        window: () => [],
        rows: () => [initial[2]!],
      },
    );
    await expect(bad.rows.load({ ids: "a" })).rejects.toThrow(
      /rows\(ids\) returned the id "c", which was not asked for/,
    );
  });

  test("notify({ ids }) re-reads a window holding one, and asks `touched` about the rest", async () => {
    const h = createHarness();
    const c = windowCollection(key("touched"));
    const src = source(initial);
    const asked: { ids: readonly string[]; ends: (string | null)[] }[] = [];
    let answer = false;
    const served = serveCollectionOn(h.runtime, c, {
      source: "external",
      changes: "notified",
      keyText,
      window: (q) => src.window(q.limit),
      rows: (ids) => src.byIds(ids),
      touched: (ids, windows) => {
        asked.push({ ids, ends: windows.map((w) => w.end?.id ?? null) });
        return windows.map(() => answer);
      },
    });
    const one = c.window.window.encode({ limit: 1 });
    const three = c.window.window.encode({ limit: 3 });
    await h.subscribe(c.key, one);
    await h.subscribe(c.key, three);

    // "c" is in `three`'s answer: it re-reads unasked; `one` ([a]) is asked,
    // and told no — it does not re-read.
    let at = src.loads.length;
    served.notify({ ids: ["c"] });
    await settle(h);
    expect(src.loads.slice(at)).toEqual(["window:3"]);
    expect(asked).toEqual([{ ids: ["c"], ends: ["a"] }]);

    // Told yes, it re-reads.
    answer = true;
    at = src.loads.length;
    served.notify({ ids: ["c"] });
    await settle(h);
    expect(src.loads.slice(at).sort()).toEqual(["window:1", "window:3"]);

    // notify() (any row) re-reads every window, asking nothing.
    const before = asked.length;
    at = src.loads.length;
    served.notify();
    await settle(h);
    expect(src.loads.slice(at).sort()).toEqual(["window:1", "window:3"]);
    expect(asked.length).toBe(before);
  });

  test("a window re-reads for an id ANY of its answers held, not only the last", async () => {
    // The answer its readers were sent may be an earlier one (two loads in
    // flight, or a read they were not sent), so every answer counts.
    const h = createHarness();
    const c = windowCollection(key("touched-union"));
    const src = source(initial);
    let asks = 0;
    const served = serveCollectionOn(h.runtime, c, {
      source: "external",
      changes: "notified",
      keyText,
      window: (q) => src.window(q.limit),
      rows: (ids) => src.byIds(ids),
      touched: (_ids, windows) => {
        asks++;
        return windows.map(() => false);
      },
    });
    const one = c.window.window.encode({ limit: 1 });
    await h.subscribe(c.key, one);
    // "a" leaves: the window held it, so it re-reads (now [b]).
    src.rows.delete("a");
    served.notify({ ids: ["a"] });
    await settle(h);
    // "a" again: no longer in the last answer, but an earlier one held it.
    const at = src.loads.length;
    served.notify({ ids: ["a"] });
    await settle(h);
    expect(src.loads.slice(at)).toEqual(["window:1"]);
    expect(asks).toBe(0);
  });

  test("without `touched`, notify({ ids }) re-reads every window", async () => {
    const h = createHarness();
    const c = windowCollection(key("untouched"));
    const src = source(initial);
    const served = serveCollectionOn(h.runtime, c, {
      source: "external",
      changes: "notified",
      keyText,
      window: (q) => src.window(q.limit),
      rows: (ids) => src.byIds(ids),
    });
    await h.subscribe(c.key, c.window.window.encode({ limit: 1 }));
    await h.subscribe(c.key, c.window.window.encode({ limit: 3 }));
    const at = src.loads.length;
    served.notify({ ids: ["c"] });
    await settle(h);
    expect(src.loads.slice(at).sort()).toEqual(["window:1", "window:3"]);
  });

  test("groups and a declared count are served through their own answers, checked", async () => {
    const h = createHarness();
    const k = key("groups");
    const c = liveCollection(k, {
      ...F,
      sortable: ["rank"],
      default: { orderBy: [["rank", "asc"]], limit: 10 },
      maxLimit: 50,
      count: true,
    });
    const served = serveCollectionOn(h.runtime, c, {
      source: "external",
      changes: { fixed: { reason: "a test fixture" } },
      keyText,
      window: () => initial,
      rows: () => [],
      groups: () => [
        { value: "A", count: 2 },
        { value: null, count: 1 },
      ],
      count: () => 3,
    });
    expect(served.keys).toEqual([
      c.rows.key,
      c.key,
      `${k}:groups`,
      `${k}:count`,
    ]);
    const groupParams = c.groups.groups.encode({ groupBy: "title" });
    expect(await served.groups!.load(groupParams)).toEqual([
      { value: "A", count: 2 },
      { value: null, count: 1 },
    ]);
    expect(await served.count!.load({})).toBe(3);
    // Never called — the assertions are the `@ts-expect-error`s.
    const typesOnly = () => {
      // @ts-expect-error — declared `count: true`: `count(q)` is required
      serveCollectionOn(h.runtime, c, {
        source: "external",
        changes: "notified",
        keyText,
        window: () => initial,
        rows: () => [],
      });
      // One line: TypeScript 6 reports a failed overload at the call,
      // TypeScript 7 at the field.
      const uncounted = windowCollection(key("t"));
      const served = {
        source: "external",
        changes: "notified",
        keyText,
        window: () => initial,
        rows: () => [],
      } as const;
      // @ts-expect-error — not declared `count: true`: no `count`
      serveCollectionOn(h.runtime, uncounted, { ...served, count: () => 0 });
    };
    expect(typeof typesOnly).toBe("function");
  });

  test("an answer that breaks the row schema fails loudly, naming the key and the field", async () => {
    const h = createHarness();
    const k = key("schema");
    const c = windowCollection(k);
    const served = serveCollectionOn(h.runtime, c, {
      source: "external",
      changes: "notified",
      keyText,
      window: () => [{ id: "a", title: 5, rank: 1 } as unknown as Row],
      rows: () => [],
    });
    await expect(served.window.load(c.window.defaultParams)).rejects.toThrow(
      `serveCollection("${k}"): window(q) row 0: field "title"`,
    );
    // An answer past the limit asked, and an id twice, fail the same way.
    const over = serveCollectionOn(h.runtime, windowCollection(key("over")), {
      source: "external",
      changes: "notified",
      keyText,
      window: () => initial,
      rows: () => [],
    });
    await expect(over.window.load({ limit: "2" })).rejects.toThrow(
      /returned 3 rows for at most 2/,
    );
    const twice = serveCollectionOn(h.runtime, windowCollection(key("twice")), {
      source: "external",
      changes: "notified",
      keyText,
      window: () => [initial[0]!, initial[0]!],
      rows: () => [],
    });
    await expect(twice.window.load({ limit: "10" })).rejects.toThrow(
      /returned the id "a" twice/,
    );
  });

  test("a silent collection has no notify — in its type, and at runtime", () => {
    const h = createHarness();
    const fixed = serveCollectionOn(h.runtime, windowCollection(key("fixed")), {
      source: "external",
      changes: { fixed: { reason: "a demo pack" } },
      keyText,
      window: () => initial,
      rows: () => [],
    });
    expect("notify" in fixed).toBe(false);
    expect(fixed.changes).toEqual({ fixed: { reason: "a demo pack" } });
    const immutable = serveCollectionOn(
      h.runtime,
      liveCollection(key("immutable-lookup"), { ...F }),
      {
        source: "external",
        changes: { immutable: { reason: "sha-keyed" } },
        rows: () => [],
      },
    );
    expect("notify" in immutable).toBe(false);
    const typesOnly = () => {
      // @ts-expect-error — a fixed collection is never told of a change
      fixed.notify();
    };
    expect(typeof typesOnly).toBe("function");
    // An empty reason, and a snapshot, throw for an untyped caller.
    expect(() =>
      serveCollectionOn(h.runtime, windowCollection(key("empty")), {
        source: "external",
        changes: { fixed: { reason: " " } },
        keyText,
        window: () => [],
        rows: () => [],
      }),
    ).toThrow(/`changes.fixed.reason` is empty/);
    expect(() =>
      serveCollectionOn(h.runtime, windowCollection(key("snap")), {
        source: "external",
        changes: { snapshot: { reason: "x" } } as never,
        keyText,
        window: () => [],
        rows: () => [],
      }),
    ).toThrow(/never a snapshot/);
  });
});

describe("serveCollectionOn — whileSubscribed and throttleMs", () => {
  test("one watcher for the collection: started by the first tuple of any resource, stopped by the last", async () => {
    const h = createHarness();
    const c = windowCollection(key("watch"));
    const src = source(initial);
    const events: string[] = [];
    let fire: (() => void) | undefined;
    const served = serveCollectionOn(h.runtime, c, {
      source: "external",
      changes: "notified",
      keyText,
      window: (q) => src.window(q.limit),
      rows: (ids) => src.byIds(ids),
      whileSubscribed: (notify) => {
        events.push("start");
        fire = () => notify();
        return () => {
          events.push("stop");
          fire = undefined;
        };
      },
    });
    expect(events).toEqual([]);
    await h.subscribe(c.key, c.window.defaultParams);
    const ids = c.rows.point.encode(["a"]);
    await h.subscribe(c.rows.key, ids);
    expect(events).toEqual(["start"]);

    // The watcher's notify is the collection's: every held tuple re-reads.
    src.rows.set("a", { id: "a", title: "A2", rank: 1 });
    fire!();
    await settle(h);
    expect(h.pushesFor(c.key).map((f) => f.kind)).toEqual(["delta"]);
    expect(h.pushesFor(c.rows.key).map((f) => f.kind)).toEqual(["delta"]);

    await h.unsub(c.key, c.window.defaultParams);
    expect(events).toEqual(["start"]);
    await h.unsub(c.rows.key, ids);
    expect(events).toEqual(["start", "stop"]);
    // A new span starts a new watcher.
    await h.subscribe(c.key, c.window.defaultParams);
    expect(events).toEqual(["start", "stop", "start"]);
    expect(typeof served.notify).toBe("function");
  });

  test("an async start is awaited before the first read", async () => {
    const h = createHarness();
    const c = windowCollection(key("watch-async"));
    const src = source(initial);
    let resolveStart: ((stop: () => void) => void) | undefined;
    serveCollectionOn(h.runtime, c, {
      source: "external",
      changes: "notified",
      keyText,
      window: (q) => src.window(q.limit),
      rows: (ids) => src.byIds(ids),
      whileSubscribed: () =>
        new Promise((resolve) => {
          resolveStart = resolve;
        }),
    });
    await h.subscribe(c.key, c.window.defaultParams);
    expect(src.loads).toEqual([]);
    resolveStart!(() => {});
    await settle(h);
    expect(src.loads).toEqual(["window:10"]);
  });

  test("throttleMs: a burst of notifies costs one re-read per window", async () => {
    const h = createHarness();
    const c = windowCollection(key("throttle"));
    const src = source(initial);
    const served = serveCollectionOn(h.runtime, c, {
      source: "external",
      changes: "notified",
      keyText,
      window: (q) => src.window(q.limit),
      rows: (ids) => src.byIds(ids),
      throttleMs: 20,
    });
    await h.subscribe(c.key, c.window.defaultParams);
    src.loads.length = 0;
    const burst = (tag: string) => {
      for (let i = 0; i < 5; i++) {
        src.rows.set("b", { id: "b", title: `${tag}${i}`, rank: 2 });
        served.notify();
      }
    };
    // Outside any window: the burst re-reads once, at once (leading edge).
    burst("A");
    await settle(h);
    expect(src.loads).toEqual(["window:10"]);
    // Inside the window that re-read opened: held until it elapses.
    burst("B");
    await settle(h);
    expect(src.loads).toEqual(["window:10"]);
    await new Promise((resolve) => setTimeout(resolve, 40));
    await settle(h);
    expect(src.loads).toEqual(["window:10", "window:10"]);
    expect(h.pushesFor(c.key)).toHaveLength(2);
  });

  test("a silent collection takes neither hook — in its type, and at runtime", () => {
    const h = createHarness();
    const typesOnly = () => {
      // One line: TypeScript 6 reports a failed overload at the call,
      // TypeScript 7 at the field.
      const silent = windowCollection(key("silent-types"));
      const fixed = {
        source: "external",
        changes: { fixed: { reason: "a demo pack" } },
        keyText,
        window: () => [],
        rows: () => [],
      } as const;
      // @ts-expect-error — no change signal to react to: `throttleMs` is a `"notified"` collection's
      serveCollectionOn(h.runtime, silent, { ...fixed, throttleMs: 10 });
    };
    expect(typeof typesOnly).toBe("function");
    expect(() =>
      serveCollectionOn(h.runtime, windowCollection(key("silent")), {
        source: "external",
        changes: { fixed: { reason: "a demo pack" } },
        keyText,
        window: () => [],
        rows: () => [],
        whileSubscribed: (() => () => {}) as never,
      }),
    ).toThrow(/`whileSubscribed` reacts to a change signal/);
    expect(() =>
      serveCollectionOn(h.runtime, windowCollection(key("bad-throttle")), {
        source: "external",
        changes: "notified",
        keyText,
        window: () => [],
        rows: () => [],
        throttleMs: 0,
      }),
    ).toThrow(/`throttleMs` 0 is not a positive number/);
  });
});

describe("serveCollectionOn — every window's $key", () => {
  test("rows carry a minted $key; a non-text order field needs keyText", async () => {
    const h = createHarness();
    const c = liveCollection(key("keyed"), {
      ...F,
      sortable: ["rank", "title"],
      default: { orderBy: [["rank", "desc"]], limit: 10 },
      maxLimit: 50,
    });
    const desc = [...initial].reverse();
    const served = serveCollectionOn(h.runtime, c, {
      source: "external",
      changes: "notified",
      keyText,
      window: () => desc,
      rows: () => [],
    });
    const rows = (await served.window.load(c.window.defaultParams)) as (Row & {
      $key: string | null;
    })[];
    expect(rows.map((r) => r.$key)).toEqual([
      JSON.stringify(["0003", "c"]),
      JSON.stringify(["0002", "b"]),
      JSON.stringify(["0001", "a"]),
    ]);
    // A cut: the rows past `after`, checked against it.
    const after = c.window.window.encode(undefined, {
      after: JSON.stringify(["0002", "b"]),
    });
    await expect(served.window.load(after)).rejects.toThrow(
      /window\(q\): item .* is outside the range asked/,
    );
    const typesOnly = () => {
      // @ts-expect-error — `rank` is a number: its `$key` text must be given
      serveCollectionOn(h.runtime, c, {
        source: "external",
        changes: "notified",
        window: () => desc,
        rows: () => [],
      });
    };
    expect(typeof typesOnly).toBe("function");
  });

  test("rows answered out of the order asked are refused", async () => {
    const h = createHarness();
    const c = liveCollection(key("key-order"), {
      ...F,
      sortable: ["title"],
      default: { orderBy: [["title", "asc"]], limit: 10 },
      maxLimit: 50,
    });
    const served = serveCollectionOn(h.runtime, c, {
      source: "external",
      changes: "notified",
      window: () => [initial[1]!, initial[0]!],
      rows: () => [],
    });
    await expect(served.window.load(c.window.defaultParams)).rejects.toThrow(
      /not in strictly ascending key order/,
    );
  });
});

describe("serveCollectionOn — an `all` collection", () => {
  test("pushes the whole set, and a notify ships a keyed delta", async () => {
    const h = createHarness();
    const c = liveCollection(key("all"), {
      ...F,
      all: {
        orderBy: [["rank", "asc"]],
        unbounded: { reason: "a test set", budget: 1000 },
      },
    });
    const src = source(initial);
    const served = serveCollectionOn(h.runtime, c, {
      source: "external",
      changes: "notified",
      all: () => src.all(),
      rows: (ids) => src.byIds(ids),
    });
    expect(served.keys).toEqual([c.rows.key, c.key]);
    await h.subscribe(c.key, {});
    const ack = h.frames.find((f) => f.kind === "sub-ack" && f.key === c.key);
    expect(ack?.value).toEqual(initial);

    src.rows.delete("a");
    served.notify();
    await settle(h);
    const pushes = h.pushesFor(c.key);
    expect(pushes.map((f) => f.kind)).toEqual(["delta"]);
    expect(pushes[0]!.deletes).toEqual(["a"]);
  });

  test("a capped set (`all: { max }`) answers up to its cap, and one row past it is a loud loader error", async () => {
    const c = liveCollection(key("all-max"), {
      ...F,
      all: { orderBy: [["rank", "asc"]], max: 3 },
    });
    expect(c.rows.point.maxIds).toBe(3);
    const src = source(initial);
    const served = serveCollectionOn(createHarness().runtime, c, {
      source: "external",
      changes: "notified",
      all: () => src.all(),
      rows: (ids) => src.byIds(ids),
    });
    expect(await served.all.load({})).toEqual(initial);
    src.rows.set("d", { id: "d", title: "D", rank: 4 });
    await expect(served.all.load({})).rejects.toThrow(
      /all\(\) returned 4 rows for at most 3/,
    );
  });

  test("a whole set (`unbounded: { reason, budget }`) past its budget is served, and reported", async () => {
    const c = liveCollection(key("all-budget"), {
      ...F,
      all: {
        orderBy: [["rank", "asc"]],
        unbounded: { reason: "three rows at most", budget: 3 },
      },
    });
    const src = source(initial);
    const served = serveCollectionOn(createHarness().runtime, c, {
      source: "external",
      changes: "notified",
      all: () => src.all(),
      rows: (ids) => src.byIds(ids),
    });
    const reported: unknown[] = [];
    liveSetOverBudgetSink.register((body) => reported.push(body));
    try {
      expect(await served.all.load({})).toEqual(initial);
      expect(reported).toEqual([]);
      src.rows.set("d", { id: "d", title: "D", rank: 4 });
      expect(await served.all.load({})).toHaveLength(4);
      expect(reported).toEqual([
        {
          key: c.key,
          params: {},
          rows: 4,
          budget: 3,
          reason: "three rows at most",
        },
      ]);
    } finally {
      liveSetOverBudgetSink.register(null);
    }
  });
});

describe("serveCollectionOn — `:rows` id sets are capped (`maxIds`)", () => {
  test("a tuple past the collection's maxIds is refused before any load", async () => {
    const c = liveCollection(key("max-ids"), { ...F, maxIds: 2 });
    const src = source(initial);
    const served = serveCollectionOn(createHarness().runtime, c, {
      source: "external",
      changes: "notified",
      rows: (ids) => src.byIds(ids),
    });
    expect(c.rows.point.maxIds).toBe(2);
    expect(await served.rows.load(c.rows.point.encode(["a", "b"]))).toEqual(
      initial.slice(0, 2),
    );
    expect(() => c.rows.point.encode(["a", "b", "c"])).toThrow(
      /3 ids, at most 2/,
    );
    await expect(served.rows.load({ ids: "a,b,c" })).rejects.toThrow(
      /3 ids, at most 2/,
    );
    expect(src.loads).toEqual(["rows:a,b"]);
  });

  test("defaults: a window's maxLimit, a lookup's LIVE_DEFAULT_MAX_IDS", () => {
    expect(windowCollection(key("w-default")).rows.point.maxIds).toBe(50);
    expect(liveCollection(key("l-default"), F).rows.point.maxIds).toBe(500);
  });
});

describe("serveCollectionOn — an exposing collection", () => {
  // The fold of the exposures served on the host — none on an external one —
  // so every row carries `$columns: {}`, and a source cannot spell a slice.
  // `from` an entity: its exposures fold into the rows (`exposes.base`).
  const itemsRef = entityRef("test_serve_on_items", { ...LISTED, ...CARRIED });
  const E = {
    from: itemsRef,
    pick: ["title"],
    carry: { pick: ["id", "rank"] },
    id: "id",
  } as const;
  const exposing = () =>
    liveCollection(key("exposing"), {
      ...E,
      all: {
        orderBy: [["rank", "asc"]],
        unbounded: { reason: "a test set", budget: 1000 },
      },
    });

  test("its rows carry an empty fold, through `all` and `:rows`", async () => {
    const c = exposing();
    const src = source(initial);
    const served = serveCollectionOn(createHarness().runtime, c, {
      source: "external",
      changes: { fixed: { reason: "a test set" } },
      all: () => src.all(),
      rows: (ids) => src.byIds(ids),
    });
    const folded = initial.map((r) => ({ ...r, $columns: {} }));
    expect(await served.all.load({})).toEqual(folded);
    expect(await served.rows.load(c.rows.point.encode(["b"]))).toEqual(
      folded.slice(1, 2),
    );
  });

  test("a window collection folds the same", async () => {
    const c = liveCollection(key("exposing-window"), {
      ...E,
      sortable: ["rank"],
      default: { orderBy: [["rank", "asc"]], limit: 10 },
      maxLimit: 50,
    });
    const src = source(initial);
    const served = serveCollectionOn(createHarness().runtime, c, {
      source: "external",
      changes: { fixed: { reason: "a test set" } },
      keyText,
      window: (q) => src.window(q.limit),
      rows: (ids) => src.byIds(ids),
    });
    expect(await served.window.load(c.window.defaultParams)).toEqual(
      initial.map((r) => ({ ...keyed(r), $columns: {} })),
    );
  });

  test("a source row carrying `$columns` is refused", async () => {
    const c = exposing();
    const served = serveCollectionOn(createHarness().runtime, c, {
      source: "external",
      changes: { fixed: { reason: "a test set" } },
      // A cast past `ExternalSourceRow`: a source spelling another plugin's slice.
      all: () =>
        initial.map((r) => ({ ...r, $columns: { slice: { f: 1 } } })) as Row[],
      rows: () => [],
    });
    await expect(served.all.load({})).rejects.toThrow(/carries "\$columns"/);
  });
});

describe("serveValueOn — per host mode", () => {
  const Count = z.object({ n: z.number() });

  test('a "db+external" host serves a db value (no notify)', async () => {
    const h = createHarness();
    const v = liveValue(key("db"), { schema: Count });
    const served = serveValueOn(
      h.runtime,
      v,
      { source: "db", loader: () => ({ n: 1 }) },
      { sources: "db+external" },
    );
    expect(served.source).toBe("db");
    expect("notify" in served).toBe(false);
    expect(await served.load({})).toEqual({ n: 1 });
  });

  test('an "external" host refuses a db value (a cast past the types)', () => {
    const h = createHarness();
    const v = liveValue(key("refused"), { schema: Count });
    expect(() =>
      serveValueOn(
        h.runtime,
        v,
        { source: "db", loader: () => ({ n: 1 }) } as never,
        { sources: "external" },
      ),
    ).toThrow(/this host serves only `source: "external"`/);
    // …and serves an external one, notified.
    const served = serveValueOn(
      h.runtime,
      liveValue(key("ext"), { schema: Count }),
      { source: "external", changes: "notified", loader: () => ({ n: 2 }) },
      { sources: "external" },
    );
    expect(typeof served.notify).toBe("function");
  });
});
