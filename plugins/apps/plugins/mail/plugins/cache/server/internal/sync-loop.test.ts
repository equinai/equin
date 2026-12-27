/**
 * The cache behind the real live runtime (`serveCollectionOn` on the resource
 * runtime's harness, a fake mail provider): what a sync step's own notify
 * makes the open windows do, and what a thread whose content and summary keep
 * disagreeing makes the open windows and the reader do. Served as `served.ts`
 * serves it, minus the throttle.
 */
import {
  afterAll,
  beforeAll,
  beforeEach,
  describe,
  expect,
  test,
} from "bun:test";
import { sql } from "drizzle-orm";
import { type TestDb } from "@plugins/database/plugins/db-test-fixture/server/testing";
import { createMigratedTestDb } from "@plugins/database/plugins/db-test-fixture/plugins/migrated/server/testing";
import { serveCollectionOn } from "@plugins/network/plugins/live/core";
import { createHarness } from "@plugins/network/plugins/live/plugins/resource-runtime/core/testing";
import { createFakeMailProvider } from "@plugins/apps/plugins/mail/plugins/provider/server/testing";
import { mailInboxView, mailThreads } from "../../core";
import { createMailCache } from "./engine";

let t: TestDb;
beforeAll(async () => {
  t = await createMigratedTestDb({ prefix: "mail_sync_loop" });
});
afterAll(async () => {
  await t?.drop();
});
beforeEach(async () => {
  await t.db.execute(sql`delete from mail_accounts`);
});

/** Laps after which a loop is proven and its cause stops (the relist's failure, the mismatch), so the test ends. */
const LAPS_MAX = 6;

const mail = (n: number) => ({
  id: `m${n}`,
  date: new Date(Date.UTC(2026, 0, 1, 10, n)).toISOString(),
  from: { name: "Ana", address: "ana@x.test" },
  subject: `s${n}`,
});

function served(opts: { prefetch?: number } = {}) {
  const f = createFakeMailProvider({
    threads: [1, 2, 3].map((n) => ({ id: `t${n}`, messages: [mail(n)] })),
  });
  const notified: string[] = [];
  /** The open reader (`openReader`): re-read on each notify of its thread, as `mail.thread` is. */
  let reader: { id: string; reads: number; last: Promise<void> } | null = null;
  const readAgain = () => {
    const r = reader!;
    r.reads++;
    r.last = r.last.then(async () => void (await cache.thread(r.id)));
  };
  const h = createHarness();
  const failures: unknown[] = [];
  let failing = false;
  const armFailure = () =>
    f.failNext("listMailboxes", new Error("labels down"));
  const cache = createMailCache({
    db: t.db,
    providers: () => ({ all: [f.definition], chosen: null }),
    refuse: (code, message) => mailThreads.refuse(code, message),
    notifyThreads: (ids) => {
      notified.push(...(ids ?? ["*"]));
      // A loop is proven: the thread's content agrees again, so it ends.
      if (notified.filter((id) => id === "t2").length >= LAPS_MAX)
        f.hideFromContent("t2", []);
      threads.notify(ids === undefined ? undefined : { ids: [...ids] });
      if (reader && (ids === undefined || ids.includes(reader.id))) readAgain();
    },
    ...(opts.prefetch === undefined
      ? {}
      : { prefetch: { perRun: () => opts.prefetch! } }),
    notifyMailboxes: () => {},
    notifyStatus: () => {},
    changeSignal: () => ({
      push: { kind: "none" },
      everyMs: 30_000,
      idleEveryMs: null,
      watching: true,
      ticking: true,
    }),
    onBackgroundError: (_what, err) => {
      failures.push(err);
      if (failing && failures.length < LAPS_MAX) armFailure();
    },
    enqueueOp: async () => {},
  });
  let windowReads = 0;
  let reading = 0;
  const threads = serveCollectionOn(h.runtime, mailThreads, {
    source: "external",
    changes: "notified",
    window: async (q, read) => {
      windowReads++;
      reading++;
      try {
        return await cache.window(q, read);
      } finally {
        reading--;
      }
    },
    touched: (ids, windows) => cache.touched(ids, windows),
    rows: (ids) => cache.rows(ids),
    keyText: { date: (d: Date) => d.toISOString() },
  });
  return {
    f,
    h,
    cache,
    threads,
    failures,
    /** Every mailbox relist fails from now on, until told otherwise (or `LAPS_MAX`). */
    failRelists() {
      failing = true;
      armFailure();
    },
    windowReads: () => windowReads,
    notified,
    openReader(id: string) {
      reader = { id, reads: 0, last: Promise.resolve() };
      readAgain();
    },
    readerReads: () => reader!.reads,
    open: (tab: number) =>
      h.subscribe(
        mailThreads.key,
        mailThreads.window.window.encode({ ...mailInboxView, limit: 10 + tab }),
      ),
    calls: (method: string) =>
      f.calls.filter((c) => c.method === method).length,
    /** The ids of every row the open windows were pushed. */
    pushed: () =>
      h
        .pushesFor(mailThreads.key)
        .flatMap((p) => p.upserts ?? [])
        .map(([id]) => id),
    /** Nothing more happens: no window read running, and none started nor any provider call for 200 ms. */
    async quiet() {
      for (let seen = -1; ;) {
        const now = windowReads + f.calls.length + failures.length;
        if (now === seen && reading === 0) return;
        seen = now;
        await new Promise((r) => setTimeout(r, 200));
        await cache.settled();
        if (opts.prefetch !== undefined) await cache.prefetchSettled();
        await reader?.last;
      }
    },
  };
}

