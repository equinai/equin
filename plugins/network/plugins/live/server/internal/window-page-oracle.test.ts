/**
 * A window's full read against hand-written flat SQL, on a throwaway database.
 *
 * The compiler cuts the page first, then joins onto its rows
 * (query-resource's `planArm`, `fullQuery`). The other oracles compare a view
 * with a fresh load through that same compiler, and the golden pins its text:
 * neither would see a page cut wrong. Here the expected rows come from one
 * flat statement written by hand — join everything, filter, order, limit.
 *
 * The base tables hold more rows than the limit, and every side has gaps:
 * items with no source, sources with no region, items with no note and with no
 * custom value. (A missing OUTER order may go unseen here — a join can happen
 * to keep the page's — so the SQL text tests hold that one:
 * serve-collection-joins.test.ts and the golden.)
 *
 * Requires a running Postgres cluster (started by ./equin build);
 * createTestDb() throws loudly when it is unreachable.
 */

import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { sql } from "drizzle-orm";
import { drizzle, type NodePgDatabase } from "drizzle-orm/node-postgres";
import {
  integer,
  pgSchema,
  pgTable,
  primaryKey,
  text,
} from "drizzle-orm/pg-core";
import { Client } from "pg";
import { z } from "zod";
import {
  createTestDb,
  type TestDb,
} from "@plugins/database/plugins/db-test-fixture/server/testing";
import { nullable } from "@plugins/fields/core";
import { intField } from "@plugins/fields/plugins/int/plugins/config/core";
import { textField } from "@plugins/fields/plugins/text/plugins/config/core";
import {
  liveCollection,
  liveValue,
  scopedLiveColumns,
} from "@plugins/network/plugins/live/core";
import type {
  KeyedSideJoin,
  LookupJoin,
} from "@plugins/network/plugins/live/plugins/query-resource/core";
import type { QueryDb } from "@plugins/network/plugins/live/plugins/query-resource/server";
import { compileWindowQuery } from "@plugins/network/plugins/live/plugins/query-resource/server/testing";
import { compileCollection } from "./serve-collection";
import { serveScopedColumns, type ScopedMemberRead } from "./serve-columns";
import { serveValue } from "./serve-value";

const SURFACE = "test.window-page.surface";

const regions = pgTable("wpo_regions", {
  id: text("id").primaryKey(),
  name: text("name").notNull(),
});
const sources = pgTable("wpo_sources", {
  id: text("id").primaryKey(),
  label: text("label").notNull(),
  regionId: text("region_id"),
});
// Property names apart from the column names: the page carries base columns by
// their database name.
const items = pgTable("wpo_items", {
  id: text("id").primaryKey(),
  heading: text("title").notNull(),
  n: integer("sort_n"),
  srcId: text("src_id"),
});
const notes = pgTable(
  "wpo_notes",
  {
    itemId: text("item_id").notNull(),
    kind: text("kind").notNull(),
    value: text("value"),
  },
  (t) => [primaryKey({ columns: [t.itemId, t.kind] })],
);
const custom = pgTable(
  "wpo_custom",
  {
    dataViewId: text("data_view_id").notNull(),
    rowKey: text("row_key").notNull(),
    columnId: text("column_id").notNull(),
    value: text("value").notNull(),
  },
  (t) => [primaryKey({ columns: [t.dataViewId, t.rowKey, t.columnId] })],
);
const named = pgSchema("wpo_named").table("wpo_named_items", {
  id: text("id").primaryKey(),
  n: integer("n").notNull(),
  srcId: text("src_id"),
});

const sourceJoin: LookupJoin<"source", typeof sources> = {
  kind: "lookup",
  alias: "source",
  table: sources,
  pk: sources.id,
  on: { from: "base", col: items.srcId },
  required: false,
};
const regionJoin: LookupJoin<"region", typeof regions> = {
  kind: "lookup",
  alias: "region",
  table: regions,
  pk: regions.id,
  on: { from: "source", col: sources.regionId },
  required: false,
};
const noteJoin: KeyedSideJoin<"note", typeof notes> = {
  kind: "keyed-side",
  alias: "note",
  table: notes,
  selectors: [{ col: notes.kind, value: "k" }],
  hostKey: notes.itemId,
};

