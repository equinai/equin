import {
  afterAll,
  beforeAll,
  beforeEach,
  describe,
  expect,
  test,
} from "bun:test";
import { AsyncLocalStorage } from "node:async_hooks";
import { readdirSync, readFileSync } from "node:fs";
import { sql } from "drizzle-orm";
import {
  installAsyncContextRuntime,
  installSpanContextRuntime,
  onSlowSpan,
  recordEntrySpan,
  type EntryContext,
} from "@plugins/infra/plugins/runtime-profiler/core";
import { type TestDb } from "@plugins/database/plugins/db-test-fixture/server/testing";
import { createMigratedTestDb } from "@plugins/database/plugins/db-test-fixture/plugins/migrated/server/testing";
import { ResourceRefusal } from "@plugins/network/plugins/live/plugins/resource-protocol/core";
import {
  clause,
  type Filter,
} from "@plugins/network/plugins/live/plugins/filter/core";
import {
  createFakeMailProvider,
  type FakeMailProviderOptions,
} from "@plugins/apps/plugins/mail/plugins/provider/server/testing";
import {
  MailRefusedError,
  MailUnreachableError,
  nativeMailboxId,
  roleMailboxId,
  threadIdKind,
} from "@plugins/apps/plugins/mail/plugins/provider/core";
import { mailThreads, type MailThreadRow } from "../../core";
import {
  createMailCache,
  type MailOpJob,
  type MailWindowQuery,
} from "./engine";

const INBOX = roleMailboxId("inbox");
/** The fake's declared slack in the skew test: twice the 170 s skew it holds, and more. */
const SKEW_SLACK_MS = 360_000;
const ana = { name: "Ana", address: "ana@x.test" };
const bo = { name: "Bo", address: "bo@x.test" };

let t: TestDb;
beforeAll(async () => {
  t = await createMigratedTestDb({ prefix: "mail_cache" });
});
afterAll(async () => {
  await t?.drop();
});
beforeEach(async () => {
  await t.db.execute(sql`delete from mail_accounts`);
});

/** `n` single-message inbox threads, one a minute, newest last: t1 is the oldest. */
function inboxThreads(n: number) {
  return Array.from({ length: n }, (_, i) => ({
    id: `t${i + 1}`,
    messages: [
      {
        id: `m${i + 1}`,
        date: new Date(Date.UTC(2026, 0, 1, 10, i)).toISOString(),
        from: i % 2 ? ana : bo,
        subject: `s${i + 1}`,
      },
    ],
  }));
}

function harness(opts: FakeMailProviderOptions) {
  const f = createFakeMailProvider(opts);
  let notified = 0;
  let mailboxesNotified = 0;
  let statusNotified = 0;
  const notifiedIds: string[][] = [];
  const background: unknown[] = [];
  const ops: MailOpJob[] = [];
  const cache = createMailCache({
    db: t.db,
    providers: () => ({ all: [f.definition], chosen: null }),
    refuse: (code, message) => mailThreads.refuse(code, message),
    notifyThreads: (ids) => {
      notified++;
      if (ids) notifiedIds.push([...ids].sort());
    },
    notifyMailboxes: () => mailboxesNotified++,
    notifyStatus: () => statusNotified++,
    changeSignal: () => ({
      push: { kind: "none" },
      everyMs: 30_000,
      idleEveryMs: 600_000,
      watching: true,
      ticking: true,
    }),
    onBackgroundError: (_what, err) => background.push(err),
    enqueueOp: async (job) => {
      ops.push(job);
    },
  });
  return {
    f,
    cache,
    /** The triage ops handed to the durable queue, not run yet. */
    ops,
    notified: () => notified,
    notifiedIds,
    mailboxesNotified: () => mailboxesNotified,
    statusNotified: () => statusNotified,
    background,
    /** The provider calls of `method` since the last `reset()`. */
    count: (method: string) =>
      f.calls.filter((c) => c.method === method).length,
    ids: (method: string) =>
      f.calls.filter((c) => c.method === method).reduce((n, c) => n + c.ids, 0),
    resetCalls: () => f.calls.splice(0),
  };
}

const inbox: Filter = clause("mailboxes", "hasAny", [INBOX]) as Filter;
const win = (
  o: Partial<MailWindowQuery> & { where?: Filter },
): MailWindowQuery => ({
  limit: 3,
  where: inbox,
  ...o,
});
const keyOf = (r: MailThreadRow) => [r.date.toISOString(), r.id] as const;
const ids = (rows: readonly MailThreadRow[]) => rows.map((r) => r.id);

async function settle(h: ReturnType<typeof harness>) {
  await h.cache.settled();
}

async function refusalOf(p: Promise<unknown>): Promise<string> {
  try {
    await p;
  } catch (err) {
    if (err instanceof ResourceRefusal) return err.code;
    throw err;
  }
  throw new Error("expected a refusal");
}

