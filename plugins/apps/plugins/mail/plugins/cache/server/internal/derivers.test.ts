import {
  afterAll,
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  test,
} from "bun:test";
import { sql } from "drizzle-orm";
import { type TestDb } from "@plugins/database/plugins/db-test-fixture/server/testing";
import { createMigratedTestDb } from "@plugins/database/plugins/db-test-fixture/plugins/migrated/server/testing";
import {
  and as fAnd,
  clause,
  or as fOr,
  type Filter,
} from "@plugins/network/plugins/live/plugins/filter/core";
import { createFakeMailProvider } from "@plugins/apps/plugins/mail/plugins/provider/server/testing";
import {
  roleMailboxId,
  type ThreadSummary,
} from "@plugins/apps/plugins/mail/plugins/provider/core";
import { mailInboxView, mailThreads, type MailDerivedRow } from "../../core";
import type { LiveWhereOf } from "@plugins/network/plugins/live/core";
import { createMailCache, splitWhere, type MailWindowQuery } from "./engine";
import { defineMailRowDeriver } from "./derivers";
import {
  StoredSummarySchema,
  storedSchemaCurrent,
  storeSummary,
} from "./stored-summary";

// Row derivers and the provider / residual split (Mail v2 design §3): a
// deriver hears every summary the cache writes and answers the derived
// columns; a window's filter on them is checked per row over the provider
// part's members, its coverage the provider part's. On a throwaway database
// over the fake provider.

const INBOX = roleMailboxId("inbox");
const inbox = clause("mailboxes", "hasAny", [INBOX]) as Filter;
const code = clause("bundle", "eq", "code") as Filter;

describe("splitWhere", () => {
  test("splits a conjunction into the provider part and the residual", () => {
    const split = splitWhere(fAnd(inbox, code) as Filter);
    expect(split).toEqual({ kind: "split", provider: inbox, residual: code });
  });
  test("a filter wholly on one side leaves the other undefined", () => {
    expect(splitWhere(inbox)).toEqual({
      kind: "split",
      provider: inbox,
      residual: undefined,
    });
    expect(splitWhere(code)).toEqual({
      kind: "split",
      provider: undefined,
      residual: code,
    });
    expect(splitWhere(undefined)).toEqual({
      kind: "split",
      provider: undefined,
      residual: undefined,
    });
  });
  test("an or mixing both sides has no split", () => {
    const split = splitWhere(fOr(inbox, code) as Filter);
    expect(split.kind).toBe("mixed");
  });
});

describe("stored summaries: the schema version", () => {
  test("a summary stored before versions loads with no sender or list headers, and is not current", () => {
    const s = storeSummary({
      id: "t" as never,
      version: "1" as never,
      subject: "s",
      snippet: "",
      participants: [],
      recipients: [],
      lastMessageAt: new Date(0),
      messageCount: 1,
      mailboxes: [],
      unread: false,
      starred: false,
      hasAttachments: false,
      hasDraft: false,
      messages: [
        {
          id: "m" as never,
          date: new Date(0),
          mailboxes: [],
          unread: false,
          starred: false,
          isDraft: false,
          from: { name: null, address: "a@x.test" },
          list: {
            unsubscribe: null,
            unsubscribePost: null,
            listId: "<l.x.test>",
            listPost: null,
            autoSubmitted: null,
            precedence: null,
          },
        },
      ],
    });
    expect(storedSchemaCurrent(StoredSummarySchema.parse(s))).toBe(true);
    const { schema: _schema, ...old } = s;
    const oldMessages = old.messages.map(
      ({ from: _from, list: _list, ...m }) => m,
    );
    const parsed = StoredSummarySchema.parse({ ...old, messages: oldMessages });
    expect(storedSchemaCurrent(parsed)).toBe(false);
    expect(parsed.messages[0]!.from).toBeNull();
    expect(parsed.messages[0]!.list.listId).toBeNull();
  });
});

let t: TestDb;
beforeAll(async () => {
  t = await createMigratedTestDb({ prefix: "mail_derive" });
});
afterAll(async () => {
  await t?.drop();
});
beforeEach(async () => {
  await t.db.execute(sql`delete from mail_accounts`);
});
const open: { settle: () => Promise<void> }[] = [];
afterEach(async () => {
  for (const h of open.splice(0)) await h.settle();
});

