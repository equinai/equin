import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { sql } from "drizzle-orm";
import { drizzle, type NodePgDatabase } from "drizzle-orm/node-postgres";
import {
  bigint,
  date,
  boolean,
  integer,
  jsonb,
  numeric,
  pgTable,
  primaryKey,
  text,
  timestamp,
  uuid,
} from "drizzle-orm/pg-core";
import { Client } from "pg";
import { z } from "zod";
import { type TestDb } from "@plugins/database/plugins/db-test-fixture/server/testing";
import { createMigratedTestDb } from "@plugins/database/plugins/db-test-fixture/plugins/migrated/server/testing";
import {
  executeOne,
  executeRows,
} from "@plugins/database/plugins/sql-rows/core";
import type { MirrorPk } from "@plugins/database/plugins/table-mirror/core";
import {
  defineMirrorSet,
  readMirrorChanges,
  readMirrorCopy,
  readMirrorKeys,
  readMirrorRows,
  type MirrorSetDefinition,
} from "@plugins/database/plugins/table-mirror/plugins/source/server";
import {
  installMirrorSource,
  pruneMirrorLog,
} from "@plugins/database/plugins/table-mirror/plugins/source/server/testing";
import type { MirrorFetch, MirrorSinkBatch } from "./pull";
import { ConcurrentPullError, pullReplica } from "./pull";
import {
  dropReplica,
  ensureReplica,
  sweepOrphanReplicaSchemas,
  withReplicaSchema,
} from "./replicas";
import { REPLICA_CHANNEL } from "./notify";

// The replica half against a real Postgres, with the source in the same
// database (the demo's stand-in box): the source writes public.* and its log,
// the replica its own tm_* schema. `fetch` calls the source's readers
// in-process and counts what travels.

const rpParent = pgTable("rp_parent", {
  id: uuid("id").primaryKey(),
  name: text("name").notNull(),
  at: timestamp("at", { withTimezone: true }).notNull(),
  secret: text("secret"),
});
const rpChild = pgTable("rp_child", {
  id: text("id").primaryKey(),
  parentId: uuid("parent_id")
    .notNull()
    .references(() => rpParent.id, { onDelete: "cascade" }),
  path: text("path").notNull(),
});
const rpPair = pgTable(
  "rp_pair",
  {
    day: date("day", { mode: "string" }).notNull(),
    hash: text("hash").notNull(),
    v: integer("v").notNull(),
  },
  (t) => [primaryKey({ columns: [t.day, t.hash] })],
);
// `extra` is declared from the start but created later: the local migration
// the rebuild test plays.
const rpWide = pgTable("rp_wide", {
  id: integer("id").primaryKey(),
  label: text("label").notNull(),
  extra: text("extra"),
});
const rpNum = pgTable("rp_num", {
  id: integer("id").primaryKey(),
  amount: numeric("amount"),
  doc: jsonb("doc"),
  big: bigint("big", { mode: "number" }),
  at: timestamp("at", { withTimezone: true }),
});
const rpKv = pgTable("rp_kv", {
  k: text("k").primaryKey(),
  v: text("v").notNull(),
});

// Reserved words as names: every name the generated SQL spells must parse.
const rpReserved = pgTable("user", {
  order: text("order").primaryKey(),
  returning: boolean("returning").notNull(),
  select: text("select"),
});

// A ledger: every source transaction moves `rp_items` and adds its own
// `rp_total` row by the same amount, so sum(items.v) = sum(total.amount) in
// every committed state of the source — and must be in every state of a copy.
const rpItems = pgTable("rp_items", {
  id: integer("id").primaryKey(),
  v: integer("v").notNull(),
});
const rpTotal = pgTable("rp_total", {
  name: text("name").primaryKey(),
  amount: integer("amount").notNull(),
});

// Version skew: this install's set names both; a site released before it
// serves only `rp_skew_a` (`oldSkewSet`, the same id).
const rpSkewA = pgTable("rp_skew_a", {
  id: integer("id").primaryKey(),
  v: text("v").notNull(),
});
const rpSkewB = pgTable("rp_skew_b", {
  day: text("day").primaryKey(),
  n: integer("n").notNull(),
});

const mainSet = defineMirrorSet({
  id: "rp_main",
  tables: [rpParent, rpChild, rpPair],
  omit: [rpParent.secret],
});
const wideSet = defineMirrorSet({ id: "rp_wide", tables: [rpWide] });
const kvSet = defineMirrorSet({ id: "rp_kv", tables: [rpKv] });
const ledgerSet = defineMirrorSet({
  id: "rp_ledger",
  tables: [rpItems, rpTotal],
});
const numSet = defineMirrorSet({ id: "rp_num", tables: [rpNum] });
const skewSet = defineMirrorSet({ id: "rp_skew", tables: [rpSkewA, rpSkewB] });
const oldSkewSet: MirrorSetDefinition = {
  id: "rp_skew",
  tables: skewSet.tables.filter((x) => x.name === "rp_skew_a"),
};
const reservedSet = defineMirrorSet({
  id: "rp_reserved",
  tables: [rpReserved],
  omit: [rpReserved.select],
});

let t: TestDb;
let db: NodePgDatabase;

beforeAll(async () => {
  t = await createMigratedTestDb({
    prefix: "tm_replica",
    changesSchema:
      "the mirror's own tables, triggers and installs are what this tests",
  });
  db = t.db;
  await db.execute(
    sql.raw(`
    CREATE TABLE rp_parent (id uuid PRIMARY KEY, name text NOT NULL UNIQUE,
      at timestamptz NOT NULL, secret text);
    CREATE TABLE rp_child (id text PRIMARY KEY,
      parent_id uuid NOT NULL REFERENCES rp_parent(id) ON DELETE CASCADE, path text NOT NULL);
    CREATE INDEX rp_child_parent_idx ON rp_child (parent_id);
    CREATE TABLE rp_pair (day date NOT NULL, hash text NOT NULL, v int NOT NULL, PRIMARY KEY (day, hash));
    CREATE TABLE rp_wide (id int PRIMARY KEY, label text NOT NULL);
    CREATE TABLE rp_kv (k text PRIMARY KEY, v text NOT NULL);
    CREATE TABLE rp_items (id int PRIMARY KEY, v int NOT NULL);
    CREATE TABLE rp_total (name text PRIMARY KEY, amount int NOT NULL);
    CREATE TABLE rp_num (id int PRIMARY KEY, amount numeric, doc jsonb, big bigint, at timestamptz);
    CREATE TABLE "user" ("order" text PRIMARY KEY, "returning" boolean NOT NULL, "select" text);
    CREATE TABLE rp_skew_a (id int PRIMARY KEY, v text NOT NULL);
    CREATE TABLE rp_skew_b (day text PRIMARY KEY, n int NOT NULL);
  `),
  );
  await installMirrorSource(
    db,
    [mainSet, wideSet, kvSet, numSet, reservedSet, ledgerSet, skewSet],
    [],
  );
});

afterAll(async () => {
  await t.drop();
});