describe("mail cache: coverage and fill", () => {
  test("a cold window fills from the head: newest first, only the summaries it places", async () => {
    const h = harness({ threads: inboxThreads(10) });
    const rows = await h.cache.window(win({}));
    expect(ids(rows)).toEqual(["t10", "t9", "t8"]);
    expect(rows[0]!.date.toISOString()).toBe("2026-01-01T10:09:00.000Z");
    expect(h.count("listMessages")).toBe(1);
    // The window's three threads, plus the next one (its date moves the floor past the third).
    expect(h.ids("getThreads")).toBeLessThanOrEqual(25);
    await settle(h);
  });

  test("the next page is a key-range cut: listed from the floor down, no duplicate, no gap", async () => {
    const h = harness({ threads: inboxThreads(10) });
    const first = await h.cache.window(win({}));
    const second = await h.cache.window(win({ after: keyOf(first.at(-1)!) }));
    expect(ids(second)).toEqual(["t7", "t6", "t5"]);
    const third = await h.cache.window(
      win({ after: keyOf(second.at(-1)!), limit: 50 }),
    );
    expect(ids(third)).toEqual(["t4", "t3", "t2", "t1"]);
    await settle(h);
  });

  test("a covered window answers from Postgres: no list, no summary read", async () => {
    const h = harness({ threads: inboxThreads(10) });
    await h.cache.window(win({ limit: 5 }));
    await settle(h);
    h.resetCalls();
    const again = await h.cache.window(win({ limit: 5 }));
    expect(ids(again)).toEqual(["t10", "t9", "t8", "t7", "t6"]);
    expect(h.count("listMessages")).toBe(0);
    expect(h.count("getThreads")).toBe(0);
    await settle(h);
  });

  test("a current cached summary is not read again for another query (the version skip)", async () => {
    const h = harness({ threads: inboxThreads(6) });
    await h.cache.window(win({ limit: 6 }));
    await settle(h);
    h.resetCalls();
    // Another query over the same threads: listed, never re-read.
    const fromAna = await h.cache.window(
      win({ where: clause("from", "contains", "ana") as Filter, limit: 6 }),
    );
    expect(ids(fromAna)).toEqual(["t6", "t4", "t2"]);
    expect(h.count("listMessages")).toBeGreaterThan(0);
    expect(h.count("getThreads")).toBe(0);
    await settle(h);
  });

  test("exhaustion: a window past the end answers what there is, and the next page costs nothing", async () => {
    const h = harness({ threads: inboxThreads(4) });
    const all = await h.cache.window(win({ limit: 50 }));
    expect(ids(all)).toEqual(["t4", "t3", "t2", "t1"]);
    await settle(h);
    h.resetCalls();
    const past = await h.cache.window(
      win({ after: keyOf(all.at(-1)!), limit: 50 }),
    );
    expect(past).toEqual([]);
    expect(h.count("listMessages")).toBe(0);
    await settle(h);
  });

  test("a thread sits at its latest MATCHING message, not its latest message", async () => {
    const h = harness({
      threads: [
        {
          id: "old-unread",
          messages: [
            {
              id: "a",
              date: "2026-01-01T09:00:00Z",
              from: ana,
              subject: "x",
              unread: true,
            },
            {
              id: "b",
              date: "2026-01-01T12:00:00Z",
              from: bo,
              subject: "Re: x",
            },
          ],
        },
        {
          id: "mid-unread",
          messages: [
            {
              id: "c",
              date: "2026-01-01T10:00:00Z",
              from: bo,
              subject: "y",
              unread: true,
            },
          ],
        },
      ],
    });
    const unread = await h.cache.window(
      win({ where: clause("unread", "eq", true) as Filter, limit: 10 }),
    );
    expect(unread.map((r) => [r.id, r.date.toISOString()])).toEqual([
      ["mid-unread", "2026-01-01T10:00:00.000Z"],
      ["old-unread", "2026-01-01T09:00:00.000Z"],
    ]);
    // Read by id, no filter applies: the latest message.
    const [row] = await h.cache.rows(["old-unread"]);
    expect(row!.date.toISOString()).toBe("2026-01-01T12:00:00.000Z");
    await settle(h);
  });

  test("a message delivered hours after its date never hides the ones listed after it", async () => {
    // Main, 2026-12-03 (task-1796263572): "KDE Plasma 6.8 Beta 2", dated
    // Sep 24 13:20, reached Gmail at Sep 25 01:21 — so Gmail lists it above
    // the Sep 24 13:26–19:08 mail. A fill whose step placed it moved the
    // floor to its date, and the next fill listed from there: the threads in
    // between were never listed again, missing from the Inbox for good.
    const threads = inboxThreads(10);
    // t3 (10:02) is listed as if it arrived 12 h later: at the head.
    threads[2]!.messages[0] = {
      ...threads[2]!.messages[0]!,
      providerSkewMs: 12 * 3_600_000,
    } as never;
    for (const limit of [1, 2, 3, 4]) {
      await t.db.execute(sql`delete from mail_accounts`);
      const h = harness({ threads });
      const pages: string[] = [];
      let after: MailWindowQuery["after"];
      for (let i = 0; i < 20; i++) {
        const rows = await h.cache.window(win({ limit, after }));
        pages.push(...ids(rows));
        if (rows.length < limit) break;
        after = keyOf(rows.at(-1)!);
      }
      expect([limit, pages]).toEqual([
        limit,
        Array.from({ length: 10 }, (_, i) => `t${10 - i}`),
      ]);
      await settle(h);
    }
  });

  test("a late-delivered member a triage op re-checks stays a member while its date is below the floor", async () => {
    const threads = inboxThreads(10);
    threads[2]!.messages[0] = {
      ...threads[2]!.messages[0]!,
      providerSkewMs: 12 * 3_600_000,
    } as never;
    const h = harness({ threads });
    // The first page places t3 (listed first) with the head: its date sits
    // below the floor, so it is a member not shown yet.
    expect(ids(await h.cache.window(win({ limit: 2 })))).toEqual(["t10", "t9"]);
    await settle(h);
    // Marking it read re-checks its Inbox membership: it still matches, and
    // the list placed it above the floor, so it stays — no fill lists it again.
    await h.cache.apply(["t3"], { kind: "read", unread: false });
    await settle(h);
    const all = await h.cache.window(win({ limit: 20 }));
    expect(ids(all)).toEqual(
      Array.from({ length: 10 }, (_, i) => `t${10 - i}`),
    );
    await settle(h);
  });

  test("mail delivered late, dated below the floor, enters through the catch-up: no fill lists it again", async () => {
    const h = harness({ threads: inboxThreads(10) });
    expect(ids(await h.cache.window(win({ limit: 3 })))).toEqual([
      "t10",
      "t9",
      "t8",
    ]);
    await settle(h);
    // Dated 10:02:30, below the floor; delivered now, at the list's head.
    h.f.deliver("late", {
      id: "m-late",
      date: "2026-01-01T10:02:30Z",
      from: ana,
      subject: "late",
      providerSkewMs: 12 * 3_600_000,
    });
    await h.cache.sync();
    await settle(h);
    const all = await h.cache.window(win({ limit: 20 }));
    expect(ids(all)).toEqual([
      "t10",
      "t9",
      "t8",
      "t7",
      "t6",
      "t5",
      "t4",
      "late",
      "t3",
      "t2",
      "t1",
    ]);
    await settle(h);
  });

  test("a provider listing slightly out of date order (its own clock) misses nothing across pages", async () => {
    const threads = inboxThreads(60);
    // Every 7th thread is listed as if it came 2 min 50 s after its date —
    // above the next two or three threads in the provider's order. A fill
    // step that ends on one of them would claim coverage down to its date
    // and hide the threads it jumped over: the floor keeps the declared
    // slack above the last placed date. (Wherever the steps end, some skewed
    // thread sits at one of their edges.)
    threads.forEach((t, i) => {
      if (i % 7 === 3) {
        t.messages[0] = { ...t.messages[0]!, providerSkewMs: 170_000 } as never;
      }
    });
    // Several page sizes, each from a cold cache, so the fill's steps end
    // at many different threads.
    for (const limit of [2, 3, 4, 5, 6, 7, 9, 11]) {
      await t.db.execute(sql`delete from mail_accounts`);
      const h = harness({ threads, listOrderSlackMs: SKEW_SLACK_MS });
      const pages: string[] = [];
      let after: MailWindowQuery["after"];
      for (let i = 0; i < 40; i++) {
        const rows = await h.cache.window(win({ limit, after }));
        pages.push(...ids(rows));
        if (rows.length < limit) break;
        after = keyOf(rows.at(-1)!);
      }
      expect([limit, pages]).toEqual([
        limit,
        Array.from({ length: 60 }, (_, i) => `t${60 - i}`),
      ]);
      await settle(h);
    }
  });
});

describe("mail cache: touched (which open windows a thread change reaches)", () => {
  test("a window is reached only by a changed thread now in its range", async () => {
    const h = harness({ threads: inboxThreads(10) });
    const qa = win({});
    const a = await h.cache.window(qa);
    const qb = win({ after: keyOf(a.at(-1)!) });
    const b = await h.cache.window(qb);
    expect(ids(a)).toEqual(["t10", "t9", "t8"]);
    expect(ids(b)).toEqual(["t7", "t6", "t5"]);
    await settle(h);
    const open = [
      { q: qa, end: a.at(-1)! },
      { q: qb, end: b.at(-1)! },
    ];
    // Below both full pages, or in no query: neither is reached.
    expect(await h.cache.touched(["t3"], open)).toEqual([false, false]);
    expect(await h.cache.touched(["nope"], open)).toEqual([false, false]);
    // Inside the second page's range: only it.
    expect(await h.cache.touched(["t6"], open)).toEqual([false, true]);
    // New mail lands at the head: the first page is reached, not the second.
    h.f.deliver("t11", {
      id: "m11",
      date: "2026-01-02T08:00:00Z",
      from: ana,
      subject: "new",
    });
    await h.cache.sync();
    expect(await h.cache.touched(["t11"], open)).toEqual([true, false]);
    // A page short of its limit (no end) reaches to the end of the range;
    // with an end, a member past it is not reached.
    const qc = win({ after: keyOf(b.at(-1)!), limit: 50 });
    const c = await h.cache.window(qc);
    expect(ids(c)).toEqual(["t4", "t3", "t2", "t1"]);
    expect(await h.cache.touched(["t1"], [{ q: qc, end: null }])).toEqual([
      true,
    ]);
    expect(await h.cache.touched(["t1"], [{ q: qc, end: c[0]! }])).toEqual([
      false,
    ]);
    // A query the cache holds no row for: reached (it cannot say).
    const starred = win({
      where: clause("starred", "eq", true) as Filter,
    });
    expect(await h.cache.touched(["t1"], [{ q: starred, end: null }])).toEqual([
      true,
    ]);
    await settle(h);
  });
});

describe("mail cache: a window nobody is owed any more", () => {
  test("its fill stops at the next provider call, keeping every batch it committed", async () => {
    // task-1795724905-sk9a06: cold views the person had left kept filling
    // from Gmail, and the view they were on waited for the quota.
    const h = harness({ threads: inboxThreads(120) });
    const ac = new AbortController();
    const first = h.f.holdNext("getThreads", "foreground");
    const filling = h.cache.window(win({ limit: 100 }), { signal: ac.signal });
    await first.reached;
    const second = h.f.holdNext("getThreads", "foreground");
    first.release();
    await second.reached;
    // The person left: the second batch is already on its way, nothing after it.
    ac.abort(new Error("left"));
    second.release();
    const fillingErr = await filling.then(
      () => null,
      (err: unknown) => err,
    );
    expect(fillingErr).toEqual(new Error("left"));
    const calls = h.count("getThreads");
    expect(calls).toBe(2);
    const { n } = (
      await t.db.execute(sql`select count(*)::int as n from mail_query_members`)
    ).rows[0] as { n: number };
    // Both batches placed (50 threads each, minus the slack's last claim).
    expect(n).toBeGreaterThanOrEqual(50);

    // The next read resumes at the cut: only what the first one lacked.
    h.resetCalls();
    const rows = await h.cache.window(win({ limit: 100 }));
    expect(rows).toHaveLength(100);
    expect(h.ids("getThreads")).toBeLessThan(100 - 50 + 25);
    await settle(h);
  });

  test("a window left while it waited for its query's lock starts no fill", async () => {
    const h = harness({ threads: inboxThreads(10) });
    const ac = new AbortController();
    ac.abort(new Error("left"));
    const left = h.cache.window(win({}), { signal: ac.signal });
    const leftErr = await left.then(
      () => null,
      (err: unknown) => err,
    );
    expect(leftErr).toEqual(new Error("left"));
    expect(h.count("getThreads")).toBe(0);
    await settle(h);
  });
});