const collection = liveCollection("test.live.window-page", {
  fields: {
    id: textField({ label: "Id", filterable: false }),
    heading: textField({ label: "Heading" }),
    n: nullable(intField({ label: "N" })),
    source: nullable(textField({ label: "Source" })),
    region: nullable(textField({ label: "Region" })),
    note: nullable(textField({ label: "Note" })),
  },
  id: "id",
  sortable: ["n", "heading", "source", "region"],
  default: { orderBy: [["n", "desc"]], limit: 7 },
  maxLimit: 40,
  scopedColumns: true,
});

const namedCollection = liveCollection("test.live.window-page.named", {
  fields: {
    id: textField({ label: "Id", filterable: false }),
    n: intField({ label: "N" }),
    source: nullable(textField({ label: "Source" })),
  },
  id: "id",
  sortable: ["n"],
  default: { orderBy: [["n", "asc"]], limit: 5 },
  maxLimit: 20,
});

const SCORE: ScopedMemberRead = {
  domain: "number",
  cast: { sql: (raw) => sql`(${raw})::numeric`, sqlType: "numeric" },
};

/** What the surface's column definitions move with: never, here. */
const defs = liveValue("test.live.window-page.defs", {
  schema: z.number(),
  params: ["scope"],
});
const defsServed = serveValue(defs, {
  source: "external",
  changes: "notified",
  loader: () => 0,
});

let testDb: TestDb;
let client: Client;
let db: NodePgDatabase;
const sent: string[] = [];

beforeAll(async () => {
  testDb = await createTestDb({ prefix: "live_window_page" });
  client = new Client({ connectionString: testDb.connectionString });
  await client.connect();
  db = drizzle(client, { logger: { logQuery: (q) => void sent.push(q) } });
  await db.execute(
    sql.raw(`
      CREATE TABLE wpo_regions (id text PRIMARY KEY, name text NOT NULL);
      CREATE TABLE wpo_sources (id text PRIMARY KEY, label text NOT NULL, region_id text);
      CREATE TABLE wpo_items (id text PRIMARY KEY, title text NOT NULL, sort_n integer, src_id text);
      CREATE TABLE wpo_notes (item_id text NOT NULL, kind text NOT NULL, value text,
                              PRIMARY KEY (item_id, kind));
      CREATE TABLE wpo_custom (data_view_id text NOT NULL, row_key text NOT NULL,
                               column_id text NOT NULL, value text NOT NULL,
                               PRIMARY KEY (data_view_id, row_key, column_id));
      CREATE SCHEMA wpo_named;
      CREATE TABLE wpo_named.wpo_named_items (id text PRIMARY KEY, n integer NOT NULL, src_id text);
      INSERT INTO wpo_regions SELECT 'r' || i, 'region ' || (9 - i) FROM generate_series(0, 2) i;
      INSERT INTO wpo_sources SELECT 's' || i, 'label ' || (i * 5 % 7),
        CASE WHEN i % 3 = 0 THEN NULL ELSE 'r' || i % 3 END FROM generate_series(0, 6) i;
      -- Ties in sort_n (the id decides), NULLs in it, items with no source.
      INSERT INTO wpo_items SELECT 'i' || lpad(i::text, 2, '0'), 'item ' || (i * 7 % 11),
        CASE WHEN i % 9 = 0 THEN NULL ELSE i % 8 END,
        CASE WHEN i % 5 = 0 THEN NULL ELSE 's' || i % 7 END FROM generate_series(1, 60) i;
      -- Two kinds per item: only 'k' is joined, and it must not double a row.
      INSERT INTO wpo_notes SELECT 'i' || lpad(i::text, 2, '0'), k, k || i
        FROM generate_series(1, 60, 2) i, unnest(ARRAY['k', 'other']) k;
      INSERT INTO wpo_custom SELECT v, 'i' || lpad(i::text, 2, '0'), 'score', (i * 13 % 37)::text
        FROM generate_series(1, 60, 3) i, unnest(ARRAY['${SURFACE}', 'another']) v;
      INSERT INTO wpo_named.wpo_named_items SELECT id, 60 - row_number() OVER (ORDER BY id), src_id FROM wpo_items;
    `),
  );
}, 30_000);