/** The source's readers called in-process, with what travelled counted. */
function directFetch(set: MirrorSetDefinition) {
  const stats = { rowsFetched: 0, copied: 0, rowKeys: [] as MirrorPk[] };
  const fetch: MirrorFetch = {
    changes: (req) => readMirrorChanges(db, { ...req, set }),
    async copy(req) {
      const page = await readMirrorCopy(db, { ...req, set });
      if (page.kind === "copy") stats.copied += page.rows.length;
      return page;
    },
    keys: (req) => readMirrorKeys(db, { ...req, set }),
    async rows(req) {
      const answer = await readMirrorRows(db, { ...req, set });
      if (answer.kind === "rows") {
        stats.rowsFetched += answer.rows.length;
        stats.rowKeys.push(...answer.rows.map((r) => r.pk));
      }
      return answer;
    },
  };
  return { fetch, stats };
}

/** Pull until caught up (a small budget per chunk, so chunks resume). */
async function sync(
  replicaId: string,
  set: MirrorSetDefinition,
  fetch: MirrorFetch,
  more: Partial<Parameters<typeof pullReplica>[0]> = {},
) {
  for (let i = 0; i < 200; i++) {
    const r = await pullReplica({
      db,
      replicaId,
      set,
      fetch,
      budget: { pages: 3 },
      bounds: { maxRows: 2, maxKeys: 3 },
      ...more,
    });
    if (r.outcome.kind !== "stopped") return r;
  }
  throw new Error("sync did not settle");
}

const Rows = z.array(z.record(z.string(), z.unknown()));

/** A table's rows on the source (`public`) or in the replica, ordered, as JSON text values. */
async function rowsOf(
  schema: string,
  table: string,
  cols: string,
): Promise<unknown[]> {
  const rows = await executeRows(db, {
    query: sql.raw(
      `SELECT to_jsonb(x) AS r FROM (SELECT ${cols} FROM ${schema}.${table} ORDER BY 1, 2) x`,
    ),
    row: z.object({ r: z.record(z.string(), z.unknown()) }),
  });
  return Rows.parse(rows.map((r) => r.r));
}

async function schemaOf(replicaId: string): Promise<string> {
  const row = await executeOne(db, {
    query: sql`SELECT schema_name FROM table_mirror_replicas WHERE id = ${replicaId}`,
    row: z.object({ schema_name: z.string() }),
  });
  return row.schema_name;
}

async function expectMirrored(replicaId: string): Promise<void> {
  const s = await schemaOf(replicaId);
  expect(await rowsOf(s, "rp_parent", "id, name, at")).toEqual(
    await rowsOf("public", "rp_parent", "id, name, at"),
  );
  expect(await rowsOf(s, "rp_child", "id, parent_id, path")).toEqual(
    await rowsOf("public", "rp_child", "id, parent_id, path"),
  );
  expect(await rowsOf(s, "rp_pair", "day, hash, v")).toEqual(
    await rowsOf("public", "rp_pair", "day, hash, v"),
  );
}

let markAt = Date.now() - 400 * 24 * 3600 * 1000;
/**
 * Move the source's horizon past everything logged so far (a 30-day absence).
 * The mark is the snapshot's xmax — above every xid assigned yet — not its
 * xmin: the xmin is the CLUSTER's oldest running transaction, so any session
 * open on the shared test cluster (another suite, a build) held it below the
 * replica's floor and the horizon never passed it (report-1795448016-0h1b0e).
 */
async function pastTheHorizon(): Promise<void> {
  const { xmin } = await executeOne(db, {
    query: sql.raw(
      `SELECT pg_snapshot_xmax(pg_current_snapshot())::text AS xmin`,
    ),
    row: z.object({ xmin: z.string() }),
  });
  markAt += 1000;
  await db.execute(
    sql`INSERT INTO table_mirror_marks (at, snapshot_xmin) VALUES (${new Date(markAt).toISOString()}, ${xmin}::xid8)`,
  );
  await pruneMirrorLog(db, new Date(markAt + 31 * 24 * 3600 * 1000), 30);
}

const P1 = "00000000-0000-4000-8000-000000000001";
const P2 = "00000000-0000-4000-8000-000000000002";
const P3 = "00000000-0000-4000-8000-000000000003";