describe("mail cache: catch-up", () => {
  test("a locally maintained query re-checks changed threads per message: archive leaves, new mail enters", async () => {
    const h = harness({ threads: inboxThreads(4) });
    await h.cache.window(win({ limit: 10 }));
    await settle(h);
    await h.f.provider.archive(h.f.targets([threadIdKind.key("t3")]));
    h.f.deliver("t9", {
      id: "m9",
      date: "2026-01-02T08:00:00Z",
      from: ana,
      subject: "new",
    });
    const before = h.notified();
    await h.cache.catchUp();
    expect(h.notified()).toBeGreaterThan(before);
    h.resetCalls();
    const rows = await h.cache.window(win({ limit: 10 }));
    expect(ids(rows)).toEqual(["t9", "t4", "t2", "t1"]);
    // Answered from the cache: the catch-up kept the inbox itself.
    expect(h.count("listMessages")).toBe(0);
    await settle(h);
  });

  test("a provider-evaluated query a change may have moved answers cached, then re-lists and notifies", async () => {
    const h = harness({ threads: inboxThreads(4) });
    const fromAna = win({
      where: clause("from", "contains", "ana") as Filter,
      limit: 10,
    });
    expect(ids(await h.cache.window(fromAna))).toEqual(["t4", "t2"]);
    await settle(h);
    h.f.deliver(null, {
      id: "m7",
      date: "2026-01-02T08:00:00Z",
      from: ana,
      subject: "hi",
    });
    await h.cache.catchUp();
    // Unverified: the read answers what it holds…
    const stale = await h.cache.window(fromAna);
    expect(ids(stale)).toEqual(["t4", "t2"]);
    const before = h.notified();
    // …and the re-list it started brings the new thread.
    await settle(h);
    await new Promise((r) => setTimeout(r, 50));
    const fresh = await h.cache.window(fromAna);
    expect(fresh.length).toBe(3);
    expect(h.notified()).toBeGreaterThan(before);
    await settle(h);
  });

  test("a reset marks every summary stale and every query unverified, then re-lists", async () => {
    const h = harness({ threads: inboxThreads(3) });
    await h.cache.window(win({ limit: 10 }));
    await settle(h);
    h.f.expireHistory();
    await h.cache.catchUp();
    const [q] = (
      await t.db.execute(sql`select verified_cursor from mail_queries`)
    ).rows as {
      verified_cursor: string | null;
    }[];
    expect(q!.verified_cursor).toBeNull();
    const stale = (
      await t.db.execute(
        sql`select count(*)::int as n from mail_threads where stale`,
      )
    ).rows[0] as { n: number };
    expect(stale.n).toBe(3);
    // Still answered, from the cache.
    expect(ids(await h.cache.window(win({ limit: 10 })))).toEqual([
      "t3",
      "t2",
      "t1",
    ]);
    await settle(h);
  });
});