afterAll(async () => {
  await client?.end();
  await testDb?.drop();
});

function compiled(required = false) {
  const set = serveScopedColumns({
    name: "custom",
    table: custom,
    scope: custom.dataViewId,
    hostKey: custom.rowKey,
    member: custom.columnId,
    value: custom.value,
    serves: (scope) => scope === SURFACE,
    members: () => new Map([["score", SCORE]]),
    recomputeOn: { resource: defsServed, params: (scope) => ({ scope }) },
    watch: () => {},
  });
  const specs = compileCollection(
    collection,
    {
      from: items,
      joins: [{ ...sourceJoin, required }, regionJoin, noteJoin],
      columns: {
        source: (j) => j.source.label,
        region: (j) => j.region.name,
        note: (j) => j.note.value,
      },
      db: db as unknown as QueryDb,
    },
    [set],
  );
  return compileWindowQuery(collection.window, specs.window).serverOpts;
}

const FLAT = `
  SELECT i.id, i.title AS heading, i.sort_n AS n, s.label AS source, r.name AS region, k.value AS note
  FROM wpo_items i
  LEFT JOIN wpo_sources s ON s.id = i.src_id
  LEFT JOIN wpo_regions r ON r.id = s.region_id
  LEFT JOIN wpo_notes k ON k.item_id = i.id AND k.kind = 'k'
  LEFT JOIN wpo_custom c ON c.row_key = i.id AND c.data_view_id = '${SURFACE}' AND c.column_id = 'score'`;

const CASES: ReadonlyArray<{
  what: string;
  query: object;
  /** The flat statement's tail. */
  tail: string;
}> = [
  {
    what: "the default order: every join is only projected",
    query: {},
    tail: "ORDER BY i.sort_n DESC NULLS LAST, i.id LIMIT 7",
  },
  {
    what: "a base filter and order",
    query: { where: { n: { gt: 2 } }, orderBy: [["heading", "asc"]], limit: 9 },
    tail: "WHERE i.sort_n > 2 ORDER BY i.title, i.id LIMIT 9",
  },
  {
    what: "sorted by a joined column, the rest projected",
    query: { orderBy: [["source", "desc"]], limit: 11 },
    tail: "ORDER BY s.label DESC NULLS LAST, i.id LIMIT 11",
  },
  {
    what: "sorted through the chained lookup",
    query: { orderBy: [["region", "asc"]], limit: 13 },
    tail: "ORDER BY r.name NULLS LAST, i.id LIMIT 13",
  },
  {
    what: "filtered on the keyed side",
    query: { where: { note: { contains: "k1" } }, limit: 6 },
    tail: "WHERE k.value LIKE '%k1%' ORDER BY i.sort_n DESC NULLS LAST, i.id LIMIT 6",
  },
  {
    what: "sorted by a custom column with values and gaps",
    query: { orderBy: [["custom.score", "asc"]], limit: 25 },
    tail: "ORDER BY c.value::numeric NULLS LAST, i.id LIMIT 25",
  },
  {
    what: "filtered by a custom column, sorted by a base one",
    query: { where: { "custom.score": { gt: 10 } }, limit: 6 },
    tail: "WHERE c.value::numeric > 10 ORDER BY i.sort_n DESC NULLS LAST, i.id LIMIT 6",
  },
];