/**
 * 30 one-message Inbox threads, t0 oldest; every third one's sender is a
 * list. The `archived` ones are in no mailbox (out of the Inbox).
 */
function mailbox(archived: readonly string[] = []) {
  return Array.from({ length: 30 }, (_, i) => ({
    id: `t${i}`,
    messages: [
      {
        id: `m${i}`,
        date: new Date(Date.UTC(2026, 0, 1, 10, i)).toISOString(),
        from: { name: null, address: `s${i}@x.test` },
        subject: `s${i}`,
        text: "hi",
        list: i % 3 === 0 ? { listId: `<n${i}.x.test>` } : {},
        ...(archived.includes(`t${i}`) ? { mailboxes: [] } : {}),
      },
    ],
  }));
}

function harness(
  held: ReadonlySet<string> = new Set(),
  candidates?: readonly string[],
  archived: readonly string[] = [],
  othersMoved = false,
  folds = false,
  /** Each thread's parcel (`parcel`), by thread id; none: null. */
  parcels: Readonly<Record<string, string>> = {},
) {
  const f = createFakeMailProvider({ threads: mailbox(archived) });
  /** Every `notifyThreads` call's ids (`undefined`: any thread). */
  const notified: (readonly string[] | undefined)[] = [];
  const heard: ThreadSummary[] = [];
  const learned: string[] = [];
  // The test deriver: a thread whose message carries a List-Id is in "code"
  // — with `candidates`, exactly those threads are (and it names them).
  const deriver = defineMailRowDeriver({
    id: "test",
    reads: { tables: [], reason: "test: in memory" },
    label: "Test",
    summarized: async (_account, summaries, ctx) => {
      heard.push(...summaries);
      learned.push(...ctx.arrived);
      return { othersMoved };
    },
    rows: async (_account, summaries) =>
      new Map<string, Partial<MailDerivedRow>>(
        summaries.map((s) => [
          s.id,
          {
            ...((
              candidates === undefined
                ? s.messages.some((m) => m.list.listId !== null)
                : candidates.includes(s.id)
            )
              ? { bundle: "code", needsYou: false, sortState: "sorted" }
              : { bundle: null, needsYou: true, sortState: "sorted" }),
            // t15 is pinned: a span op leaves it.
            pinned: s.id === "t15",
            // t16 is locked: Done leaves it, whatever path sends it.
            locked: s.id === "t16",
            parcel: parcels[s.id] ?? null,
            held: held.has(s.id),
          },
        ]),
      ),
    ...(candidates === undefined ? {} : { candidates: async () => candidates }),
  });
  const cache = createMailCache({
    db: t.db,
    providers: () => ({ all: [f.definition], chosen: null }),
    refuse: (c, message) => mailThreads.refuse(c, message),
    notifyThreads: (ids) => {
      notified.push(ids);
    },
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
      throw err;
    },
    enqueueOp: async () => {},
    derivers: () => [deriver],
    // The Inbox's fold, as Mail sorting's: a bundle unless it needs you or
    // is pinned or locked.
    foldRule: () =>
      folds
        ? {
            id: "test",
            label: "Test",
            foldOf: (d) =>
              d.bundle === null ||
              d.needsYou === true ||
              d.pinned === true ||
              d.locked === true
                ? null
                : d.bundle,
          }
        : null,
  });
  open.push({ settle: () => cache.settled() });
  return { f, cache, heard, learned, notified };
}

const win = (where: Filter, limit: number): MailWindowQuery => ({
  limit,
  where,
});

/** The Inbox and the "code" bundle, as `mail.threads`' own where (what `count` takes). */
const inboxW: LiveWhereOf<typeof mailThreads> = mailInboxView.where;
const codeW: LiveWhereOf<typeof mailThreads> = {
  column: "bundle",
  op: "eq",
  operand: "code",
};
const inboxCode: LiveWhereOf<typeof mailThreads> = { and: [inboxW, codeW] };