describe("mail cache: the sync step (the change signal's entry)", () => {
  const unread: Filter = clause("unread", "eq", true) as Filter;

  test("an account never read has nothing to sync: no provider call, no account made", async () => {
    const h = harness({ threads: inboxThreads(3) });
    await h.cache.sync();
    expect(h.f.calls).toEqual([]);
    expect(await h.cache.status()).toEqual({ kind: "none" });
  });

  test("a tick with no read applies the changes, notifies the changed threads and refreshes the counts", async () => {
    const h = harness({ threads: inboxThreads(4) });
    await h.cache.window(win({ limit: 10 }));
    await settle(h);
    const boxes = h.mailboxesNotified();
    await h.f.provider.archive(h.f.targets([threadIdKind.key("t2")]));
    h.f.deliver("t9", {
      id: "m9",
      date: "2026-01-02T08:00:00Z",
      from: ana,
      subject: "new",
    });
    h.notifiedIds.splice(0);
    h.resetCalls();
    await h.cache.sync();
    expect(h.notifiedIds).toEqual([["t2", "t9"]]);
    // The mailbox counts moved with them: relisted, notified.
    expect(h.count("listMailboxes")).toBe(1);
    expect(h.mailboxesNotified()).toBeGreaterThan(boxes);
    h.resetCalls();
    expect(ids(await h.cache.window(win({ limit: 10 })))).toEqual([
      "t9",
      "t4",
      "t3",
      "t1",
    ]);
    expect(h.count("listMessages")).toBe(0);
    await settle(h);
    // A tick where nothing moved: one change read, nothing re-read or notified.
    h.resetCalls();
    const before = h.notified();
    await h.cache.sync();
    expect(h.f.calls.map((c) => c.method)).toEqual(["changesSince"]);
    expect(h.notified()).toBe(before);
  });

  test("unread is kept per message: read leaves the Unread view, marked unread enters it", async () => {
    const h = harness({
      threads: inboxThreads(3).map((t) => ({
        ...t,
        messages: t.messages.map((m) => ({ ...m, unread: true })),
      })),
    });
    const view = win({ where: unread, limit: 10 });
    expect(ids(await h.cache.window(view))).toEqual(["t3", "t2", "t1"]);
    await settle(h);
    await h.f.provider.setFlags(h.f.targets([threadIdKind.key("t2")]), {
      unread: false,
    });
    await h.cache.sync();
    h.resetCalls();
    expect(ids(await h.cache.window(view))).toEqual(["t3", "t1"]);
    expect(h.count("listMessages")).toBe(0);
    await settle(h);
    await h.f.provider.setFlags(h.f.targets([threadIdKind.key("t2")]), {
      unread: true,
    });
    await h.cache.sync();
    h.resetCalls();
    expect(ids(await h.cache.window(view))).toEqual(["t3", "t2", "t1"]);
    expect(h.count("listMessages")).toBe(0);
    await settle(h);
  });

  test("a label-only change is laid over the cached summary with no re-read; a stale summary, or a new message, is re-read", async () => {
    const h = harness({ threads: inboxThreads(4) });
    const inboxView = win({ where: inbox, limit: 10 });
    expect(ids(await h.cache.window(inboxView))).toEqual([
      "t4",
      "t3",
      "t2",
      "t1",
    ]);
    await settle(h);
    // Made elsewhere: t2 archived, t3 starred, t4 archived — t4's summary
    // stale, so it is re-read; t1 gets a new message.
    await h.f.provider.archive(
      h.f.targets([threadIdKind.key("t2"), threadIdKind.key("t4")]),
    );
    await h.f.provider.setFlags(h.f.targets([threadIdKind.key("t3")]), {
      starred: true,
    });
    h.f.deliver("t1", {
      id: "m1b",
      date: "2026-01-05T08:00:00Z",
      from: ana,
      subject: "again",
    });
    await t.db.execute(
      sql`update mail_threads set stale = true where thread_id = 't4'`,
    );
    h.resetCalls();
    h.notifiedIds.splice(0);
    await h.cache.sync();
    // One summary read, of t1 and t4 together; t2 and t3 from history alone.
    expect(h.count("getThreads")).toBe(1);
    expect(h.ids("getThreads")).toBe(2);
    expect(h.notifiedIds.flat().sort()).toEqual(["t1", "t2", "t3", "t4"]);
    const rows = await h.cache.rows(["t2", "t3"]);
    expect(rows.map((r) => [r.id, r.mailboxes, r.starred])).toEqual([
      ["t2", [], false],
      ["t3", [roleMailboxId("inbox")], true],
    ]);
    // The Inbox, kept locally, re-checked on the relabels: no re-list.
    h.resetCalls();
    expect(ids(await h.cache.window(inboxView))).toEqual(["t1", "t3"]);
    expect(h.count("listMessages")).toBe(0);
    await settle(h);
  });

  test("threads purged at the provider cost no read: not cached, nothing; cached with every message deleted, dropped", async () => {
    // Main, 2026-12-27 08:05 UTC: some 45 threads Gmail had purged, none
    // cached, each read (40 units) to be told it is gone.
    const h = harness({
      threads: [
        ...Array.from({ length: 45 }, (_, i) => ({
          id: `p${i}`,
          messages: [
            {
              id: `pm${i}`,
              date: "2025-12-01T00:00:00Z",
              from: ana,
              subject: "old",
              mailboxes: [roleMailboxId("trash")],
            },
          ],
        })),
        ...inboxThreads(3),
      ],
    });
    const inboxView = win({ where: inbox, limit: 10 });
    await h.cache.window(inboxView);
    await settle(h);
    h.f.purge(Array.from({ length: 45 }, (_, i) => threadIdKind.key(`p${i}`)));
    h.f.purge([threadIdKind.key("t2")]);
    h.f.deliver("t9", {
      id: "m9",
      date: "2026-01-05T08:00:00Z",
      from: ana,
      subject: "new",
    });
    h.resetCalls();
    await h.cache.sync();
    // Only the new mail is read.
    expect(h.ids("getThreads")).toBe(1);
    h.resetCalls();
    expect(ids(await h.cache.window(inboxView))).toEqual(["t9", "t3", "t1"]);
    expect(h.count("listMessages")).toBe(0);
    const left = await t.db.execute(
      sql`select 1 from mail_threads where thread_id = 't2'`,
    );
    expect(left.rows).toHaveLength(0);
    await settle(h);
  });

  test("a cached thread that lost one message of two, or whose summary is stale, is re-read", async () => {
    const two = inboxThreads(3);
    two[0]!.messages.push({
      id: "m1b",
      date: "2026-01-01T12:00:00Z",
      from: ana,
      subject: "reply",
    });
    const h = harness({ threads: two });
    await h.cache.window(win({ limit: 10 }));
    await settle(h);
    h.f.deleteMessage("m1b");
    h.f.purge([threadIdKind.key("t2")]);
    await t.db.execute(
      sql`update mail_threads set stale = true where thread_id = 't2'`,
    );
    h.resetCalls();
    await h.cache.sync();
    expect(h.ids("getThreads")).toBe(2);
    expect(ids(await h.cache.window(win({ limit: 10 })))).toEqual(["t3", "t1"]);
    const [row] = await h.cache.rows(["t1"]);
    expect(row!.date).toEqual(new Date("2026-01-01T10:00:00Z"));
    await settle(h);
  });

  test("a thread read by an operation still in flight when its deletion is synced is read again", async () => {
    const h = harness({ threads: inboxThreads(2) });
    h.f.deliver("t1", {
      id: "m1b",
      date: "2026-01-01T12:00:00Z",
      from: ana,
      subject: "reply",
    });
    await h.cache.window(
      win({ limit: 1, where: clause("unread", "eq", true) as Filter }),
    );
    await settle(h);
    // The fill has asked for the summaries and is held at the provider.
    const held = h.f.holdNext("getThreads", "foreground");
    const filling = h.cache.window(win({ limit: 10 }));
    await held.reached;
    h.f.deleteMessage("m1b");
    h.resetCalls();
    await h.cache.sync();
    expect(h.ids("getThreads")).toBe(1);
    held.release();
    await filling;
    await settle(h);
  });

  test("a dropped thread is notified though a read after it in the step fails", async () => {
    const h = harness({ threads: inboxThreads(3) });
    await h.cache.window(win({ limit: 10 }));
    await settle(h);
    h.f.purge([threadIdKind.key("t2")]);
    h.f.deliver("t9", arrival(9));
    h.f.failNext("getThreads", new Error("read down"));
    h.notifiedIds.splice(0);
    await h.cache.sync();
    expect(h.notifiedIds).toEqual([["t2"]]);
    // Failing again, it has nothing new to say: no notify, so no loop
    // through the windows it would make re-read.
    h.f.failNext("getThreads", new Error("read down"));
    h.notifiedIds.splice(0);
    await h.cache.sync();
    expect(h.notifiedIds).toEqual([]);
    // The next step replays the page: the drop costs nothing, the mail enters.
    await h.cache.sync();
    expect(ids(await h.cache.window(win({ limit: 10 })))).toEqual([
      "t9",
      "t3",
      "t1",
    ]);
    await settle(h);
  });

  test("a point read of a thread not cached reads it from the provider and stores it", async () => {
    const h = harness({ threads: inboxThreads(3) });
    // No window was read: nothing is cached.
    h.resetCalls();
    const rows = await h.cache.rows(["t2", "t3"]);
    expect(rows.map((r) => r.id).sort()).toEqual(["t2", "t3"]);
    expect(h.count("getThreads")).toBe(1);
    expect(h.ids("getThreads")).toBe(2);
    // Stored: a second read asks the provider nothing.
    h.resetCalls();
    expect((await h.cache.rows(["t2"])).map((r) => r.id)).toEqual(["t2"]);
    expect(h.count("getThreads")).toBe(0);
    await settle(h);
  });

  test("an answer with more to come re-reads its relabels: its labels may be older than what is stored", async () => {
    const h = harness({ threads: inboxThreads(3), changesPageMax: 1 });
    await h.cache.window(win({ where: inbox, limit: 10 }));
    await settle(h);
    await h.f.provider.archive(
      h.f.targets([threadIdKind.key("t1"), threadIdKind.key("t2")]),
    );
    h.resetCalls();
    await h.cache.sync();
    // Two answers: the first (more to come) re-read, the last relabelled.
    expect(h.count("changesSince")).toBe(2);
    expect(h.ids("getThreads")).toBe(1);
    expect(ids(await h.cache.window(win({ where: inbox, limit: 10 })))).toEqual(
      ["t3"],
    );
    await settle(h);
  });

  test("a step failing after it applied changes still notifies them, and keeps the cursor so the next step re-reads the page", async () => {
    const h = harness({ threads: inboxThreads(3) });
    await h.cache.window(win({ limit: 10 }));
    await settle(h);
    await h.f.provider.archive(h.f.targets([threadIdKind.key("t1")]));
    h.f.failNext("listMailboxes", new Error("labels down"));
    h.notifiedIds.splice(0);
    await h.cache.sync();
    expect(h.notifiedIds).toEqual([["t1"]]);
    expect(h.background.length).toBe(1);
    h.resetCalls();
    await h.cache.sync();
    // The page is read again: the counts relisted this time.
    expect(h.count("listMailboxes")).toBe(1);
    expect(await h.cache.status()).toMatchObject({ syncFailure: null });
  });

  const arrival = (n: number) => ({
    id: `m${n}`,
    date: `2026-01-02T${String(n).padStart(2, "0")}:00:00Z`,
    from: ana,
    subject: `new ${n}`,
  });
  const cursors = async () => ({
    account: (
      (await t.db.execute(sql`select cursor from mail_accounts`)).rows[0] as {
        cursor: string;
      }
    ).cursor,
    queries: (
      (await t.db.execute(sql`select verified_cursor from mail_queries`))
        .rows as { verified_cursor: string | null }[]
    ).map((r) => r.verified_cursor),
  });

  test("a step cut off before its cursor is saved leaves every query as it was: the next one applies it whole, and later mail still enters", async () => {
    // Main, 2026-12-23 20:14 UTC (report-1798071667-zyj9bo): the queries had
    // moved to the new cursor and the account had not, so the next step took
    // them all for behind, unverified them, and from then on read no new mail.
    const h = harness({ threads: inboxThreads(3) });
    await h.cache.window(win({ limit: 10 }));
    await settle(h);
    const before = await cursors();
    expect(before.queries).toEqual([before.account]);
    h.f.deliver("t8", arrival(8));
    h.f.failNext(
      "listMailboxes",
      new MailUnreachableError("labels", new Error("ENETDOWN")),
    );
    await h.cache.sync();
    expect(await cursors()).toEqual(before);
    h.resetCalls();
    await h.cache.sync();
    h.f.deliver("t9", arrival(9));
    await h.cache.sync();
    const after = await cursors();
    expect(after.queries).toEqual([after.account]);
    // Kept by the steps alone: nothing re-listed.
    expect(ids(await h.cache.window(win({ limit: 10 })))).toEqual([
      "t9",
      "t8",
      "t3",
      "t2",
      "t1",
    ]);
    expect(h.count("listMessages")).toBe(0);
    await settle(h);
  });

  test("a thread archived while a step waits on the provider is not put back by it", async () => {
    // Opus review: memberships were judged on the summaries read before the
    // mailbox relist, a provider call that may wait on Gmail's quota.
    const h = harness({ threads: inboxThreads(3) });
    await h.cache.window(win({ limit: 10 }));
    await settle(h);
    h.f.deliver("t3", arrival(8));
    const held = h.f.holdNext("listMailboxes", "background");
    const step = h.cache.sync();
    await held.reached;
    await h.cache.apply(["t3"], { kind: "archive" });
    held.release();
    await step;
    expect(ids(await h.cache.window(win({ limit: 10 })))).toEqual(["t2", "t1"]);
    await settle(h);
  });

  test("new mail is read by the step it arrives in, whatever state the queries are in", async () => {
    const h = harness({ threads: inboxThreads(3) });
    await h.cache.window(win({ limit: 10 }));
    await settle(h);
    // Held back, so the summary can only come from the step itself.
    await t.db.execute(sql`delete from mail_queries`);
    h.f.deliver("t9", arrival(9));
    await h.cache.sync();
    const stored = (
      await t.db.execute(
        sql`select thread_id from mail_threads where thread_id = 't9'`,
      )
    ).rows;
    expect(stored.length).toBe(1);
    await settle(h);
  });

  test("a step leaves no locally maintained query unverified: it is re-listed with nobody reading", async () => {
    const h = harness({ threads: inboxThreads(3) });
    await h.cache.window(win({ limit: 10 }));
    await settle(h);
    // Mail an earlier step skipped: the cursor past it, the query unverified.
    h.f.deliver("t8", arrival(8));
    await t.db.execute(
      sql`update mail_accounts set cursor = ${await h.f.provider.currentCursor()}`,
    );
    await t.db.execute(sql`update mail_queries set verified_cursor = null`);
    await h.cache.sync();
    const [q] = (await t.db.execute(sql`select query_id from mail_queries`))
      .rows as { query_id: number }[];
    await h.cache.relistSettled(q!.query_id);
    const after = await cursors();
    expect(after.queries).toEqual([after.account]);
    h.resetCalls();
    expect(ids(await h.cache.window(win({ limit: 10 })))).toEqual([
      "t8",
      "t3",
      "t2",
      "t1",
    ]);
    expect(h.count("listMessages")).toBe(0);
    await settle(h);
  });

  test("a burst of signals folds: one step running, one trailing", async () => {
    const h = harness({ threads: inboxThreads(2) });
    await h.cache.window(win({ limit: 10 }));
    await settle(h);
    h.resetCalls();
    await Promise.all(Array.from({ length: 8 }, () => h.cache.sync()));
    expect(h.count("changesSince")).toBeLessThanOrEqual(2);
    expect(h.count("changesSince")).toBeGreaterThanOrEqual(1);
  });

  test("a reset from a tick re-reads what a view holds on its next read", async () => {
    const h = harness({ threads: inboxThreads(3) });
    await h.cache.window(win({ limit: 10 }));
    await settle(h);
    h.f.expireHistory();
    const before = h.notified();
    await h.cache.sync();
    expect(h.notified()).toBeGreaterThan(before);
    await h.f.provider.archive(h.f.targets([threadIdKind.key("t3")]));
    // The read answers the cache, the re-list it starts fixes it.
    await h.cache.window(win({ limit: 10 }));
    await settle(h);
    await new Promise((r) => setTimeout(r, 50));
    expect(ids(await h.cache.window(win({ limit: 10 })))).toEqual(["t2", "t1"]);
    await settle(h);
  });

  test("the status: synced, an offline step recorded (not reported), a fault recorded and reported, not connected recorded, each cleared by a success", async () => {
    const h = harness({ threads: inboxThreads(2) });
    await h.cache.window(win({ limit: 10 }));
    await settle(h);
    const synced = await h.cache.status();
    expect(synced).toMatchObject({
      kind: "account",
      address: "fake@example.com",
      connection: "connected",
      syncFailure: null,
    });
    expect(synced.kind === "account" && synced.syncedAt).toBeTruthy();
    const pushed = h.statusNotified();
    h.f.failNext(
      "changesSince",
      new MailUnreachableError("history", new Error("ENETDOWN")),
    );
    await h.cache.sync();
    expect(h.statusNotified()).toBeGreaterThan(pushed);
    expect(await h.cache.status()).toMatchObject({
      syncFailure: { kind: "offline" },
    });
    expect(h.background).toEqual([]);
    h.f.failNext("changesSince", new Error("boom"));
    await h.cache.sync();
    expect(await h.cache.status()).toMatchObject({
      syncFailure: { kind: "fault", message: "boom" },
    });
    expect(h.background.length).toBe(1);
    await h.cache.sync();
    expect(await h.cache.status()).toMatchObject({ syncFailure: null });
    // The connection as the last step found it: a revocation is recorded by
    // the next step, a reconnect cleared by the one after.
    h.f.setConnected(false);
    await h.cache.sync();
    expect(await h.cache.status()).toMatchObject({
      kind: "not-connected",
      address: "fake@example.com",
    });
    expect(h.background.length).toBe(1);
    h.f.setConnected(true);
    await h.cache.sync();
    expect(await h.cache.status()).toMatchObject({
      kind: "account",
      syncFailure: null,
    });
  });
});