describe("a schema replica", () => {
  const id = "rp-main-1";
  const { fetch, stats } = directFetch(mainSet);

  test("before its first copy it is not readable, and the first sync copies it in pages", async () => {
    await db.execute(
      sql.raw(`
      INSERT INTO rp_parent VALUES ('${P1}', 'one', '2026-11-12T10:00:00Z', 's1'),
        ('${P2}', 'two', '2026-11-12T11:00:00Z', NULL), ('${P3}', 'three', '2026-11-12T12:00:00+05', NULL);
      INSERT INTO rp_child VALUES ('c1', '${P1}', '/a'), ('c2', '${P1}', '/b'), ('c3', '${P2}', '/c'),
        ('c4', '${P3}', '/d'), ('c5', '${P3}', '/e');
      INSERT INTO rp_pair VALUES ('2026-11-01', 'x', 1), ('2026-11-01', 'y', 2), ('2026-11-02', 'x', 3);
    `),
    );
    await ensureReplica(db, { id, set: mainSet });
    const before = await withReplicaSchema(db, id, async () => 1);
    expect(before).toEqual({
      ready: false,
      phase: "empty",
      progress: null,
      missing: [],
      unserved: [],
    });

    const first = await pullReplica({
      db,
      replicaId: id,
      set: mainSet,
      fetch,
      budget: { pages: 1 },
      bounds: { maxRows: 2 },
    });
    expect(first).toMatchObject({
      phase: "copying",
      outcome: { kind: "stopped" },
      caughtUp: false,
    });
    const mid = await withReplicaSchema(db, id, async () => 1);
    expect(mid.ready).toBe(false);

    const done = await sync(id, mainSet, fetch);
    expect(done).toMatchObject({
      phase: "live",
      outcome: { kind: "synced" },
      caughtUp: true,
    });
    expect(stats.copied).toBe(11);
    await expectMirrored(id);
    // The omitted column never arrived, and has no column in the copy.
    const s = await schemaOf(id);
    const cols = await executeRows(db, {
      query: sql`SELECT column_name::text AS c FROM information_schema.columns WHERE table_schema = ${s} AND table_name = 'rp_parent'`,
      row: z.object({ c: z.string() }),
    });
    expect(cols.map((c) => c.c).sort()).toEqual(["at", "id", "name"]);
  });

  test("the owner's own SQL runs unchanged on the copy, and nothing outside it is visible", async () => {
    const read = await withReplicaSchema(db, id, async (tx) =>
      executeOne(tx, {
        query: sql.raw(
          `SELECT count(*)::int AS n FROM rp_child WHERE path <> '/zzz'`,
        ),
        row: z.object({ n: z.number() }),
      }),
    );
    expect(read).toMatchObject({ ready: true, value: { n: 5 } });
    // The copy's "as of" is the source's clock at the last page, handed to
    // the owner's read and returned with it.
    const asOf = await withReplicaSchema(db, id, async (_tx, at) => at);
    if (!asOf.ready) throw new Error("expected a readable copy");
    expect(asOf.value.sourceNow).toEqual(asOf.sourceNow);
    expect(asOf.sourceNow.getTime()).toBeLessThanOrEqual(Date.now());
    await expect(
      withReplicaSchema(db, id, (tx) =>
        tx.execute(sql.raw(`SELECT 1 FROM rp_wide`)),
      ),
    ).rejects.toThrow(/rp_wide/);
  });

  test("updates, deletes and a cascaded delete round-trip", async () => {
    await db.execute(
      sql.raw(`UPDATE rp_child SET path = '/a2' WHERE id = 'c1'`),
    );
    await db.execute(
      sql.raw(
        `UPDATE rp_pair SET hash = 'z' WHERE day = '2026-11-01' AND hash = 'y'`,
      ),
    );
    await db.execute(sql.raw(`DELETE FROM rp_parent WHERE id = '${P2}'`)); // cascades c3
    await db.execute(
      sql.raw(`INSERT INTO rp_child VALUES ('c6', '${P1}', '/f')`),
    );
    const r = await sync(id, mainSet, fetch);
    expect(r.outcome.kind).toBe("synced");
    await expectMirrored(id);
    const s = await schemaOf(id);
    expect(await rowsOf(s, "rp_child", "id, path")).not.toContainEqual({
      id: "c3",
      path: "/c",
    });
  });

  test("a retention sweep on the source, with its cascade, removes the rows and their children", async () => {
    await db.execute(
      sql.raw(`DELETE FROM rp_parent WHERE at < '2026-11-12T11:00:00Z'`),
    ); // P3 (07:00Z) and P1
    expect(await rowsOf("public", "rp_child", "id, path")).toEqual([]);
    await sync(id, mainSet, fetch);
    await expectMirrored(id);
    const s = await schemaOf(id);
    expect(await rowsOf(s, "rp_parent", "id, name")).toEqual([]);
    expect(await rowsOf(s, "rp_child", "id, path")).toEqual([]);
  });

  test("a value moved between rows applies whatever the order (unique constraints are relaxed in the copy)", async () => {
    await db.execute(
      sql.raw(
        `INSERT INTO rp_parent VALUES ('${P1}', 'a', now(), NULL), ('${P2}', 'b', now(), NULL)`,
      ),
    );
    await sync(id, mainSet, fetch);
    await db.transaction(async (tx) => {
      await tx.execute(
        sql.raw(`UPDATE rp_parent SET name = 'tmp' WHERE id = '${P1}'`),
      );
      await tx.execute(
        sql.raw(`UPDATE rp_parent SET name = 'a' WHERE id = '${P2}'`),
      );
      await tx.execute(
        sql.raw(`UPDATE rp_parent SET name = 'b' WHERE id = '${P1}'`),
      );
    });
    expect((await sync(id, mainSet, fetch)).outcome.kind).toBe("synced");
    await expectMirrored(id);
  });

  test("behind the horizon it reconciles: deletes made while away are gone, updates arrive, unchanged rows do not travel", async () => {
    await db.execute(
      sql.raw(`
      INSERT INTO rp_child VALUES ('k1', '${P1}', '/1'), ('k2', '${P1}', '/2'), ('k3', '${P2}', '/3'),
        ('k4', '${P2}', '/4'), ('k5', '${P2}', '/5');
    `),
    );
    await sync(id, mainSet, fetch);
    // Away: a delete, a cascade, an update — then the log is pruned past the replica's floor.
    await db.execute(sql.raw(`DELETE FROM rp_child WHERE id = 'k1'`));
    await db.execute(sql.raw(`DELETE FROM rp_parent WHERE id = '${P2}'`)); // k3, k4, k5
    await db.execute(
      sql.raw(`UPDATE rp_child SET path = '/2b' WHERE id = 'k2'`),
    );
    await db.execute(
      sql.raw(`INSERT INTO rp_pair VALUES ('2026-11-03', 'n', 9)`),
    );
    await pastTheHorizon();
    expect(
      (
        await readMirrorChanges(db, {
          set: mainSet,
          cursor: { floor: "1", after: null },
        })
      ).kind,
    ).toBe("reconcile-required");

    stats.rowsFetched = 0;
    stats.rowKeys = [];
    stats.copied = 0;
    const seen: string[] = [];
    let r = await pullReplica({
      db,
      replicaId: id,
      set: mainSet,
      fetch,
      budget: { pages: 1 },
    });
    seen.push(r.phase);
    r = await sync(id, mainSet, fetch);
    expect(seen).toEqual(["reconciling"]);
    expect(r).toMatchObject({ phase: "live", outcome: { kind: "synced" } });
    await expectMirrored(id);
    // Only the rows that differ travelled: k2 (updated) and the new pair;
    // the deletes needed no row.
    expect(stats.copied).toBe(0);
    expect(stats.rowKeys.map((k) => JSON.stringify(k)).sort()).toEqual(
      [{ id: "k2" }, { day: "2026-11-03", hash: "n" }]
        .map((k) => JSON.stringify(k))
        .sort(),
    );
  });

  test("an epoch change (a TRUNCATE on the source) reconciles", async () => {
    await db.execute(
      sql.raw(`INSERT INTO rp_pair VALUES ('2026-11-04', 'q', 4)`),
    );
    await sync(id, mainSet, fetch);
    await db.execute(sql.raw(`TRUNCATE rp_pair`));
    stats.rowKeys = [];
    const r = await sync(id, mainSet, fetch);
    expect(r.outcome.kind).toBe("synced");
    await expectMirrored(id);
    const s = await schemaOf(id);
    expect(await rowsOf(s, "rp_pair", "day, hash")).toEqual([]);
    expect(stats.rowKeys).toEqual([]);
  });

  test("a write in flight across a pull is not skipped", async () => {
    const other = new Client({ connectionString: t.connectionString });
    await other.connect();
    try {
      const odb = drizzle(other);
      await odb.execute(sql.raw(`BEGIN`));
      await odb.execute(
        sql.raw(`INSERT INTO rp_child VALUES ('inflight', '${P1}', '/f')`),
      );
      await db.execute(
        sql.raw(`INSERT INTO rp_child VALUES ('committed', '${P1}', '/g')`),
      );
      await sync(id, mainSet, fetch);
      const s = await schemaOf(id);
      expect(
        (await rowsOf(s, "rp_child", "id, path")).map(
          (r) => (r as { id: string }).id,
        ),
      ).not.toContain("inflight");
      await odb.execute(sql.raw(`COMMIT`));
      await sync(id, mainSet, fetch);
      await expectMirrored(id);
    } finally {
      await other.end();
    }
  });

  test("each applied page NOTIFYs table_mirror in its transaction", async () => {
    const listener = new Client({ connectionString: t.connectionString });
    await listener.connect();
    try {
      const heard: string[] = [];
      listener.on("notification", (n) => {
        if (n.channel === REPLICA_CHANNEL) heard.push(n.payload ?? "");
      });
      await listener.query(`LISTEN ${REPLICA_CHANNEL}`);
      await db.execute(
        sql.raw(`INSERT INTO rp_child VALUES ('heard', '${P1}', '/h')`),
      );
      await sync(id, mainSet, fetch);
      await listener.query(`SELECT 1`); // drains pending notifications
      expect(heard.map((p) => JSON.parse(p))).toContainEqual({
        replicaId: id,
        setId: "rp_main",
      });
    } finally {
      await listener.end();
    }
  });

  test("a pull with nothing new NOTIFYs once, for its source clock — the step that only checks the local side stays silent", async () => {
    await sync(id, mainSet, fetch);
    const listener = new Client({ connectionString: t.connectionString });
    await listener.connect();
    try {
      let heard = 0;
      listener.on("notification", (n) => {
        if (n.channel === REPLICA_CHANNEL) heard += 1;
      });
      await listener.query(`LISTEN ${REPLICA_CHANNEL}`);
      const r = await sync(id, mainSet, fetch);
      expect(r.outcome.kind).toBe("synced");
      await listener.query(`SELECT 1`); // drains pending notifications
      expect(heard).toBe(1);
    } finally {
      await listener.end();
    }
  });

  test("two pulls of one replica never interleave", async () => {
    const a = pullReplica({
      db,
      replicaId: id,
      set: mainSet,
      fetch,
      budget: { pages: 5 },
    });
    const b = pullReplica({
      db,
      replicaId: id,
      set: mainSet,
      fetch,
      budget: { pages: 5 },
    });
    const results = await Promise.allSettled([a, b]);
    // Either one lost the race (loudly), or they ran one after the other.
    for (const r of results) {
      if (r.status === "rejected")
        expect(r.reason).toBeInstanceOf(ConcurrentPullError);
    }
    expect(results.some((r) => r.status === "fulfilled")).toBe(true);
  });
});