describe("mail cache: row derivers and the residual", () => {
  test("a deriver whose write moved OTHER threads' columns re-reads every window; one that did not, none", async () => {
    // Unsubscribe's counts are per sender: a thread's write moves the row of
    // every thread of its sender, which no notify of the written ids reaches
    // (`touched` narrows a thread's notify to the windows that can hold it).
    const moved = harness(new Set(), undefined, [], true);
    await moved.cache.window(win(inbox, 5));
    expect(moved.notified).toContain(undefined);
    const still = harness(new Set(), undefined, [], false);
    await still.cache.window(win(inbox, 5));
    expect(still.notified).not.toContain(undefined);
  });

  test("every summary the cache reads reaches the deriver, list headers included", async () => {
    const h = harness();
    await h.cache.window(win(inbox, 5));
    const t27 = h.heard.find((s) => s.id === "t27");
    expect(t27?.messages[0]!.list.listId).toBe("<n27.x.test>");
    expect(t27?.messages[0]!.from?.address).toBe("s27@x.test");
  });

  test("a residual window answers only the rows that pass, reading on past the provider part's first page", async () => {
    const h = harness();
    const rows = await h.cache.window(win(fAnd(inbox, code) as Filter, 5));
    expect(rows.map((r) => r.id)).toEqual(["t27", "t24", "t21", "t18", "t15"]);
    expect(rows.every((r) => r.bundle === "code")).toBe(true);
    // Its coverage is the Inbox's: the Inbox's own window now answers from it.
    const calls = h.f.calls.length;
    const all = await h.cache.window(win(inbox, 10));
    expect(all.map((r) => r.id)[0]).toBe("t29");
    expect(all[0]!.needsYou).toBe(true);
    expect(
      h.f.calls.slice(calls).filter((c) => c.method === "listMessages"),
    ).toEqual([]);
  });

  test("a residual its deriver names the candidates of is not filled past them: answered short, whole", async () => {
    // Only t27 can be in "code" (the deriver says so); t3 too, but it was
    // never cached — no window can show it until a listing brings it back.
    const h = harness(new Set(), ["t27", "t3"]);
    await h.cache.window(win(inbox, 5));
    const calls = h.f.calls.length;
    const rows = await h.cache.window(win(fAnd(inbox, code) as Filter, 5));
    expect(rows.map((r) => r.id)).toEqual(["t27"]);
    // Nothing more can pass: the provider is not paged for it.
    expect(
      h.f.calls.slice(calls).filter((c) => c.method === "listMessages"),
    ).toEqual([]);
  });

  test("a cached candidate below the floor is filled down to", async () => {
    const h = harness(new Set(), ["t27"]);
    await h.cache.window(win(inbox, 5));
    // t2 cached by a read of its own (an open): below the Inbox's floor.
    await h.cache.thread("t2" as never);
    const rows = await h.cache.window(win(fAnd(inbox, code) as Filter, 5));
    expect(rows.map((r) => r.id)).toEqual(["t27"]);
    const h2 = harness(new Set(), ["t27", "t3"]);
    await h2.cache.window(win(inbox, 5));
    await h2.cache.thread("t3" as never);
    const rows2 = await h2.cache.window(win(fAnd(inbox, code) as Filter, 5));
    expect(rows2.map((r) => r.id)).toEqual(["t27", "t3"]);
  });

  test("a cached candidate that has left the Inbox is not filled down to", async () => {
    // t3 was in "code" and is cached, but archived (a Done all): reading the
    // Inbox further down can never bring it back, so the provider is not
    // paged for it.
    const h = harness(new Set(), ["t27", "t3"], ["t3"]);
    await h.cache.window(win(inbox, 5));
    await h.cache.thread("t3" as never);
    const calls = h.f.calls.length;
    const rows = await h.cache.window(win(fAnd(inbox, code) as Filter, 5));
    expect(rows.map((r) => r.id)).toEqual(["t27"]);
    expect(
      h.f.calls.slice(calls).filter((c) => c.method === "listMessages"),
    ).toEqual([]);
  });

  test("count: every cached candidate still in the Inbox, past any window's limit and below the floor, held and archived ones left out", async () => {
    // t27 / t24 / t21 cached by the Inbox's first 10; t3 cached by an open,
    // below the floor; t6 cached but archived; t24 held; t9 never cached.
    const h = harness(
      new Set(["t24"]),
      ["t27", "t24", "t21", "t3", "t6", "t9"],
      ["t6"],
    );
    await h.cache.window(win(inbox, 10));
    await h.cache.thread("t3" as never);
    await h.cache.thread("t6" as never);
    const calls = h.f.calls.length;
    expect(await h.cache.count(inboxCode)).toEqual({
      kind: "count",
      n: 3,
    });
    // From Postgres alone.
    expect(h.f.calls.slice(calls)).toEqual([]);
  });

  test("a residual over local columns is answered from its cached candidates, wherever they are: the window and its count are one read, no provider call", async () => {
    // Pending's shape: no Inbox rule, only spam and trash left out. t27 is
    // cached by the Inbox's first page; t3 by an open (no member of any
    // query: the Inbox's floor is above it); t6 by an open, archived.
    const h = harness(new Set(), ["t27", "t3", "t6"], ["t6"]);
    await h.cache.window(win(inbox, 5));
    await h.cache.thread("t3" as never);
    await h.cache.thread("t6" as never);
    const notBin: LiveWhereOf<typeof mailThreads> = {
      column: "mailboxes",
      op: "hasNone",
      operand: [roleMailboxId("spam"), roleMailboxId("trash")],
    };
    const queue: LiveWhereOf<typeof mailThreads> = { and: [notBin, codeW] };
    const calls = h.f.calls.length;
    const first = await h.cache.window(win(queue as Filter, 2));
    expect(first.map((r) => r.id)).toEqual(["t27", "t6"]);
    const next = await h.cache.window({
      limit: 2,
      where: queue as Filter,
      after: [first[1]!.date.toISOString(), first[1]!.id],
    });
    expect(next.map((r) => r.id)).toEqual(["t3"]);
    expect(await h.cache.count(queue)).toEqual({ kind: "count", n: 3 });
    // The Inbox's part of it: t3 counts and lists alike, though no member.
    const inboxed = await h.cache.window(win(fAnd(inbox, code) as Filter, 5));
    expect(inboxed.map((r) => r.id)).toEqual(["t27", "t3"]);
    expect(await h.cache.count(inboxCode)).toEqual({ kind: "count", n: 2 });
    expect(
      h.f.calls.slice(calls).filter((c) => c.method === "listMessages"),
    ).toEqual([]);
  });

  test("a parcel's threads: by `parcel`, with no mailbox rule, newest first, from the cache alone", async () => {
    // A Deliveries row's members (`parcel eq p:1`): t27 cached by the Inbox's
    // first page, t3 by an open (below the Inbox's floor, no member of any
    // query); t24 is another parcel's. The deriver names all three as
    // candidates: the residual still decides.
    const h = harness(new Set(), ["t27", "t24", "t3"], [], false, false, {
      t27: "p:1",
      t3: "p:1",
      t24: "p:2",
    });
    await h.cache.window(win(inbox, 5));
    await h.cache.thread("t3" as never);
    const calls = h.f.calls.length;
    const p1: LiveWhereOf<typeof mailThreads> = {
      column: "parcel",
      op: "eq",
      operand: "p:1",
    };
    const rows = await h.cache.window(win(p1 as Filter, 25));
    expect(rows.map((r) => [r.id, r.parcel])).toEqual([
      ["t27", "p:1"],
      ["t3", "p:1"],
    ]);
    expect(await h.cache.count(p1)).toEqual({ kind: "count", n: 2 });
    // Never a provider fill: a parcel's threads are what made it.
    expect(
      h.f.calls.slice(calls).filter((c) => c.method === "listMessages"),
    ).toEqual([]);
  });

  test("count: no account held yet is none, not zero", async () => {
    const h = harness(new Set(), ["t27"]);
    expect(await h.cache.count(inboxCode)).toEqual({
      kind: "none",
    });
  });

  test("count: a filter with no exact local count throws", async () => {
    const h = harness(new Set(), ["t27"]);
    await h.cache.window(win(inbox, 5));
    // No derived rule: the provider's counts are estimates.
    await expect(h.cache.count(inboxW)).rejects.toThrow(/derived column/);
    // A provider-evaluated column.
    await expect(
      h.cache.count({
        and: [{ column: "subject", op: "contains", operand: "s" }, codeW],
      }),
    ).rejects.toThrow(/provider-evaluated/);
    // A residual no deriver names the candidates of.
    const open = harness();
    await open.cache.window(win(inbox, 5));
    await expect(open.cache.count(inboxCode)).rejects.toThrow(/candidates/);
  });

  test("a rule mixing the provider's columns with derived ones under one or is refused", async () => {
    const h = harness();
    await expect(
      h.cache.window(win(fOr(inbox, code) as Filter, 5)),
    ).rejects.toThrow(/mixes/);
  });

  test("a thread its deriver holds is no row of any window, and the window reads on to fill its page", async () => {
    const h = harness(new Set(["t29", "t27"]));
    const rows = await h.cache.window(win(inbox, 5));
    expect(rows.map((r) => r.id)).toEqual(["t28", "t26", "t25", "t24", "t23"]);
    const coded = await h.cache.window(win(fAnd(inbox, code) as Filter, 2));
    expect(coded.map((r) => r.id)).toEqual(["t24", "t21"]);
    // A read by id still answers it.
    expect((await h.cache.rows(["t29"])).map((r) => r.id)).toEqual(["t29"]);
    // Learned by a window's fill, not by the change sync: nothing arrived.
    expect(h.learned).toEqual([]);
  });

  test("mail the change sync sees first is arrived; a message already cached never is", async () => {
    const h = harness();
    await h.cache.window(win(inbox, 5));
    await h.cache.settled();
    h.heard.splice(0);
    h.learned.splice(0);
    h.f.deliver("t99", {
      id: "m99",
      date: "2026-01-02T08:00:00Z",
      from: { name: null, address: "ana@x.test" },
      subject: "new",
      text: "hi",
    });
    await h.cache.sync();
    expect(h.heard.map((s) => s.id as string)).toEqual(["t99"]);
    expect(h.learned).toEqual(["m99"]);
    // A reply to a cached thread: only the reply arrived.
    h.learned.splice(0);
    h.f.deliver("t29", {
      id: "m29b",
      date: "2026-01-02T09:00:00Z",
      from: { name: null, address: "ana@x.test" },
      subject: "re",
      text: "hi",
    });
    await h.cache.sync();
    expect(h.learned).toEqual(["m29b"]);
  });

  test("rows by id carry the derived columns", async () => {
    const h = harness();
    await h.cache.window(win(inbox, 5));
    const [row] = await h.cache.rows(["t27"]);
    expect(row!.bundle).toBe("code");
    expect(row!.sortState).toBe("sorted");
  });

  test("a locked thread's Done is refused server-side: left in the Inbox, answered in locked; other ops still act on it", async () => {
    const h = harness();
    await h.cache.window(win(inbox, 30));
    const done = await h.cache.apply(["t16", "t17"], { kind: "archive" });
    expect(done.locked).toEqual(["t16"]);
    expect(done.undo.flatMap((u) => u.ids)).toEqual(["t17"]);
    const after = (await h.cache.window(win(inbox, 30))).map((r) => r.id);
    expect(after).toContain("t16");
    expect(after).not.toContain("t17");
    // Only the locked one: nothing written, nothing to undo.
    expect(await h.cache.apply(["t16"], { kind: "archive" })).toEqual({
      undo: [],
      locked: ["t16"],
    });
    const trashed = await h.cache.apply(["t16"], { kind: "trash" });
    expect(trashed.locked).toEqual([]);
    expect(trashed.undo.flatMap((u) => u.ids)).toEqual(["t16"]);
  });
});