describe("mail cache: a sync caller waits on the step's own entry", () => {
  // What runtime-profiler/server installs at boot: entries in an ALS, and the
  // root context outside every entry (where `detached` runs the step).
  const als = new AsyncLocalStorage<EntryContext>();
  beforeAll(() => {
    installSpanContextRuntime({
      run: (ctx, fn) => als.run(ctx, fn),
      current: () => als.getStore(),
    });
    installAsyncContextRuntime({
      root: (fn) => als.exit(fn),
      capture: () => AsyncLocalStorage.snapshot(),
    });
  });
  afterAll(() => {
    // Back to the recorder's defaults: no entry context, no root switch.
    installSpanContextRuntime({
      run: (_ctx, fn) => fn(),
      current: () => undefined,
    });
    installAsyncContextRuntime({
      root: (fn) => fn(),
      capture: () => (fn) => fn(),
    });
  });

  test("the step a tick starts is a named join on the tick, never its own time", async () => {
    const h = harness({ threads: inboxThreads(2) });
    await h.cache.window(win({ limit: 10 }));
    await settle(h);
    let waits: Record<string, number> | undefined;
    const sub = onSlowSpan(
      (span) => {
        if (span.label === "probe-tick") waits = { ...span.waits };
      },
      { thresholdMs: 0 },
    );
    try {
      await recordEntrySpan("bg", "probe-tick", () => h.cache.sync());
    } finally {
      sub.dispose();
    }
    expect(waits?.["coalesce:mail-cache-catch-up"]).toBeGreaterThanOrEqual(0);
  });
});

describe("mail cache: re-list", () => {
  test("a re-list that stops mid-way through the list's last page never marks the query exhausted", async () => {
    // 80 threads from Ana: one list page (100 messages) holds them all.
    const threads = Array.from({ length: 80 }, (_, i) => ({
      id: `a${String(i + 1).padStart(2, "0")}`,
      messages: [
        {
          id: `am${i + 1}`,
          date: new Date(Date.UTC(2026, 0, 1, 10, i)).toISOString(),
          from: ana,
          subject: `s${i + 1}`,
        },
      ],
    }));
    const h = harness({ threads });
    const fromAna = (limit: number, after?: MailWindowQuery["after"]) =>
      win({ where: clause("from", "contains", "ana") as Filter, limit, after });
    await h.cache.window(fromAna(10));
    await settle(h);
    h.f.deliver(null, {
      id: "new",
      date: "2026-01-02T08:00:00Z",
      from: ana,
      subject: "new",
    });
    await h.cache.catchUp();
    await h.cache.window(fromAna(10)); // unverified: starts the re-list
    const query_id = (
      (await t.db.execute(sql`select query_id from mail_queries`)).rows[0] as {
        query_id: number;
      }
    ).query_id;
    await h.cache.relistSettled(query_id);
    const exhausted = (
      (await t.db.execute(sql`select exhausted from mail_queries`)).rows[0] as {
        exhausted: boolean;
      }
    ).exhausted;
    expect(exhausted).toBe(false);
    // Every thread still reachable, page by page.
    const all: string[] = [];
    let after: MailWindowQuery["after"];
    for (let i = 0; i < 10; i++) {
      const rows = await h.cache.window(fromAna(20, after));
      all.push(...ids(rows));
      if (rows.length < 20) break;
      after = keyOf(rows.at(-1)!);
    }
    expect(all.length).toBe(81);
    await settle(h);
  });
});