describe("a source transaction is never part-applied", () => {
  const id = "rp-ledger-1";
  const { fetch } = directFetch(ledgerSet);

  /** The copy's two sums, as a reader of it reads them. */
  async function copySums(): Promise<{ items: number; totals: number }> {
    const read = await withReplicaSchema(db, id, (tx) =>
      executeOne(tx, {
        query: sql.raw(
          `SELECT (SELECT coalesce(sum(v), 0) FROM rp_items)::int AS items,
                  (SELECT coalesce(sum(amount), 0) FROM rp_total)::int AS totals`,
        ),
        row: z.object({ items: z.number(), totals: z.number() }),
      }),
    );
    if (!read.ready) throw new Error("the ledger copy is not readable");
    return read.value;
  }

  async function expectLedgerMirrored(): Promise<void> {
    const s = await schemaOf(id);
    expect(await rowsOf(s, "rp_items", "id, v")).toEqual(
      await rowsOf("public", "rp_items", "id, v"),
    );
    expect(await rowsOf(s, "rp_total", "name, amount")).toEqual(
      await rowsOf("public", "rp_total", "name, amount"),
    );
  }

  async function restartsOf(): Promise<number> {
    return (
      await executeOne(db, {
        query: sql`SELECT pass_restarts AS n FROM table_mirror_replicas WHERE id = ${id}`,
        row: z.object({ n: z.number() }),
      })
    ).n;
  }

  interface Seen {
    /** Pages that said a pending xid committed rows behind the cursor. */
    wrote: number;
    /** Of those, pages that carried its rows (`pendingChanges`). */
    answered: number;
  }

  /** The source's readers, counting what the pages said of pending xids. */
  const watching =
    (strip: boolean) =>
    (seen: Seen): MirrorFetch => ({
      ...fetch,
      async changes(req) {
        const page = await fetch.changes(req);
        if (page.kind !== "changes") return page;
        if ((page.pendingWrote ?? []).length > 0) {
          seen.wrote += 1;
          if (page.pendingChanges !== undefined) seen.answered += 1;
        }
        if (!strip) return page;
        const { pendingChanges: _dropped, ...rest } = page;
        return rest;
      },
    });

  /**
   * A transaction X takes its xid and stays open while T commits above it;
   * after the first page (the cursor past X), X commits, then a later one
   * rewrites X's item — which travels under its own xid ahead of the cursor
   * while X's total row lies behind it.
   */
  async function straddled(fetchOf: (seen: Seen) => MirrorFetch, n: number) {
    // Two passes with nothing new move the floor up to now, so the pass
    // below starts at X and its first page's cursor is past X.
    await sync(id, ledgerSet, fetch);
    await sync(id, ledgerSet, fetch);
    const seen: Seen = { wrote: 0, answered: 0 };
    const via = fetchOf(seen);
    const other = new Client({ connectionString: t.connectionString });
    await other.connect();
    try {
      await other.query(`BEGIN`);
      await other.query(`INSERT INTO rp_items VALUES (${n}, 7)`);
      await other.query(`INSERT INTO rp_total VALUES ('x${n}', 7)`);
      await db.transaction(async (tx) => {
        await tx.execute(
          sql.raw(`UPDATE rp_items SET v = v + 1 WHERE id BETWEEN 2 AND 20`),
        );
        await tx.execute(sql.raw(`INSERT INTO rp_total VALUES ('t${n}', 19)`));
      });
      const r = await pullWatching(async (step) => {
        if (step !== 1) return;
        await other.query(`COMMIT`);
        await db.transaction(async (tx) => {
          await tx.execute(
            sql.raw(`UPDATE rp_items SET v = v + 1 WHERE id = ${n}`),
          );
          await tx.execute(sql.raw(`INSERT INTO rp_total VALUES ('u${n}', 1)`));
        });
      }, via);
      return { ...r, seen };
    } finally {
      await other.end();
    }
  }

  /**
   * Pull one page at a time (4 rows a page) until synced, reading the copy
   * after every step — every state a reader could see — and counting the
   * NOTIFYs. Answers how many steps the pull took and the NOTIFYs heard.
   */
  async function pullWatching(
    between?: (step: number) => Promise<void>,
    via: MirrorFetch = fetch,
  ): Promise<{ steps: number; notified: number; maxRestarts: number }> {
    const listener = new Client({ connectionString: t.connectionString });
    await listener.connect();
    try {
      let notified = 0;
      let maxRestarts = 0;
      listener.on("notification", (n) => {
        if (n.channel === REPLICA_CHANNEL) notified += 1;
      });
      await listener.query(`LISTEN ${REPLICA_CHANNEL}`);
      for (let step = 1; step <= 200; step++) {
        const r = await pullReplica({
          db,
          replicaId: id,
          set: ledgerSet,
          fetch: via,
          budget: { pages: 1 },
          bounds: { maxRows: 4 },
        });
        const sums = await copySums();
        expect(sums.items).toBe(sums.totals);
        maxRestarts = Math.max(maxRestarts, await restartsOf());
        if (r.outcome.kind === "synced") {
          await listener.query(`SELECT 1`); // drains pending notifications
          return { steps: step, notified, maxRestarts };
        }
        await between?.(step);
      }
      throw new Error("the ledger pull did not settle");
    } finally {
      await listener.end();
    }
  }

  test("one transaction over many pages and two tables reaches readers whole, with one NOTIFY", async () => {
    await db.execute(
      sql.raw(`INSERT INTO rp_items SELECT g, 0 FROM generate_series(1, 30) g`),
    );
    await ensureReplica(db, { id, set: ledgerSet });
    expect((await sync(id, ledgerSet, fetch)).outcome.kind).toBe("synced");

    // T1 spans 31 log rows (8 pages of 4); T2 rewrites one of T1's rows, so
    // that row travels under T2's xid — a page cut on an xid would not help.
    await db.transaction(async (tx) => {
      await tx.execute(sql.raw(`UPDATE rp_items SET v = v + 1`));
      await tx.execute(sql.raw(`INSERT INTO rp_total VALUES ('t1', 30)`));
    });
    await db.transaction(async (tx) => {
      await tx.execute(sql.raw(`UPDATE rp_items SET v = v + 5 WHERE id = 1`));
      await tx.execute(sql.raw(`INSERT INTO rp_total VALUES ('t2', 5)`));
    });
    const { steps, notified } = await pullWatching();
    expect(steps).toBeGreaterThan(5);
    expect(notified).toBe(1);
    await expectLedgerMirrored();
    expect(
      await executeRows(db, {
        query: sql`SELECT 1 AS one FROM table_mirror_staged WHERE replica_id = ${id}`,
        row: z.object({ one: z.number() }),
      }),
    ).toEqual([]);
  });

  test("a transaction running behind the cursor that commits mid-pass: the source answers its rows in-page, and the pass goes on", async () => {
    const r = await straddled(watching(false), 40);
    // It did straddle the pass, and was answered in-page: no restart.
    expect(r.seen.wrote).toBeGreaterThan(0);
    expect(r.seen.answered).toBeGreaterThan(0);
    expect(r.maxRestarts).toBe(0);
    expect(r.notified).toBe(1);
    await expectLedgerMirrored();
  });

  test("a source that cannot answer them in-page (an older release, or past the page's caps) makes the pass read again, and each restart shows in the replica's state", async () => {
    const r = await straddled(watching(true), 41);
    expect(r.seen.wrote).toBeGreaterThan(0);
    expect(r.maxRestarts).toBeGreaterThan(0);
    // Reset where the pass ended.
    expect(await restartsOf()).toBe(0);
    expect(r.notified).toBe(1);
    await expectLedgerMirrored();
  });
});