describe("mail cache: a sync step's own notify starts no other step", () => {
  test("a step whose mailbox relist keeps failing runs once per trigger with a window open, and the reply it read shows", async () => {
    const s = served();
    await s.open(0);
    await s.quiet();
    // A reply on a thread the window shows: a change that reaches it.
    s.f.deliver("t2", mail(9));
    s.failRelists();
    s.f.calls.splice(0);
    const reads = s.windowReads();

    await s.cache.sync();
    await s.quiet();
    // The window re-read, and drew the reply though the step failed.
    expect(s.windowReads()).toBeGreaterThan(reads);
    expect(s.pushed()).toContain("t2");
    expect({
      steps: s.calls("changesSince"),
      threadReads: s.calls("getThreads"),
      relists: s.calls("listMailboxes"),
      reported: s.failures.length,
    }).toEqual({ steps: 1, threadReads: 1, relists: 1, reported: 1 });

    // The next real triggers try again, each reported once: a signal …
    await s.cache.sync();
    await s.quiet();
    expect(s.calls("changesSince")).toBe(2);
    expect(s.failures.length).toBe(2);
    // … and a view the user opens.
    await s.open(1);
    await s.quiet();
    expect(s.calls("changesSince")).toBe(3);
    expect(s.failures.length).toBe(3);
  });

  test("another account met by an open window's re-read (a provider switch) runs its first step", async () => {
    const s = served();
    await s.open(0);
    await s.quiet();
    // The switch drops the old account's row; the open windows are notified.
    await t.db.execute(sql`delete from mail_accounts`);
    s.f.calls.splice(0);
    s.threads.notify();
    await s.quiet();
    expect(s.calls("changesSince")).toBe(1);
    const status = await s.cache.status();
    expect(status.kind === "account" && status.syncedAt).toBeTruthy();
  });
});

describe("mail cache: a thread whose content and summary keep disagreeing", () => {
  /** t2 holds m2 and m9, unread; its content never lists m9. */
  function disagreeing(opts: { prefetch?: number } = {}) {
    const s = served(opts);
    s.f.deliver("t2", { ...mail(9), unread: true });
    s.f.hideFromContent("t2", ["m9"]);
    return s;
  }
  const contentReads = (s: ReturnType<typeof served>) =>
    s.calls("getThreadContent");
  const mismatches = (s: ReturnType<typeof served>) =>
    s.failures.map((e) => (e as Error).message);

  test("prefetch reads it once per view read, not again by itself", async () => {
    const s = disagreeing({ prefetch: 25 });
    await s.open(0);
    await s.quiet();
    expect(contentReads(s)).toBe(1);
    expect(s.notified).not.toContain("t2");
    // Once may be one answer lagging behind the other: not reported yet.
    expect(mismatches(s)).toEqual([]);

    // Each other view read tries it once more; lasting, it is reported once.
    await s.open(1);
    await s.quiet();
    expect(contentReads(s)).toBe(2);
    expect(mismatches(s)).toHaveLength(1);
    await s.open(2);
    await s.quiet();
    expect(contentReads(s)).toBe(3);
    expect(mismatches(s)).toHaveLength(1);
  });

  test("the reader reads it once, shows the content read, and reports counts only", async () => {
    const s = disagreeing();
    await s.open(0);
    await s.quiet();
    s.notified.splice(0);
    s.openReader("t2");
    await s.quiet();
    expect(s.readerReads()).toBe(1);
    expect(contentReads(s)).toBe(1);
    expect(s.notified).not.toContain("t2");

    const read = await s.cache.thread("t2");
    expect(read.content.messages.map((m) => String(m.id))).toEqual(["m2"]);
    expect(mismatches(s)).toHaveLength(1);
    expect(mismatches(s)[0]).toContain(
      "1 in the content, 2 in the summary, 0 only in the content, 1 only in the summary",
    );
    expect(mismatches(s)[0]).not.toMatch(/ana|s2|s9|m2|m9/i);
  });

  test("a real change is still picked up: a reply re-reads the open reader once, the mismatch lasting", async () => {
    const s = disagreeing();
    await s.open(0);
    s.openReader("t2");
    await s.quiet();
    s.f.deliver("t2", mail(12));
    await s.cache.sync();
    await s.quiet();
    expect(s.readerReads()).toBe(2);
    expect(contentReads(s)).toBe(2);
    const read = await s.cache.thread("t2");
    expect(read.content.messages.map((m) => String(m.id))).toEqual([
      "m2",
      "m12",
    ]);
  });

  test("content that only lagged: the fetch that agrees again re-reads the open reader once, and reports nothing", async () => {
    const s = disagreeing({ prefetch: 25 });
    s.openReader("t2");
    await s.quiet();
    const reads = s.readerReads();
    s.notified.splice(0);
    // The provider caught up; a view read's prefetch fetches the thread again.
    s.f.hideFromContent("t2", []);
    await s.open(0);
    await s.quiet();
    expect(s.notified.filter((id) => id === "t2")).toHaveLength(1);
    expect(s.readerReads()).toBe(reads + 1);
    const before = contentReads(s);
    const read = await s.cache.thread("t2");
    expect(read.content.messages.map((m) => String(m.id))).toEqual([
      "m2",
      "m9",
    ]);
    expect(contentReads(s)).toBe(before);
    expect(s.failures).toEqual([]);
  });

  test("a re-read that finds the thread moved still notifies it once, and reports nothing", async () => {
    const s = served();
    s.f.deliver("t2", mail(9));
    await s.open(0);
    await s.quiet();
    s.notified.splice(0);
    // Landed since the summary: the content holds it, the cached summary not.
    s.f.deliver("t2", mail(12));
    s.openReader("t2");
    await s.quiet();
    expect(s.notified.filter((id) => id === "t2")).toHaveLength(1);
    expect(s.pushed()).toContain("t2");
    expect(contentReads(s)).toBe(1);
    expect(s.failures).toEqual([]);
  });
});