describe("mail cache: the one-time repair of the date-floor bug's gaps", () => {
  /** The data migration main applies (D50 → A): every locally maintained query unverified. */
  function repairSql(): string {
    const dir = new URL(
      "../../../../../../../database/plugins/migrations/data/",
      import.meta.url,
    );
    const name = readdirSync(dir).find((f) =>
      f.endsWith("__mail_cache_relist_locally_maintained.sql"),
    );
    if (!name) throw new Error(`the repair migration is missing from ${dir}`);
    return readFileSync(new URL(name, dir), "utf8");
  }

  // Exhausted (re-listed whole), and covered only down to a floor (re-listed
  // down to it): the gap sits above the floor either way.
  for (const { exhausted, limit, gap } of [
    { exhausted: true, limit: 20, gap: ["t4", "t7"] },
    { exhausted: false, limit: 5, gap: ["t7", "t9"] },
  ])
    test(`a member the old date floor skipped is found again (${exhausted ? "exhausted" : "covered to a floor"}): the read answers what it holds, then a background re-list brings it`, async () => {
      const h = harness({ threads: inboxThreads(10) });
      const inboxView = win({ where: inbox, limit });
      const whole = ids(await h.cache.window(inboxView));
      expect(whole).toHaveLength(Math.min(limit, 10));
      await settle(h);
      expect(
        (
          (await t.db.execute(sql`select exhausted from mail_queries`))
            .rows[0] as { exhausted: boolean }
        ).exhausted,
      ).toBe(exhausted);
      // The state the date-floor bug left on main: a thread inside the covered
      // range that no fill ever listed, so it is no member — and coverage says
      // the range is whole, so nothing reads the provider for it again.
      await t.db.execute(
        sql`delete from mail_query_members where thread_id in (${gap[0]}, ${gap[1]})`,
      );
      const { query_id } = (
        await t.db.execute(
          sql`select query_id from mail_queries where locally_maintained`,
        )
      ).rows[0] as { query_id: number };
      await h.cache.relistSettled(query_id);
      h.resetCalls();
      const gapped = ids(await h.cache.window(inboxView));
      for (const id of gap) expect(gapped).not.toContain(id);
      await h.cache.relistSettled(query_id);
      // Verified: no re-list. (Covered to a floor, the window short of rows
      // fills below the floor at foreground — never back over the gap.)
      expect(
        h.f.calls.filter(
          (c) => c.method === "listMessages" && c.priority === "background",
        ),
      ).toHaveLength(0);

      await t.db.execute(sql.raw(repairSql()));

      // The next read answers the members it holds — never empty while the
      // re-list runs — and starts the re-list at background priority.
      h.resetCalls();
      expect(ids(await h.cache.window(inboxView))).toEqual(gapped);
      await h.cache.relistSettled(query_id);
      const lists = h.f.calls.filter((c) => c.method === "listMessages");
      expect(lists.length).toBeGreaterThan(0);
      expect(lists.every((c) => c.priority === "background")).toBe(true);
      expect(ids(await h.cache.window(inboxView))).toEqual(whole);
      // Verified again: the repair re-lists once, not on every read.
      h.resetCalls();
      await h.cache.window(inboxView);
      await h.cache.relistSettled(query_id);
      expect(h.count("listMessages")).toBe(0);
      await settle(h);
    });
});

describe("mail cache: re-list and foreground reads", () => {
  test("a person's read of a query never waits on its background re-list's provider calls", async () => {
    // report-1795721325-z5j6zz: a fill waited 27 s on the query's lock while
    // a re-list held it across background calls paced behind every
    // foreground one.
    const threads = Array.from({ length: 80 }, (_, i) => ({
      id: `a${String(i + 1).padStart(2, "0")}`,
      messages: [
        {
          id: `am${i + 1}`,
          date: new Date(Date.UTC(2026, 0, 1, 10, i)).toISOString(),
          from: ana,
          subject: `s${i + 1}`,
        },
      ],
    }));
    const h = harness({ threads });
    const fromAna = (limit: number, after?: MailWindowQuery["after"]) =>
      win({ where: clause("from", "contains", "ana") as Filter, limit, after });
    const head = await h.cache.window(fromAna(10));
    await settle(h);
    h.f.deliver(null, {
      id: "new",
      date: "2026-01-02T08:00:00Z",
      from: ana,
      subject: "new",
    });
    await h.cache.catchUp();
    // The background re-list's list call takes its time (Gmail's pacer).
    const held = h.f.holdNext("listMessages", "background");
    await h.cache.window(fromAna(10)); // unverified: starts the re-list
    await held.reached;
    const { query_id, floor_at } = (
      await t.db.execute(sql`select query_id, floor_at from mail_queries`)
    ).rows[0] as { query_id: number; floor_at: string | null };
    expect(floor_at).not.toBeNull(); // coverage ends at the first page's floor

    // A person pages past the coverage: a foreground fill of that query.
    h.resetCalls();
    let timer: ReturnType<typeof setTimeout> | undefined;
    const next = await Promise.race([
      h.cache.window(fromAna(60, keyOf(head.at(-1)!))),
      new Promise<"blocked">((r) => {
        timer = setTimeout(() => r("blocked"), 2_000);
      }),
    ]);
    clearTimeout(timer);
    expect(next).not.toBe("blocked");
    expect(
      h.f.calls.some(
        (c) => c.method === "listMessages" && c.priority === "foreground",
      ),
    ).toBe(true);

    // The held re-list's answer predates the fill that moved the query, so
    // it is not written; the read that filled asked for another re-list
    // (coalesced, after it), which lists the query as it stands now.
    h.resetCalls();
    held.release();
    await h.cache.relistSettled(query_id);
    // The trailing re-list listed again: the held one wrote nothing (had it
    // marked the query verified, the trailing one would have stopped there).
    expect(
      h.f.calls.filter(
        (c) => c.method === "listMessages" && c.priority === "background",
      ).length,
    ).toBeGreaterThanOrEqual(1);
    const { verified_cursor, cursor } = (
      await t.db.execute(
        sql`select q.verified_cursor, a.cursor from mail_queries q join mail_accounts a on a.id = q.account_id`,
      )
    ).rows[0] as { verified_cursor: string | null; cursor: string };
    expect(verified_cursor).toBe(cursor);
    expect((await h.cache.window(fromAna(1)))[0]!.subject).toBe("new");
    await settle(h);
  });
});

describe("mail cache: refusals", () => {
  test("not connected", async () => {
    const h = harness({ threads: inboxThreads(2) });
    h.f.setConnected(false);
    expect(await refusalOf(h.cache.window(win({})))).toBe("not-connected");
    expect(await refusalOf(h.cache.rows(["t1"]))).toBe("not-connected");
  });

  test("offline: an uncovered window is refused, a covered one still answers", async () => {
    const h = harness({ threads: inboxThreads(5) });
    await h.cache.window(win({ limit: 2 }));
    await settle(h);
    h.f.failNext(
      "listMessages",
      new MailUnreachableError("messages.list", new Error("ENETDOWN")),
    );
    expect(await refusalOf(h.cache.window(win({ limit: 50 })))).toBe(
      "offline-not-cached",
    );
    h.f.failNext(
      "changesSince",
      new MailUnreachableError("history", new Error("ENETDOWN")),
    );
    expect(ids(await h.cache.window(win({ limit: 2 })))).toEqual(["t5", "t4"]);
    await settle(h);
    // Offline in the background is not a failure to report.
    expect(h.background).toEqual([]);
  });

  test("offline, the connection uncheckable: the stored account still answers what is covered", async () => {
    const h = harness({ threads: inboxThreads(5) });
    await h.cache.window(win({ limit: 2 }));
    await settle(h);
    h.f.setConnected("unreachable");
    expect(ids(await h.cache.window(win({ limit: 2 })))).toEqual(["t5", "t4"]);
    h.f.failNext(
      "listMessages",
      new MailUnreachableError("messages.list", new Error("ENETDOWN")),
    );
    expect(await refusalOf(h.cache.window(win({ limit: 50 })))).toBe(
      "offline-not-cached",
    );
    expect((await h.cache.mailboxes()).length).toBeGreaterThan(0);
    await settle(h);
    // Nothing cached at all: refused, typed.
    await t.db.execute(sql`delete from mail_accounts`);
    expect(await refusalOf(h.cache.mailboxes())).toBe("offline-not-cached");
  });

  test("a rule the provider cannot run is refused, never dropped", async () => {
    const h = harness({ threads: inboxThreads(2) });
    expect(
      await refusalOf(
        h.cache.window(
          win({
            where: clause("mailboxes", "hasAny", [
              nativeMailboxId("Label_404"),
            ]) as Filter,
          }),
        ),
      ),
    ).toBe("filter-refused");
  });

  test("another address on the same account id is another mailbox: its cache is dropped", async () => {
    const h = harness({ threads: inboxThreads(2) });
    await h.cache.window(win({}));
    await settle(h);
    const other = harness({
      threads: inboxThreads(1),
      account: {
        accountId: "fake-account",
        address: "someone-else@example.com",
      },
    });
    expect(ids(await other.cache.window(win({})))).toEqual(["t1"]);
    await settle(other);
  });
});