describe("a local schema change", () => {
  const id = "rp-wide-1";
  const { fetch, stats } = directFetch(wideSet);

  test("rebuilds the table locally, keeps its rows, and reconciles only rows whose new column differs", async () => {
    await db.execute(
      sql.raw(
        `INSERT INTO rp_wide SELECT g, 'l' || g FROM generate_series(1, 20) g`,
      ),
    );
    await ensureReplica(db, { id, set: wideSet });
    expect((await sync(id, wideSet, fetch)).outcome.kind).toBe("synced");
    expect(stats.copied).toBe(20);

    // The migration: a nullable column, back-filled without the triggers seeing it.
    await db.execute(sql.raw(`ALTER TABLE rp_wide ADD COLUMN extra text`));
    await db.transaction(async (tx) => {
      await tx.execute(sql.raw(`SET LOCAL session_replication_role = replica`));
      await tx.execute(
        sql.raw(`UPDATE rp_wide SET extra = 'e' WHERE id IN (3, 7)`),
      );
    });
    stats.copied = 0;
    stats.rowsFetched = 0;
    stats.rowKeys = [];
    const r = await sync(id, wideSet, fetch);
    expect(r).toMatchObject({ phase: "live", outcome: { kind: "synced" } });
    expect(stats.copied).toBe(0);
    expect(stats.rowKeys.map((k) => k.id).sort()).toEqual([3, 7]);
    const s = await schemaOf(id);
    expect(await rowsOf(s, "rp_wide", "id, label, extra")).toEqual(
      await rowsOf("public", "rp_wide", "id, label, extra"),
    );
  });

  test("a source that does not send a column this computer requires is refused as source-older, and nothing is applied", async () => {
    await db.execute(sql.raw(`INSERT INTO rp_wide VALUES (99, 'new', NULL)`));
    // An older source: its rows lack `label` (NOT NULL, no default here).
    const older: MirrorFetch = {
      ...fetch,
      async changes(req) {
        const page = await fetch.changes(req);
        if (page.kind !== "changes") return page;
        return {
          ...page,
          changes: page.changes.map((c) => {
            if (c.kind !== "upsert") return c;
            const { label: _label, ...row } = z
              .record(z.string(), z.unknown())
              .parse(JSON.parse(c.row));
            return { ...c, row: JSON.stringify(row) };
          }),
        };
      },
    };
    const r = await pullReplica({
      db,
      replicaId: id,
      set: wideSet,
      fetch: older,
      budget: { pages: 5 },
    });
    expect(r.outcome).toEqual({
      kind: "source-older",
      table: "rp_wide",
      columns: ["label"],
    });
    const s = await schemaOf(id);
    expect(await rowsOf(s, "rp_wide", "id, label")).not.toContainEqual({
      id: 99,
      label: "new",
    });
    // The same pages, from a source that sends it, apply.
    expect((await sync(id, wideSet, fetch)).outcome.kind).toBe("synced");
    expect(await rowsOf(s, "rp_wide", "id, label")).toContainEqual({
      id: 99,
      label: "new",
    });
  });
});

describe("a local rebuild that cannot keep its rows", () => {
  test("starts the table empty, is unreadable meanwhile, and the reconcile refills it", async () => {
    const id = "rp-wide-1";
    const { fetch, stats } = directFetch(wideSet);
    // The local migration: `extra` back-filled (unseen by the triggers), then NOT NULL —
    // the copy still holds NULLs there, which the new DDL refuses.
    await db.transaction(async (tx) => {
      await tx.execute(sql.raw(`SET LOCAL session_replication_role = replica`));
      await tx.execute(
        sql.raw(`UPDATE rp_wide SET extra = 'z' WHERE extra IS NULL`),
      );
    });
    await db.execute(
      sql.raw(`ALTER TABLE rp_wide ALTER COLUMN extra SET NOT NULL`),
    );
    const first = await pullReplica({
      db,
      replicaId: id,
      set: wideSet,
      fetch,
      budget: { pages: 0 },
    });
    expect(first.phase).toBe("reconciling");
    expect((await withReplicaSchema(db, id, async () => 1)).ready).toBe(false);
    stats.rowKeys = [];
    expect((await sync(id, wideSet, fetch)).outcome.kind).toBe("synced");
    expect(stats.rowKeys.length).toBe(21);
    const s = await schemaOf(id);
    expect(await rowsOf(s, "rp_wide", "id, label, extra")).toEqual(
      await rowsOf("public", "rp_wide", "id, label, extra"),
    );
    expect((await withReplicaSchema(db, id, async () => 1)).ready).toBe(true);
  });
});