describe("mail cache: growth that adds no row is background work", () => {
  test("a growth read's steps that place no row the window shows go at speculative priority, back to foreground once one does", async () => {
    // t18 … t5 are held (no row of any window): a page past t20 finds t19,
    // then 14 threads that add nothing, then t4 and t3.
    const held = new Set(Array.from({ length: 14 }, (_, i) => `t${5 + i}`));
    const h = harness(held);
    expect((await h.cache.window(win(inbox, 10))).map((r) => r.id)).toEqual(
      Array.from({ length: 10 }, (_, i) => `t${29 - i}`),
    );
    const calls = h.f.calls.length;
    const at20 = new Date(Date.UTC(2026, 0, 1, 10, 20)).toISOString();
    const page = await h.cache.window({
      ...win(inbox, 3),
      after: [at20, "t20"] as never,
    });
    expect(page.map((r) => r.id)).toEqual(["t19", "t4", "t3"]);
    // The fill's steps (the background sync step it triggers left out):
    // the first (t17 … t14) in the foreground; it placed no row, so the
    // next go speculative — the last of them placing t4 / t3.
    const steps = h.f.calls
      .slice(calls)
      .filter((c) => c.method === "getThreads")
      .map((c) => c.priority);
    expect(steps).toEqual([
      "foreground",
      "speculative",
      "speculative",
      "speculative",
    ]);
  });

  test("a first page (no after) stays foreground however sparse", async () => {
    const held = new Set(Array.from({ length: 20 }, (_, i) => `t${29 - i}`));
    const h = harness(held);
    const page = await h.cache.window(win(inbox, 3));
    expect(page.map((r) => r.id)).toEqual(["t9", "t8", "t7"]);
    expect(
      h.f.calls.filter((c) => c.method === "getThreads").map((c) => c.priority),
    ).not.toContain("speculative");
  });
});