describe("mail cache: held (the boot preload's cache-only answer)", () => {
  test("answers a covered window as window() does, with no provider call; anything else is not held", async () => {
    const h = harness({ threads: inboxThreads(5) });
    // Nothing cached: not held, and nothing asked of the provider.
    expect(await h.cache.held(win({ limit: 2 }))).toEqual({ held: false });
    expect(h.f.calls).toEqual([]);

    const covered = await h.cache.window(win({ limit: 2 }));
    await settle(h);
    h.resetCalls();
    expect(await h.cache.held(win({ limit: 2 }))).toEqual({
      held: true,
      rows: covered,
    });
    // Past coverage, or another query: not held (window() would fill).
    expect(await h.cache.held(win({ limit: 5 }))).toEqual({ held: false });
    expect(
      await h.cache.held(
        win({ limit: 2, where: clause("unread", "eq", true) as Filter }),
      ),
    ).toEqual({ held: false });
    expect(h.f.calls).toEqual([]);

    // The connection is never checked: held answers even when it cannot be.
    h.f.setConnected("unreachable");
    expect(await h.cache.held(win({ limit: 2 }))).toEqual({
      held: true,
      rows: covered,
    });
    expect(h.f.calls).toEqual([]);
  });
});

test("held writes nothing (a boot preload is not a use)", async () => {
  const h = harness({ threads: inboxThreads(3) });
  await h.cache.window(win({ limit: 2 }));
  await settle(h);
  await t.db.execute(
    sql`update mail_threads set last_used_at = '2026-01-01T00:00:00Z'`,
  );
  expect((await h.cache.held(win({ limit: 2 }))).held).toBe(true);
  const r = await t.db.execute(
    sql`select count(*)::int as n from mail_threads where last_used_at <> '2026-01-01T00:00:00Z'`,
  );
  expect((r.rows[0] as { n: number }).n).toBe(0);
});

describe("mail cache: triage (apply)", () => {
  const done: Filter = clause("mailboxes", "hasNone", [INBOX]) as Filter;

  test("an archive leaves the Inbox and enters Done in the cache at once, then reaches the provider through the queued job", async () => {
    const h = harness({ threads: inboxThreads(3) });
    const inboxView = win({ where: inbox, limit: 10 });
    const doneView = win({ where: done, limit: 10 });
    expect(ids(await h.cache.window(inboxView))).toEqual(["t3", "t2", "t1"]);
    expect(ids(await h.cache.window(doneView))).toEqual([]);
    await settle(h);
    h.resetCalls();
    h.notifiedIds.splice(0);
    await h.cache.apply(["t2"], { kind: "archive" });
    // The cache moved it with no provider call; the write is queued.
    expect(h.f.calls).toEqual([]);
    expect(h.notifiedIds).toEqual([["t2"]]);
    expect(ids(await h.cache.window(inboxView))).toEqual(["t3", "t1"]);
    expect(ids(await h.cache.window(doneView))).toEqual(["t2"]);
    expect(h.ops).toEqual([
      {
        accountId: expect.any(String),
        opId: expect.any(String),
        op: { kind: "archive" },
        targets: [{ thread: "t2", messages: ["m2"] }],
      },
    ]);
    await settle(h);
    h.resetCalls();
    await h.cache.applyAtProvider(h.ops[0]!);
    expect(h.count("archive")).toBe(1);
    // The provider's change agrees with the prediction: the next step keeps
    // it — the echo of the cache's own write applied with no re-read.
    await h.cache.sync();
    expect(h.count("getThreads")).toBe(0);
    expect(ids(await h.cache.window(inboxView))).toEqual(["t3", "t1"]);
    await settle(h);
  });

  test("labels and read go to the provider as label and flag writes", async () => {
    const h = harness({ threads: inboxThreads(2) });
    await h.cache.window(win({ where: inbox, limit: 10 }));
    await settle(h);
    await h.cache.apply(["t1"], { kind: "read", unread: true });
    await h.cache.apply(["t1"], { kind: "spam" });
    for (const job of h.ops) await h.cache.applyAtProvider(job);
    expect(h.f.calls.map((c) => c.method)).toContain("setFlags");
    expect(h.f.calls.map((c) => c.method)).toContain("setMailboxes");
    await h.cache.sync();
    const [row] = await h.cache.rows(["t1"]);
    expect(row!.unread).toBe(true);
    expect(row!.mailboxes).toEqual([roleMailboxId("spam")]);
    await settle(h);
  });

  test("an op that failed for good gives way to the provider's state, offline-safe", async () => {
    const h = harness({ threads: inboxThreads(2) });
    const inboxView = win({ where: inbox, limit: 10 });
    await h.cache.window(inboxView);
    await settle(h);
    await h.cache.apply(["t1"], { kind: "archive" });
    expect(ids(await h.cache.window(inboxView))).toEqual(["t2"]);
    // Gave up (never written): the database alone — the thread stale, the
    // Inbox unverified — so its next read re-lists it from the provider.
    h.f.setConnected("unreachable");
    await h.cache.restoreThreads(h.ops[0]!);
    h.f.setConnected(true);
    await h.cache.window(inboxView);
    const { query_id } = (
      await t.db.execute(
        sql`select query_id from mail_queries where provider_query not like '%-%' limit 1`,
      )
    ).rows[0] as { query_id: number };
    await h.cache.relistSettled(query_id);
    expect(ids(await h.cache.window(inboxView))).toEqual(["t2", "t1"]);
    await settle(h);
  });

  test("a re-list whose listing predates an op that landed meanwhile never puts the thread back", async () => {
    // Main, 2026-12-02 20:15 UTC: a Done all on a bundle landed while a slow
    // Inbox re-list was reading; its write put the 22 archived threads back
    // as Inbox members, drawn in the open bundle with no Done to offer.
    const h = harness({ threads: inboxThreads(3) });
    const inboxView = win({ where: inbox, limit: 10 });
    expect(ids(await h.cache.window(inboxView))).toEqual(["t3", "t2", "t1"]);
    await settle(h);
    const { query_id } = (
      await t.db.execute(sql`select query_id from mail_queries limit 1`)
    ).rows[0] as { query_id: number };
    // The Inbox unverified (its next read re-lists it), t1's summary stale
    // (the re-list re-reads it after listing — held there).
    await t.db.execute(
      sql`update mail_queries set verified_cursor = null where query_id = ${query_id}`,
    );
    await t.db.execute(
      sql`update mail_threads set stale = true where thread_id = ${threadIdKind.key("t1")}`,
    );
    const held = h.f.holdNext("getThreads", "background");
    await h.cache.window(inboxView); // starts the re-list
    await held.reached; // its listing (t1 still in the inbox) is read
    // The op is made and lands at the provider while the re-list waits.
    await h.cache.apply(["t1"], { kind: "archive" });
    await h.cache.applyAtProvider(h.ops[0]!);
    // Unverified, the op's own re-check takes t1 out at once.
    expect(ids(await h.cache.window(inboxView))).toEqual(["t3", "t2"]);
    held.release();
    await h.cache.relistSettled(query_id);
    expect(ids(await h.cache.window(inboxView))).toEqual(["t3", "t2"]);
    await settle(h);
  });

  test("a provider re-read before the op's write lands keeps the prediction", async () => {
    const h = harness({ threads: inboxThreads(2) });
    const inboxView = win({ where: inbox, limit: 10 });
    await h.cache.window(inboxView);
    await settle(h);
    await h.cache.apply(["t1"], { kind: "archive" });
    // Something else changes t1 at the provider (a read elsewhere): the
    // sync step re-reads it — still in the inbox there.
    await h.f.provider.setFlags(h.f.targets([threadIdKind.key("t1")]), {
      unread: true,
    });
    await h.cache.sync();
    expect(ids(await h.cache.window(inboxView))).toEqual(["t2"]);
    // The op lands: the pending entry is dropped, the provider agrees.
    await h.cache.applyAtProvider(h.ops[0]!);
    await h.cache.sync();
    expect(ids(await h.cache.window(inboxView))).toEqual(["t2"]);
    await settle(h);
  });
});