describe("values JSON cannot hold", () => {
  const id = "rp-num-1";
  const { fetch, stats } = directFetch(numSet);

  test("numeric scale, jsonb numbers and bigints past 2^53 arrive exactly, and hash equal", async () => {
    await db.execute(
      sql.raw(`
      INSERT INTO rp_num VALUES
        (1, 1.50, '{"x": 2.0, "y": [1.10, 9007199254740993]}', 9007199254740993, '2026-11-12T10:00:00.123456+02'),
        (2, 12345678901234567890.123456789, '{"n": 1e2}', -9223372036854775808, NULL),
        (3, NULL, NULL, NULL, NULL);
    `),
    );
    await ensureReplica(db, { id, set: numSet });
    expect((await sync(id, numSet, fetch)).outcome.kind).toBe("synced");
    const s = await schemaOf(id);
    const text = (schema: string) =>
      executeRows(db, {
        query: sql.raw(
          `SELECT id, amount::text AS amount, doc::text AS doc, big::text AS big, at::text AS at FROM ${schema}.rp_num ORDER BY id`,
        ),
        row: z.object({
          id: z.number(),
          amount: z.string().nullable(),
          doc: z.string().nullable(),
          big: z.string().nullable(),
          at: z.string().nullable(),
        }),
      });
    expect(await text(s)).toEqual(await text("public"));
    // A reconcile finds nothing different: no row travels again.
    await pastTheHorizon();
    stats.rowKeys = [];
    expect((await sync(id, numSet, fetch)).outcome.kind).toBe("synced");
    expect(stats.rowKeys).toEqual([]);
  });
});

describe("reserved words as table and column names", () => {
  test("copy, delta, delete and reconcile all run (every name is quoted)", async () => {
    const id = "rp-reserved-1";
    const { fetch, stats } = directFetch(reservedSet);
    const both = async () => {
      const s = await schemaOf(id);
      const read = (schema: string) =>
        executeRows(db, {
          query: sql.raw(
            `SELECT "order", "returning" FROM ${schema}."user" ORDER BY 1`,
          ),
          row: z.object({ order: z.string(), returning: z.boolean() }),
        });
      expect(await read(s)).toEqual(await read("public"));
    };
    await db.execute(
      sql.raw(
        `INSERT INTO "user" VALUES ('a', true, 'x'), ('b', false, 'y'), ('c', true, NULL)`,
      ),
    );
    await ensureReplica(db, { id, set: reservedSet });
    expect((await sync(id, reservedSet, fetch)).outcome.kind).toBe("synced");
    await both();
    await db.execute(
      sql.raw(
        `UPDATE "user" SET "returning" = NOT "returning" WHERE "order" = 'a'; DELETE FROM "user" WHERE "order" = 'b'; UPDATE "user" SET "order" = 'd' WHERE "order" = 'c'`,
      ),
    );
    expect((await sync(id, reservedSet, fetch)).outcome.kind).toBe("synced");
    await both();
    await db.execute(
      sql.raw(`UPDATE "user" SET "returning" = true WHERE "order" = 'a'`),
    );
    await pastTheHorizon();
    stats.rowKeys = [];
    expect((await sync(id, reservedSet, fetch)).outcome.kind).toBe("synced");
    await both();
    expect(stats.rowKeys).toEqual([{ order: "a" }]);
  });
});

describe("an unfinished first copy", () => {
  test("stays unreadable when the source changes under it and it reconciles instead", async () => {
    const id = "rp-num-2";
    const { fetch } = directFetch(numSet);
    await ensureReplica(db, { id, set: numSet });
    const one = {
      db,
      replicaId: id,
      set: numSet,
      fetch,
      budget: { pages: 1 },
      bounds: { maxRows: 1 },
    };
    expect((await pullReplica(one)).phase).toBe("copying");
    // Another epoch: the source was truncated or restored mid-copy.
    await db.execute(
      sql.raw(`UPDATE table_mirror_source SET epoch = epoch + 1`),
    );
    expect((await pullReplica(one)).phase).toBe("reconciling");
    expect((await withReplicaSchema(db, id, async () => 1)).ready).toBe(false);
    expect((await sync(id, numSet, fetch)).outcome.kind).toBe("synced");
    expect((await withReplicaSchema(db, id, async () => 1)).ready).toBe(true);
  });
});

describe("a custom sink", () => {
  const id = "rp-kv-1";
  const { fetch, stats } = directFetch(kvSet);
  const applied: {
    batch: MirrorSinkBatch[];
    reconciling: boolean;
    firstCopy: boolean;
  }[] = [];
  const sink = {
    async apply(
      _tx: unknown,
      batch: readonly MirrorSinkBatch[],
      opts: { reconciling: boolean; firstCopy: boolean },
    ) {
      applied.push({ batch: [...batch], ...opts });
    },
  };

  test("gets every change, with only keys and hashes kept locally; a reconcile hands it only rows that changed", async () => {
    await db.execute(
      sql.raw(`INSERT INTO rp_kv VALUES ('a', '1'), ('b', '2'), ('c', '3')`),
    );
    await ensureReplica(db, { id, set: kvSet, sink: "custom" });
    await sync(id, kvSet, fetch, { sink });
    expect(
      applied
        .flatMap((a) => a.batch.flatMap((b) => b.upserts.map((u) => u.pk.k)))
        .sort(),
    ).toEqual(["a", "b", "c"]);
    expect(applied.every((a) => a.firstCopy)).toBe(true);
    const keys = await executeRows(db, {
      query: sql`SELECT pk->>'k' AS k FROM table_mirror_keys WHERE replica_id = ${id} ORDER BY 1`,
      row: z.object({ k: z.string() }),
    });
    expect(keys.map((k) => k.k)).toEqual(["a", "b", "c"]);

    await db.execute(sql.raw(`UPDATE rp_kv SET v = '22' WHERE k = 'b'`));
    await db.execute(sql.raw(`DELETE FROM rp_kv WHERE k = 'c'`));
    await pastTheHorizon();
    applied.length = 0;
    stats.rowKeys = [];
    const r = await sync(id, kvSet, fetch, { sink });
    expect(r.outcome.kind).toBe("synced");
    expect(stats.rowKeys).toEqual([{ k: "b" }]);
    const rec = applied.filter((a) => a.reconciling);
    expect(
      rec.flatMap((a) => a.batch.flatMap((b) => b.upserts.map((u) => u.pk.k))),
    ).toEqual(["b"]);
    expect(
      rec.flatMap((a) => a.batch.flatMap((b) => b.deletes.map((d) => d.k))),
    ).toEqual(["c"]);
    const after = await executeRows(db, {
      query: sql`SELECT pk->>'k' AS k FROM table_mirror_keys WHERE replica_id = ${id} ORDER BY 1`,
      row: z.object({ k: z.string() }),
    });
    expect(after.map((k) => k.k)).toEqual(["a", "b"]);
  });

  test("hands each row content once: a re-delivery is not handed, a change is", async () => {
    const handedKeys = () =>
      applied.flatMap((a) =>
        a.batch.flatMap((b) => b.upserts.map((u) => u.pk.k)),
      );
    await sync(id, kvSet, fetch, { sink });
    applied.length = 0;
    await db.execute(sql.raw(`UPDATE rp_kv SET v = '11' WHERE k = 'a'`));
    expect((await sync(id, kvSet, fetch, { sink })).outcome.kind).toBe(
      "synced",
    );
    expect(handedKeys()).toEqual(["a"]);
    // The same content written again: logged and re-delivered, never handed.
    applied.length = 0;
    await db.execute(sql.raw(`UPDATE rp_kv SET v = '11' WHERE k = 'a'`));
    await sync(id, kvSet, fetch, { sink });
    expect(handedKeys()).toEqual([]);
  });

  test("a schema replica read of a custom one throws; a missing sink throws", async () => {
    await expect(withReplicaSchema(db, id, async () => 1)).rejects.toThrow(
      /custom sink/,
    );
    await expect(
      pullReplica({
        db,
        replicaId: id,
        set: kvSet,
        fetch,
        budget: { pages: 1 },
      }),
    ).rejects.toThrow(/custom sink; none was passed/);
  });
});