describe("mail cache: folds (one head row per bundle, standing for the whole bundle)", () => {
  // The Inbox folded: the threads with no fold, and each fold's head.
  const folded = fAnd(
    inbox,
    fOr(clause("fold", "isEmpty"), clause("foldHead", "eq", true)),
  ) as Filter;
  const codeFold = fAnd(inbox, clause("fold", "eq", "code")) as Filter;
  // "code": every third thread (t0 … t27) but t15, which is pinned.
  const CODE = ["t27", "t24", "t21", "t18", "t12", "t9", "t6", "t3", "t0"];

  test("a folded window answers the loose threads and ONE head per fold, whose summary counts every processed member", async () => {
    const h = harness(new Set(), undefined, [], false, true);
    await h.cache.window(win(inbox, 30));
    const rows = await h.cache.window(win(folded, 30));
    const heads = rows.filter((r) => r.foldHead === true);
    expect(heads.map((r) => r.id)).toEqual(["t27"]);
    expect(heads[0]!.foldSummary).toEqual({
      count: CODE.length,
      unread: 0,
      more: false,
      senders: [
        { name: null, address: "s27@x.test" },
        { name: null, address: "s24@x.test" },
        { name: null, address: "s21@x.test" },
        { name: null, address: "s18@x.test" },
      ],
    });
    // No other member of the fold is a row; the pinned one keeps its own.
    expect(rows.filter((r) => r.fold === "code").map((r) => r.id)).toEqual([
      "t27",
    ]);
    expect(rows.map((r) => r.id)).toContain("t15");
    expect(rows).toHaveLength(30 - CODE.length + 1);
  });

  test("the head's count does not depend on the window's page: a first page of 3 already counts the whole fold", async () => {
    const h = harness(new Set(), undefined, [], false, true);
    await h.cache.window(win(inbox, 30));
    const first = await h.cache.window(win(folded, 3));
    expect(first.map((r) => r.id)).toEqual(["t29", "t28", "t27"]);
    expect(first[2]!.foldSummary?.count).toBe(CODE.length);
  });

  test("a fold's own members are read from coverage, never filled from the provider", async () => {
    const h = harness(new Set(), undefined, [], false, true);
    await h.cache.window(win(inbox, 30));
    const calls = h.f.calls.length;
    const members = await h.cache.window(win(codeFold, 50));
    expect(members.map((r) => r.id)).toEqual(CODE);
    expect(
      h.f.calls.slice(calls).filter((c) => c.method === "listMessages"),
    ).toEqual([]);
  });

  test("Done on a fold marks every processed member up to the date drawn, newer mail left", async () => {
    const h = harness(new Set(), undefined, [], false, true);
    const all = await h.cache.window(win(inbox, 30));
    const t24 = all.find((r) => r.id === "t24")!;
    const done = await h.cache.applyFold(
      { where: inbox, fold: "code", through: t24.date },
      { kind: "archive" },
    );
    expect(done.locked).toEqual([]);
    expect(new Set(done.undo.flatMap((u) => u.ids))).toEqual(
      new Set(CODE.slice(1)),
    );
    const left = (await h.cache.window(win(inbox, 30))).map((r) => r.id);
    expect(left).toContain("t27");
    expect(left).toContain("t15");
    for (const id of CODE.slice(1)) expect(left).not.toContain(id);
  });

  test("a fold's op names the base query only: a residual is refused", async () => {
    const h = harness(new Set(), undefined, [], false, true);
    await h.cache.window(win(inbox, 5));
    await expect(
      h.cache.applyFold(
        { where: codeFold, fold: "code", through: new Date() },
        { kind: "archive" },
      ),
    ).rejects.toThrow(/base query/);
  });
});