const FIELDS = ["id", "heading", "n", "source", "region", "note"] as const;
const fieldsOf = (rows: unknown) =>
  (rows as Record<string, unknown>[]).map((r) =>
    Object.fromEntries(FIELDS.map((f) => [f, r[f]])),
  );

describe("a window's full read against hand-written flat SQL", () => {
  const score = scopedLiveColumns(SURFACE, "custom", {
    score: { domain: "number", sortable: true },
  });
  for (const { what, query, tail } of CASES) {
    test(what, async () => {
      const window = compiled();
      const params = collection.window.window.encode({
        ...query,
        columns: [score],
      } as never);
      const expected = (await client.query(`${FLAT} ${tail}`)).rows;
      expect(expected.length).toBeGreaterThan(5);

      const from = sent.length;
      const rows = await window.loader(params as never);
      // The read under test is the split one.
      expect(sent.slice(from).join("\n")).toContain("from (select");
      expect(fieldsOf(rows)).toEqual(fieldsOf(expected));

      // The membership authority names the same rows, in the same order.
      const { windowIdsOf } = window.membership as {
        windowIdsOf(p: unknown): Promise<string[]>;
      };
      expect(await windowIdsOf(params)).toEqual(expected.map((r) => r.id));
    });
  }

  test("a required lookup nothing else reads is joined before the LIMIT", async () => {
    const window = compiled(true);
    const params = collection.window.window.encode();
    const tail = "ORDER BY i.sort_n DESC NULLS LAST, i.id LIMIT 7";
    const expected = (
      await client.query(
        `${FLAT.replace("LEFT JOIN wpo_sources", "INNER JOIN wpo_sources")} ${tail}`,
      )
    ).rows;
    // Items it drops lead the unjoined order: cut first, the page would be short.
    const unjoined = (await client.query(`${FLAT} ${tail}`)).rows;
    expect(unjoined.some((r) => r.source === null)).toBe(true);
    const from = sent.length;
    const rows = await window.loader(params as never);
    expect(sent.slice(from).join("\n")).toContain("from (select");
    expect(expected.length).toBe(7);
    expect(fieldsOf(rows)).toEqual(fieldsOf(expected));
  });

  test("the page after a cut continues the flat read", async () => {
    const window = compiled();
    const q = { orderBy: [["region", "asc"]], limit: 10 } as never;
    const first = await window.loader(
      collection.window.window.encode(q) as never,
    );
    const { $key } = z.object({ $key: z.string() }).parse(first.at(-1));
    const next = await window.loader(
      collection.window.window.encode(q, { after: $key }) as never,
    );
    const expected = await client.query(
      `${FLAT} ORDER BY r.name NULLS LAST, i.id LIMIT 10 OFFSET 10`,
    );
    expect(fieldsOf(next)).toEqual(fieldsOf(expected.rows));
  });

  test("a base table in a named schema keeps one flat statement, with the same rows", async () => {
    const specs = compileCollection(namedCollection, {
      from: named,
      joins: [{ ...sourceJoin, on: { from: "base", col: named.srcId } }],
      columns: { source: (j) => j.source.label },
      db: db as unknown as QueryDb,
    });
    const window = compileWindowQuery(
      namedCollection.window,
      specs.window,
    ).serverOpts;
    const from = sent.length;
    const rows = (await window.loader(
      namedCollection.window.window.encode() as never,
    )) as { id: string; n: number; source: string | null }[];
    expect(sent.slice(from).join("\n")).not.toContain("from (select");
    const expected = await client.query(
      `SELECT i.id, i.n, s.label AS source FROM wpo_named.wpo_named_items i
       LEFT JOIN wpo_sources s ON s.id = i.src_id ORDER BY i.n, i.id LIMIT 5`,
    );
    expect(rows.map(({ id, n, source }) => ({ id, n, source }))).toEqual(
      expected.rows,
    );
  });
});