describe("mail cache: labels", () => {
  test("create under a parent, recolour by the palette's background, clear, refuse off-palette, delete lifts", async () => {
    const h = harness({ threads: inboxThreads(1) });
    const parent = await h.cache.createLabel({ path: "Travel" });
    const child = await h.cache.createLabel({ name: "Ski", parentId: parent });
    const byId = async () =>
      new Map((await h.cache.mailboxes()).map((m) => [m.id, m]));
    expect((await byId()).get(child)).toMatchObject({
      name: "Ski",
      parentId: parent,
    });

    // A background of the palette, any case: its pair is written.
    await h.cache.updateLabel(child, { kind: "color", background: "#16A766" });
    expect((await byId()).get(child)?.color).toEqual({
      background: "#16a766",
      text: "#ffffff",
    });
    await h.cache.updateLabel(child, { kind: "color", background: null });
    expect((await byId()).get(child)?.color).toBeNull();
    await expect(
      h.cache.updateLabel(child, { kind: "color", background: "#123456" }),
    ).rejects.toBeInstanceOf(MailRefusedError);
    await expect(
      h.cache.updateLabel(parent, { kind: "move", parentId: child }),
    ).rejects.toBeInstanceOf(MailRefusedError);

    await h.cache.deleteLabel(parent);
    const after = await byId();
    expect(after.has(parent)).toBe(false);
    expect(after.get(child)?.parentId).toBeNull();
  });
});

describe("mail cache: fills and covered reads", () => {
  /** 80 Inbox threads, t80 the newest. */
  const covered = async () => {
    const h = harness({ threads: inboxThreads(80) });
    const head = await h.cache.window(win({ limit: 10 }));
    await settle(h);
    return { h, head };
  };
  /** `p`, or "blocked" when it has not answered within 2 s. */
  async function within<T>(p: Promise<T>): Promise<T | "blocked"> {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const r = await Promise.race([
      p,
      new Promise<"blocked">((res) => {
        timer = setTimeout(() => res("blocked"), 2_000);
      }),
    ]);
    clearTimeout(timer);
    return r;
  }

  test("a read the coverage answers never waits on another read's fill held at the provider", async () => {
    // report-1795721325-z5j6zz (main, 2026-12-02 16:30 UTC): a person's
    // Inbox pages waited 15 s ×5 on the query's lock while a foreground fill
    // of the same query held it across a 14 s Gmail quota wait.
    const { h, head } = await covered();
    // A person scrolls past the coverage: its fill's list call is held (the
    // pacer's quota wait).
    const held = h.f.holdNext("listMessages", "foreground");
    const deeper = h.cache.window(
      win({ limit: 60, after: keyOf(head.at(-1)!) }),
    );
    await held.reached;
    // The covered head (a re-read after a notify, another tab) answers now.
    const again = await within(h.cache.window(win({ limit: 10 })));
    expect(again).not.toBe("blocked");
    expect(ids(again as MailThreadRow[])).toEqual(ids(head));
    // A covered range read (`until`) too.
    const range = await within(
      h.cache.window(win({ limit: 5, until: keyOf(head.at(-1)!) })),
    );
    expect(range).not.toBe("blocked");
    expect((range as MailThreadRow[]).length).toBe(5);
    // A second read short of the same coverage waits for the running fill
    // (it needs its rows) and lists nothing twice.
    const deeper2 = h.cache.window(
      win({ limit: 30, after: keyOf(head.at(-1)!) }),
    );
    held.release();
    const [rows, rows2] = await Promise.all([deeper, deeper2]);
    expect(ids(rows)).toEqual(
      Array.from({ length: 60 }, (_, i) => `t${70 - i}`),
    );
    expect(ids(rows2)).toEqual(ids(rows).slice(0, 30));
    await settle(h);
  });

  test("a fill's batch listed before a sync step's re-check is not written over it", async () => {
    // Opus review: a catch-up moves members without moving the floor; a
    // batch committed after it re-added a thread archived meanwhile, under a
    // query still marked verified (no re-list to correct it).
    const { h, head } = await covered();
    // The deeper fill has listed (t70 down) and waits on its summaries.
    const held = h.f.holdNext("getThreads", "foreground");
    const deeper = h.cache.window(
      win({ limit: 20, after: keyOf(head.at(-1)!) }),
    );
    await held.reached;
    // t65 is archived elsewhere; the sync step applies it meanwhile.
    await h.f.provider.archive(h.f.targets([threadIdKind.key("t65")]));
    await h.cache.catchUp();
    held.release();
    const rows = await deeper;
    expect(ids(rows)).not.toContain("t65");
    expect(ids(rows)).toEqual(
      Array.from({ length: 21 }, (_, i) => `t${70 - i}`).filter(
        (id) => id !== "t65",
      ),
    );
    await settle(h);
  });

  test("a fill whose coverage is cut back while it waits on the provider writes nothing over the cut and starts again", async () => {
    const { h, head } = await covered();
    const held = h.f.holdNext("listMessages", "foreground");
    const deeper = h.cache.window(
      win({ limit: 20, after: keyOf(head.at(-1)!) }),
    );
    await held.reached;
    // The summary cap cuts the coverage back meanwhile: floor raised just
    // above t75, its members at or below it dropped.
    const cut = new Date(Date.UTC(2026, 0, 1, 10, 74) + 1);
    await t.db.execute(
      sql`update mail_queries set floor_at = ${cut.toISOString()}, exhausted = false`,
    );
    await t.db.execute(
      sql`delete from mail_query_members where at <= ${cut.toISOString()}`,
    );
    held.release();
    const rows = await deeper;
    expect(ids(rows)).toEqual(
      Array.from({ length: 20 }, (_, i) => `t${70 - i}`),
    );
    // The coverage is whole again from the head down: no hole at the cut.
    const all = await h.cache.window(win({ limit: 30 }));
    expect(ids(all)).toEqual(
      Array.from({ length: 30 }, (_, i) => `t${80 - i}`),
    );
    await settle(h);
  });
});

describe("mail cache: correspondents (compose's recipient suggestions)", () => {
  const me = { name: "Me", address: "fake@example.com" };
  const cora = { name: "Cora Lee", address: "cora@x.test" };
  const news = { name: "Corner News", address: "news@corner.test" };
  const noreply = { name: "Co Bot", address: "noreply@co.test" };
  const at = (min: number) =>
    new Date(Date.UTC(2026, 0, 1, 10, min)).toISOString();

  test("matches an address or a name word, people written to first, the account and automated senders left out", async () => {
    const h = harness({
      threads: [
        // Three newsletters from Corner News.
        ...[1, 2, 3].map((i) => ({
          id: `n${i}`,
          messages: [
            {
              id: `nm${i}`,
              date: at(i),
              from: news,
              to: [me],
              subject: "news",
            },
          ],
        })),
        // One thread the account wrote to Cora in.
        {
          id: "c1",
          messages: [
            { id: "cm1", date: at(5), from: me, to: [cora], subject: "hi" },
          ],
        },
        {
          id: "b1",
          messages: [
            { id: "bm1", date: at(6), from: noreply, to: [me], subject: "bot" },
          ],
        },
      ],
    });
    await h.cache.window(win({ where: undefined, limit: 50 }));
    const got = await h.cache.correspondents("co");
    expect(got).toEqual({
      kind: "people",
      people: [
        { address: "cora@x.test", name: "Cora Lee", written: 1, threads: 1 },
        {
          address: "news@corner.test",
          name: "Corner News",
          written: 0,
          threads: 3,
        },
      ],
    });
    // A LIKE wildcard is taken literally.
    expect(await h.cache.correspondents("%")).toEqual({
      kind: "people",
      people: [],
    });
    await settle(h);
  });

  test("none before the cache holds an account", async () => {
    const h = harness({ threads: [] });
    expect(await h.cache.correspondents("a")).toEqual({ kind: "none" });
  });
});