describe("a local index change", () => {
  const id = "rp-main-idx";
  const { fetch, stats } = directFetch(mainSet);
  const IndexRow = z.object({
    tbl: z.string(),
    oid: z.string(),
    def: z.string(),
  });

  /** The copy's non-key indexes: table, oid and definition from ` USING` on. */
  async function replicaIndexes(): Promise<z.infer<typeof IndexRow>[]> {
    return executeRows(db, {
      query: sql`SELECT t.relname::text AS tbl, x.indexrelid::text AS oid,
                        substring(pg_get_indexdef(x.indexrelid) from ' USING .*$') AS def
                 FROM pg_index x JOIN pg_class t ON t.oid = x.indrelid
                 JOIN pg_namespace n ON n.oid = t.relnamespace
                 WHERE n.nspname = ${await schemaOf(id)} AND NOT x.indisprimary
                 ORDER BY 1, 3`,
      row: IndexRow,
    });
  }
  const shapes = async () =>
    (await replicaIndexes()).map((r) => `${r.tbl}${r.def}`);

  test("an index added or dropped locally is followed in place, with no row fetched", async () => {
    await ensureReplica(db, { id, set: mainSet });
    expect((await sync(id, mainSet, fetch)).outcome.kind).toBe("synced");
    const made = await replicaIndexes();
    expect(made.map((r) => `${r.tbl}${r.def}`)).toEqual([
      "rp_child USING btree (parent_id)",
      "rp_parent USING btree (name)",
    ]);
    // A pull with nothing changed leaves every index as it is.
    expect((await sync(id, mainSet, fetch)).outcome.kind).toBe("synced");
    expect(await replicaIndexes()).toEqual(made);

    // The migration: indexes only — no column moves, so no fingerprint does.
    await db.execute(
      sql.raw(`
      CREATE INDEX rp_child_path_idx ON rp_child (path);
      CREATE INDEX rp_parent_at_idx ON rp_parent (at DESC) WHERE name <> '';
      CREATE UNIQUE INDEX rp_pair_v_idx ON rp_pair (v, day) NULLS NOT DISTINCT;
      CREATE INDEX rp_parent_secret_idx ON rp_parent (secret);
      DROP INDEX rp_child_parent_idx;
    `),
    );
    stats.copied = 0;
    stats.rowsFetched = 0;
    const r = await sync(id, mainSet, fetch);
    expect(r).toMatchObject({ phase: "live", outcome: { kind: "synced" } });
    expect(stats.copied).toBe(0);
    expect(stats.rowsFetched).toBe(0);
    // The omitted column's index stays out, as at the first copy; the unique one is relaxed.
    expect(await shapes()).toEqual([
      "rp_child USING btree (path)",
      "rp_pair USING btree (v, day)",
      "rp_parent USING btree (at DESC) WHERE (name <> ''::text)",
      "rp_parent USING btree (name)",
    ]);
    const settled = await replicaIndexes();
    expect((await sync(id, mainSet, fetch)).outcome.kind).toBe("synced");
    expect(await replicaIndexes()).toEqual(settled);

    await db.execute(
      sql.raw(`
      DROP INDEX rp_child_path_idx, rp_parent_at_idx, rp_pair_v_idx, rp_parent_secret_idx;
      CREATE INDEX rp_child_parent_idx ON rp_child (parent_id);
    `),
    );
    expect((await sync(id, mainSet, fetch)).outcome.kind).toBe("synced");
    expect(await shapes()).toEqual([
      "rp_child USING btree (parent_id)",
      "rp_parent USING btree (name)",
    ]);
  });
});

describe("ownership", () => {
  test("dropReplica drops its schema; the sweep drops schemas no replica names", async () => {
    const { fetch } = directFetch(wideSet);
    await ensureReplica(db, { id: "rp-wide-2", set: wideSet });
    await sync("rp-wide-2", wideSet, fetch);
    const s = await schemaOf("rp-wide-2");
    await dropReplica(db, "rp-wide-2");
    const left = await executeRows(db, {
      query: sql`SELECT nspname::text AS n FROM pg_namespace WHERE nspname = ${s}`,
      row: z.object({ n: z.string() }),
    });
    expect(left).toEqual([]);

    await db.execute(sql.raw(`CREATE SCHEMA tm_orphan_0123456789`));
    expect(await sweepOrphanReplicaSchemas(db)).toEqual([
      "tm_orphan_0123456789",
    ]);
    // Live replicas' schemas are kept.
    expect(await sweepOrphanReplicaSchemas(db)).toEqual([]);
  });

  test("an id names one copy", async () => {
    await expect(
      ensureReplica(db, { id: "rp-main-1", set: wideSet }),
    ).rejects.toThrow(/copies set "rp_main"/);
  });
});

describe("version skew between this install's set and the source's", () => {
  // The site's release lags this install's (main follows every push, the
  // site waits for a deploy): the 2026-12-06 incident, where one added table
  // halted the whole set until the site was deployed again.
  const old = directFetch(oldSkewSet);
  const full = directFetch(skewSet);

  const readA = (id: string) =>
    withReplicaSchema(db, id, (tx) =>
      executeRows(tx, {
        query: sql.raw(`SELECT id, v FROM rp_skew_a ORDER BY id`),
        row: z.object({ id: z.number(), v: z.string() }),
      }),
    );
  const readB = (id: string) =>
    withReplicaSchema(db, id, (tx) =>
      executeRows(tx, {
        query: sql.raw(`SELECT day, n FROM rp_skew_b ORDER BY day`),
        row: z.object({ day: z.string(), n: z.number() }),
      }),
    );
  const readyValue = (read: { ready: boolean; value?: unknown }): unknown => {
    if (!read.ready) throw new Error("the copy is not readable");
    return read.value;
  };
  const unservedOf = async (id: string) =>
    (
      await executeOne(db, {
        query: sql`SELECT unserved_tables AS u FROM table_mirror_replicas WHERE id = ${id}`,
        row: z.object({ u: z.array(z.string()).nullable() }),
      })
    ).u;

  test("a table the source does not serve is skipped: the rest keeps syncing, and a read of it is not-ready, never an empty table", async () => {
    await db.execute(
      sql.raw(
        `INSERT INTO rp_skew_a SELECT g, 'a' || g FROM generate_series(1, 5) g`,
      ),
    );
    // Before: both sides name only rp_skew_a.
    const id = "rp-skew-1";
    await ensureReplica(db, { id, set: oldSkewSet });
    expect((await sync(id, oldSkewSet, old.fetch)).outcome.kind).toBe("synced");

    // This install's set gains rp_skew_b; the site still runs the old release.
    await db.execute(
      sql.raw(`UPDATE rp_skew_a SET v = 'changed' WHERE id = 2`),
    );
    await db.execute(sql.raw(`INSERT INTO rp_skew_a VALUES (6, 'a6')`));
    const r = await sync(id, skewSet, old.fetch);
    expect(r).toMatchObject({ phase: "live", outcome: { kind: "synced" } });
    expect(await unservedOf(id)).toEqual(["rp_skew_b"]);
    const a = await readA(id);
    expect(readyValue(a)).toEqual(await rowsOf("public", "rp_skew_a", "id, v"));
    expect(await readB(id)).toMatchObject({
      ready: false,
      phase: "live",
      missing: ["rp_skew_b"],
      unserved: ["rp_skew_b"],
    });
    // A missing relation outside the set is the reader's own bug: thrown.
    await expect(
      withReplicaSchema(db, id, (tx) =>
        tx.execute(sql.raw(`SELECT 1 FROM rp_nowhere`)),
      ),
    ).rejects.toThrow(/rp_nowhere/);

    // The rest keeps syncing, pull after pull.
    await db.execute(sql.raw(`DELETE FROM rp_skew_a WHERE id = 1`));
    expect((await sync(id, skewSet, old.fetch)).outcome.kind).toBe("synced");
    const again = await readA(id);
    expect(readyValue(again)).toEqual(
      await rowsOf("public", "rp_skew_a", "id, v"),
    );
  });

  test("a first copy under skew copies what the source serves and is readable for it", async () => {
    const id = "rp-skew-2";
    await ensureReplica(db, { id, set: skewSet });
    const r = await sync(id, skewSet, old.fetch);
    expect(r).toMatchObject({ phase: "live", outcome: { kind: "synced" } });
    const a = await readA(id);
    expect(readyValue(a)).toEqual(await rowsOf("public", "rp_skew_a", "id, v"));
    expect(await readB(id)).toMatchObject({
      ready: false,
      missing: ["rp_skew_b"],
    });
  });

  test("a source serving a table this install does not name: the rest syncs, the extra is ignored", async () => {
    const id = "rp-skew-3";
    await ensureReplica(db, { id, set: oldSkewSet });
    expect((await sync(id, oldSkewSet, full.fetch)).outcome.kind).toBe(
      "synced",
    );
    const a = await readA(id);
    expect(readyValue(a)).toEqual(await rowsOf("public", "rp_skew_a", "id, v"));
    expect(await unservedOf(id)).toBeNull();
  });

  test("the site's deploy completes the set by itself: the new fingerprints reconcile, fetching the new table only", async () => {
    const id = "rp-skew-1";
    // The new release: its table, filled (a migration's backfill).
    await db.execute(
      sql.raw(
        `INSERT INTO rp_skew_b VALUES ('2026-12-05', 3), ('2026-12-06', 4)`,
      ),
    );
    full.stats.rowKeys = [];
    full.stats.copied = 0;
    const r = await sync(id, skewSet, full.fetch);
    expect(r).toMatchObject({ phase: "live", outcome: { kind: "synced" } });
    expect(full.stats.copied).toBe(0);
    // Only rp_skew_b's rows travel: rp_skew_a was already in step.
    expect(full.stats.rowKeys).toEqual([
      { day: "2026-12-05" },
      { day: "2026-12-06" },
    ]);
    expect(await unservedOf(id)).toBeNull();
    const b = await readB(id);
    expect(readyValue(b)).toEqual(
      await rowsOf("public", "rp_skew_b", "day, n"),
    );
    // And it follows deltas from here.
    await db.execute(
      sql.raw(`UPDATE rp_skew_b SET n = 9 WHERE day = '2026-12-06'`),
    );
    expect((await sync(id, skewSet, full.fetch)).outcome.kind).toBe("synced");
    const b2 = await readB(id);
    expect(readyValue(b2)).toEqual(
      await rowsOf("public", "rp_skew_b", "day, n"),
    );
  });

  test("a source that stops serving a table (a site rolled back): its copy is dropped, never read as current", async () => {
    const id = "rp-skew-1";
    // The older release's install drops the log rows of tables it does not mirror.
    await db.execute(
      sql.raw(`DELETE FROM table_mirror_log WHERE tbl = 'rp_skew_b'`),
    );
    expect((await sync(id, skewSet, old.fetch)).outcome.kind).toBe("synced");
    expect(await unservedOf(id)).toEqual(["rp_skew_b"]);
    expect(await readB(id)).toMatchObject({
      ready: false,
      unserved: ["rp_skew_b"],
    });
    const a = await readA(id);
    expect(a.ready).toBe(true);
  });

  test("a table refused by another release than the one the pass read (the site deployed mid-pass) is reconciled, never left partial or missing", async () => {
    // The first ask for rp_skew_b reaches the old release; every other page
    // the new one, whose fingerprints list rp_skew_b.
    let refusedOnce = false;
    const racing: MirrorFetch = {
      ...full.fetch,
      async copy(req) {
        if (req.table === "rp_skew_b" && !refusedOnce) {
          refusedOnce = true;
          return { kind: "unknown-table", setId: req.setId, table: req.table };
        }
        return full.fetch.copy(req);
      },
    };
    const id = "rp-skew-5";
    await ensureReplica(db, { id, set: skewSet });
    const r = await sync(id, skewSet, racing);
    expect(r).toMatchObject({ phase: "live", outcome: { kind: "synced" } });
    expect(refusedOnce).toBe(true);
    expect(await unservedOf(id)).toBeNull();
    expect(readyValue(await readB(id))).toEqual(
      await rowsOf("public", "rp_skew_b", "day, n"),
    );
  });

  test("a source serving none of the set's tables is still the refusal", async () => {
    const none: MirrorFetch = {
      ...old.fetch,
      copy: async (req) => ({
        kind: "unknown-table",
        setId: req.setId,
        table: req.table,
      }),
    };
    const id = "rp-skew-4";
    await ensureReplica(db, { id, set: skewSet });
    const r = await sync(id, skewSet, none);
    expect(r.outcome).toEqual({
      kind: "refused",
      refusal: { kind: "unknown-table", setId: "rp_skew", table: "rp_skew_b" },
    });
    expect((await readA(id)).ready).toBe(false);
  });
});
