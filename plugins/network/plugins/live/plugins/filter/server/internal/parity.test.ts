/**
 * Parity suite for the one op table: every op × every domain it takes, over
 * values with NULLs, empty and whitespace strings, non-ASCII case, astral
 * characters, non-array jsonb and µs instants — answered twice, in memory
 * (`matchesFilter` over the row values AS THE DRIVER RETURNS THEM) and by a
 * real Postgres (`renderOpSql` / `filterSql` over TEMP tables on a throwaway
 * database). The two answers must be the same id set. Then: every complement
 * pair is disjoint and covering, and seeded random and/or trees agree too.
 *
 * Run: `./equin test plugins/network/plugins/live/plugins/filter`
 * (requires the running embedded cluster).
 */

import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { sql, type SQL } from "drizzle-orm";
import { drizzle, type NodePgDatabase } from "drizzle-orm/node-postgres";
import { Client } from "pg";
import {
  createTestDb,
  type TestDb,
} from "@plugins/database/plugins/db-test-fixture/server/testing";
import { canonicalizeFilter } from "../../core/internal/codec";
import type { FilterDomainId } from "../../core/internal/domains";
import type { Filter, Filterable } from "../../core/internal/expr";
import { matchesFilter } from "../../core/internal/matches";
import {
  filterOps,
  getFilterOp,
  opAllowsDomain,
  type FilterOpId,
} from "../../core/internal/ops";
import { filterSql, renderOpSql } from "./render";
import { groupOrderSql, readingKeySql } from "./reading-key";
import {
  compareGroupValues,
  readingKey,
} from "../../core/internal/reading-order";
import { compareScalars } from "../../core/internal/scalars";
import { PgDialect } from "drizzle-orm/pg-core";
import { readPgLowerMap } from "./pg-lower";
import {
  FOLD_COLLATION,
  foldCase,
  pgLowerMap,
} from "../../core/internal/case-fold";
import {
  CURRENT_DATABASE_COLLATION_SQL,
  sortsByCodePoint,
} from "@plugins/database/core";
import { z } from "zod";
import { queryOne } from "@plugins/database/plugins/sql-rows/core";

const DatabaseCollationRow = z.object({
  provider: z.string(),
  collate: z.string(),
  locale: z.string().nullable(),
});

// ── Fixtures ────────────────────────────────────────────────────────────

interface Case {
  domain: FilterDomainId;
  sqlType: string;
  /** SQL literals (NULL included), inserted verbatim. */
  values: string[];
  /** Operands for value / pattern ops. */
  operands: unknown[];
  /** Operands for list ops. */
  lists: unknown[][];
}

const lit = (s: string) => `'${s.replace(/'/g, "''")}'`;
const TEXTS = [
  "apple",
  "Apple",
  "app",
  "banana",
  "",
  " ",
  "\t\n",
  " ",
  "É",
  "é",
  "École",
  "école",
  "ﬁx",
  "\u{1F600}",
  "\u{1F600}x",
  "zeta",
  "50%",
  "a_b",
  "a\\b",
  "ÀB",
  "ΟΔΟΣ",
  "οδος",
  "İstanbul",
  "Straße",
  "\u212a",
  "\u13a0",
  "\uab70",
  "\u{10400}",
];

const CASES: Record<string, Case> = {
  text: {
    domain: "text",
    sqlType: "text",
    values: [...TEXTS.map(lit), "NULL"],
    operands: [
      "apple",
      "APPLE",
      "app",
      "b",
      "",
      " ",
      "É",
      "é",
      "écol",
      "ÉCOLE",
      "ﬁ",
      "\u{1F600}",
      "￿",
      "zz",
      "%",
      "_",
      "a_b",
      "\\",
      "50%",
      "àb",
      "οδοσ",
      "ς",
      "istanbul",
      "STRASSE",
      "k",
      "\uab70",
      "\u{10428}",
    ],
    lists: [[], ["apple"], ["apple", "Apple", "", "É"], [...TEXTS]],
  },
  number: {
    domain: "number",
    sqlType: "double precision",
    values: ["-2.5", "-1", "0", "1", "2", "3.75", "100", "NULL"],
    operands: [-3, -1, 0, 1.5, 2, 3.75, 1000],
    lists: [[], [0], [-1, 1.5, 2], [-2.5, -1, 0, 1, 2, 3.75, 100]],
  },
  // A number domain over an integer column: the float8 cast keeps a
  // fractional operand exact instead of failing to parse it as an int.
  integer: {
    domain: "number",
    sqlType: "integer",
    values: ["-1", "0", "1", "2", "NULL"],
    operands: [0, 1, 1.5, 2, -0.5],
    lists: [[], [1], [0.5, 1, 2]],
  },
  boolean: {
    domain: "boolean",
    sqlType: "boolean",
    values: ["true", "false", "NULL"],
    operands: [true, false],
    lists: [],
  },
  instant: {
    domain: "instant",
    sqlType: "timestamptz",
    values: [
      lit("2026-06-15T12:30:00.000Z"),
      lit("2026-06-15T12:30:00.000500Z"),
      lit("2026-06-15T12:30:00.000999Z"),
      lit("2026-06-15T12:30:00.001Z"),
      lit("2026-06-15T12:29:59.999999Z"),
      lit("1969-12-31T23:59:59.999500Z"),
      lit("2027-01-01T00:00:00.000Z"),
      "NULL",
    ],
    operands: [
      "2026-06-15T12:30:00.000Z",
      "2026-06-15T12:30:00.001Z",
      "2026-06-15T12:29:59.999Z",
      "1969-12-31T23:59:59.999Z",
      "2028-01-01T00:00:00.000Z",
    ],
    lists: [],
  },
  stringArray: {
    domain: "stringArray",
    sqlType: "jsonb",
    values: [
      `'["a","b"]'`,
      `'["a"]'`,
      `'[]'`,
      `'["B"]'`,
      `'["a","c"]'`,
      `'["\u{1F600}"]'`,
      `'[""]'`,
      `'"a"'`,
      `'{"a":1}'`,
      `'null'`,
      `'3'`,
      "NULL",
    ],
    operands: [],
    lists: [
      [],
      ["a"],
      ["a", "b"],
      ["b", "c"],
      ["B"],
      ["\u{1F600}"],
      [""],
      ["z"],
    ],
  },
};

type CaseId = keyof typeof CASES;

// ── Harness ─────────────────────────────────────────────────────────────

let t: TestDb;
let client: Client;
let db: NodePgDatabase;
/** Each table's rows as the driver returns them. */
const ROWS: Record<string, { id: number; v: unknown }[]> = {};

const tableOf = (id: string) => sql.raw(`filter_parity_${id}`);

async function ids(table: string, where: SQL): Promise<number[]> {
  const r = await db.execute<{ id: number }>(
    sql`SELECT id FROM ${tableOf(table)} WHERE ${where} ORDER BY id`,
  );
  return r.rows.map((row) => row.id);
}

/**
 * Rows as a typed read hands them to a filter: through the raw `pg` client,
 * whose parsers decode `timestamptz` to a `Date` (µs truncated to ms). Not
 * `db.execute`: drizzle's per-query override returns `timestamptz` as the raw
 * Postgres text (`2026-06-15 14:30:00+02`), which no row schema passes on.
 */
async function driverRows<R extends Record<string, unknown>>(
  query: string,
): Promise<R[]> {
  const r = await client.query<R>(query);
  return r.rows;
}

function memoryIds(
  rows: readonly Record<string, unknown>[],
  filter: Filter | undefined,
  filterable: Filterable,
): number[] {
  return rows
    .filter((row) => matchesFilter(row, filter, filterable))
    .map((row) => row.id as number);
}

function operandsFor(c: Case, op: FilterOpId): unknown[] {
  switch (getFilterOp(op).operand) {
    case "none":
      return [undefined];
    case "list":
      return c.lists;
    case "value":
    case "pattern":
      return c.operands;
  }
}

beforeAll(async () => {
  t = await createTestDb({ prefix: "live_filter_parity" });
  // TEMP tables live on one session, so every statement rides this client.
  client = new Client({ connectionString: t.connectionString });
  await client.connect();
  db = drizzle(client);
  for (const [id, c] of Object.entries(CASES)) {
    await db.execute(
      sql.raw(
        `CREATE TEMP TABLE filter_parity_${id} (id int PRIMARY KEY, v ${c.sqlType})`,
      ),
    );
    const values = c.values
      .map((v, i) => `(${i}, ${v}::${c.sqlType})`)
      .join(", ");
    await db.execute(
      sql.raw(`INSERT INTO filter_parity_${id} (id, v) VALUES ${values}`),
    );
    ROWS[id] = await driverRows<{ id: number; v: unknown }>(
      `SELECT id, v FROM filter_parity_${id} ORDER BY id`,
    );
  }
});

afterAll(async () => {
  await client.end();
  await t.drop();
});

// ── Suites ──────────────────────────────────────────────────────────────

describe("the cluster", () => {
  test("orders text by code point", async () => {
    const c = await queryOne(client, {
      sql: CURRENT_DATABASE_COLLATION_SQL,
      row: DatabaseCollationRow,
    });
    expect(sortsByCodePoint(c)).toBe(true);
  });

  test("the driver truncates a µs timestamptz to ms, as the instant domain does", () => {
    const byId = ROWS.instant!;
    expect((byId[1]!.v as Date).toISOString()).toBe("2026-06-15T12:30:00.000Z");
    expect((byId[2]!.v as Date).toISOString()).toBe("2026-06-15T12:30:00.000Z");
    expect((byId[4]!.v as Date).toISOString()).toBe("2026-06-15T12:29:59.999Z");
    expect((byId[5]!.v as Date).toISOString()).toBe("1969-12-31T23:59:59.999Z");
  });
});

// The fold `eqCi` / `contains` run in memory IS Postgres's: compared over the
// whole Unicode range, not a sample — a new Postgres (new Unicode tables) that
// moves one mapping fails here.
describe(`case fold: foldCase is lower(… COLLATE "${FOLD_COLLATION}")`, () => {
  const REGENERATE =
    "./equin run plugins/network/plugins/live/plugins/filter/scripts/gen-case-fold-table.ts";

  test("code point by code point, over every code point", async () => {
    const pg = await readPgLowerMap(client);
    const mine = pgLowerMap();
    const differ = [...new Set([...pg.keys(), ...mine.keys()])]
      .filter((cp) => pg.get(cp) !== mine.get(cp))
      .slice(0, 10)
      .map(
        (cp) =>
          `U+${cp.toString(16).toUpperCase()}: postgres ${pg.get(cp)}, table ${mine.get(cp)}`,
      );
    expect({
      differ,
      regenerate: differ.length > 0 ? REGENERATE : null,
    }).toEqual({
      differ: [],
      regenerate: null,
    });
  });

  test("a whole string folds as its code points do (no context rules)", async () => {
    const { s, l } = await queryOne(client, {
      sql: `SELECT s, lower(s COLLATE "${FOLD_COLLATION}") AS l FROM (
              SELECT string_agg(chr(cp), '' ORDER BY cp) AS s
                FROM generate_series(1, 1114111) AS cp
               WHERE cp NOT BETWEEN 55296 AND 57343) AS x`,
      row: z.object({ s: z.string(), l: z.string() }),
    });
    expect(foldCase(s) === l).toBe(true);
    for (const word of ["ΟΔΟΣ ΟΔΟΣ.", "İSTANBUL", "ǅemal", "ΣΑΣ"]) {
      const r = await queryOne(client, {
        sql: `SELECT lower($1::text COLLATE "${FOLD_COLLATION}") AS l`,
        params: [word],
        row: z.object({ l: z.string() }),
      });
      expect(foldCase(word)).toBe(r.l);
    }
  });
});

// Reading order's key (`readingKey` in memory, `readingKeySql` in SQL) is
// compared over the whole Unicode range, then over strings whose marks
// decompose, stack, or come out of canonical order — the cases where a
// string's key is not the concatenation of its code points' keys.
describe("reading order: readingKey is readingKeySql", () => {
  const dialect = new PgDialect();
  const keySqlOf = (target: string) => {
    const q = dialect.sqlToQuery(readingKeySql(sql.raw(target)));
    expect(q.params).toEqual([]);
    return q.sql;
  };

  test("code point by code point, over every code point", async () => {
    const rows = await driverRows<{ cp: number; k: string }>(
      `SELECT cp, ${keySqlOf("chr(cp)")} AS k
         FROM generate_series(1, 1114111) AS cp
        WHERE cp NOT BETWEEN 55296 AND 57343`,
    );
    expect(rows.length).toBe(1114111 - 2048);
    const differ = rows
      .filter((r) => readingKey(String.fromCodePoint(r.cp)) !== r.k)
      .slice(0, 10)
      .map(
        (r) =>
          `U+${r.cp.toString(16).toUpperCase()}: postgres ${JSON.stringify(r.k)}, memory ${JSON.stringify(readingKey(String.fromCodePoint(r.cp)))}`,
      );
    expect(differ).toEqual([]);
  });

  test("whole strings, and their order", async () => {
    const words = [
      "apple",
      "Apple",
      "Zebra",
      "zoo",
      "École",
      "ecole",
      "Ébène",
      "naïve",
      "NAÏVE",
      "Øre",
      "ﬁx",
      "İstanbul",
      "ΟΔΟΣ",
      "Ångström",
      "e\u0301",
      "e\u0327\u0301",
      "e\u0301\u0327",
      "a\u05b0\u0591",
      "a\u0591\u05b0",
      "a\u0591\u0301\u05b0",
      "\u1e09",
      "\u{1F600} smile",
      "",
      " ",
      "Task — 2",
      "task – 10",
      "Œdipe",
      "Oedipe roi",
      "Œuvres",
      "ofenbach",
      "Æon",
      "Aerosmith",
      "Øyvind",
      "Oz",
      "Łódź",
      "Straße",
      "Ça",
      "À la carte",
      "“Weird Al”",
      '"Weird Al"',
      "«Été»",
      "’N Sync",
      "'N Sync",
      "_x",
      "[x]",
      "a: b",
      "† Brut",
      "🎶 song",
      "2Pac",
      "10cc",
      "𝗩𝗹𝗮𝗱𝗶𝗺𝗶𝗿",
      "n\u00a0o",
      "Spider\u2011Man",
      "soft\u00adware",
      "\u200eApple",
      "№ 5",
      "\\",
    ];
    const rows = await driverRows<{ i: number; k: string }>(
      `SELECT i::int AS i, ${keySqlOf("w")} AS k
         FROM unnest(ARRAY[${words.map(lit).join(", ")}]::text[]) WITH ORDINALITY AS t(w, i)
        ORDER BY ${keySqlOf("w")}, i`,
    );
    expect(rows.map((r) => r.k)).toEqual(
      rows.map((r) => readingKey(words[r.i - 1]!)),
    );
    const memoryOrder = words
      .map((w, i) => ({ k: readingKey(w), i: i + 1 }))
      .sort((a, b) => compareScalars(a.k, b.k) || a.i - b.i)
      .map((r) => r.i);
    expect(rows.map((r) => r.i)).toEqual(memoryOrder);
    // What it is for: case and accents do not split a letter's words.
    const by = (w: string) => rows.findIndex((r) => words[r.i - 1] === w);
    expect(by("apple")).toBeLessThan(by("École"));
    expect(by("École")).toBeLessThan(by("Zebra"));
    expect(by("Zebra")).toBeLessThan(by("zoo"));
    // A ligature sorts as its letters; signs, then digits, then letters.
    expect(by("Œdipe")).toBeLessThan(by("Oedipe roi"));
    expect(by("Œuvres")).toBeLessThan(by("ofenbach"));
    expect(by("Øyvind")).toBeLessThan(by("Oz"));
    expect(by("Æon")).toBeLessThan(by("Aerosmith"));
    for (const w of ["“Weird Al”", "«Été»", "† Brut", "🎶 song"]) {
      expect(by(w)).toBeLessThan(by("10cc"));
    }
    expect(by("2Pac")).toBeLessThan(by("À la carte"));
  });

  test("grouped values: groupOrderSql is compareGroupValues, empty ones last both ways", async () => {
    const values = [
      null,
      "",
      " ",
      "\t",
      "Apple",
      "apple",
      "“a”",
      '"a"',
      "Œdipe",
      "Oz",
      "zoo",
      "10cc",
    ];
    for (const direction of ["asc", "desc"] as const) {
      const order = dialect.sqlToQuery(
        groupOrderSql(sql.raw("v"), "text", ["value", direction]),
      );
      const rows = await driverRows<{ v: string | null }>(
        `SELECT v FROM unnest(ARRAY[${values
          .map((v) => (v === null ? "NULL" : lit(v)))
          .join(", ")}]::text[]) AS t(v)
          GROUP BY v ORDER BY ${order.sql}`,
      );
      expect(order.params).toEqual([]);
      expect(rows.map((r) => r.v)).toEqual(
        [...values].sort((a, b) => compareGroupValues(a, b, direction)),
      );
    }
  });
});

describe("every op × every domain: memory vs Postgres", () => {
  for (const [id, c] of Object.entries(CASES) as [CaseId, Case][]) {
    test(`${id} (${c.domain})`, async () => {
      const filterable = { v: { domain: c.domain } };
      const rows = ROWS[id]!;
      let checked = 0;
      for (const op of Object.keys(filterOps) as FilterOpId[]) {
        if (!opAllowsDomain(op, c.domain)) continue;
        for (const operand of operandsFor(c, op)) {
          const f = canonicalizeFilter(
            { column: "v", op, operand } as Filter,
            filterable,
          );
          const expected = memoryIds(rows, f, filterable);
          const actual = await ids(
            id,
            renderOpSql(op, c.domain, sql.raw("v"), operand),
          );
          expect({ op, operand, ids: actual }).toEqual({
            op,
            operand,
            ids: expected,
          });
          checked++;
        }
      }
      expect(checked).toBeGreaterThan(5);
    });
  }
});

describe("complement pairs are disjoint and covering in Postgres", () => {
  const negatives = (Object.keys(filterOps) as FilterOpId[]).filter(
    (op) => getFilterOp(op).complementOf !== undefined,
  );
  test("six pairs", () => {
    expect(negatives.length).toBe(6);
  });
  for (const [id, c] of Object.entries(CASES) as [CaseId, Case][]) {
    test(`${id} (${c.domain})`, async () => {
      const all = ROWS[id]!.map((r) => r.id);
      for (const neg of negatives) {
        if (!opAllowsDomain(neg, c.domain)) continue;
        const pos = getFilterOp(neg).complementOf!;
        for (const operand of operandsFor(c, neg)) {
          const p = await ids(
            id,
            renderOpSql(pos, c.domain, sql.raw("v"), operand),
          );
          const n = await ids(
            id,
            renderOpSql(neg, c.domain, sql.raw("v"), operand),
          );
          expect(p.filter((x) => n.includes(x))).toEqual([]);
          expect([...p, ...n].sort((a, b) => a - b)).toEqual(all);
        }
      }
    });
  }
});

// ── Random trees ────────────────────────────────────────────────────────

const MIXED_ROWS = 48;
const MIXED: Record<string, CaseId> = {
  t: "text",
  n: "number",
  b: "boolean",
  i: "instant",
  s: "stringArray",
};
const mixedFilterable: Filterable = Object.fromEntries(
  Object.entries(MIXED).map(([col, id]) => [
    col,
    { domain: CASES[id]!.domain },
  ]),
);

/** mulberry32 — a seeded PRNG, so a failing tree reproduces. */
function prng(seed: number): () => number {
  let a = seed;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let r = Math.imul(a ^ (a >>> 15), 1 | a);
    r = (r + Math.imul(r ^ (r >>> 7), 61 | r)) ^ r;
    return ((r ^ (r >>> 14)) >>> 0) / 4294967296;
  };
}

describe("random and/or trees: memory vs Postgres", () => {
  let mixedRows: Record<string, unknown>[] = [];

  beforeAll(async () => {
    const rand = prng(20260925);
    const pick = <T>(xs: readonly T[]): T =>
      xs[Math.floor(rand() * xs.length)]!;
    const cols = Object.entries(MIXED);
    await db.execute(
      sql.raw(
        `CREATE TEMP TABLE filter_parity_mixed (id int PRIMARY KEY, ${cols
          .map(([col, id]) => `${col} ${CASES[id]!.sqlType}`)
          .join(", ")})`,
      ),
    );
    const tuples = Array.from(
      { length: MIXED_ROWS },
      (_, row) =>
        `(${row}, ${cols.map(([, id]) => `${pick(CASES[id]!.values)}::${CASES[id]!.sqlType}`).join(", ")})`,
    );
    await db.execute(
      sql.raw(
        `INSERT INTO filter_parity_mixed (id, ${cols.map(([c]) => c).join(", ")}) VALUES ${tuples.join(", ")}`,
      ),
    );
    mixedRows = await driverRows<Record<string, unknown>>(
      "SELECT * FROM filter_parity_mixed ORDER BY id",
    );
  });

  test("400 seeded trees up to depth 4 agree", async () => {
    const rand = prng(42);
    const pick = <T>(xs: readonly T[]): T =>
      xs[Math.floor(rand() * xs.length)]!;
    const clauses = Object.entries(MIXED).flatMap(([column, id]) => {
      const c = CASES[id]!;
      return (Object.keys(filterOps) as FilterOpId[])
        .filter((op) => opAllowsDomain(op, c.domain))
        .flatMap((op) =>
          operandsFor(c, op).map((operand) => ({ column, op, operand })),
        );
    });
    const tree = (depth: number): Filter => {
      if (depth === 0 || rand() < 0.3) return pick(clauses) as Filter;
      const n = 1 + Math.floor(rand() * 3);
      const children = Array.from({ length: n }, () => tree(depth - 1));
      return rand() < 0.5 ? { and: children } : { or: children };
    };
    const targets = Object.fromEntries(
      Object.keys(MIXED).map((col) => [col, sql.raw(col)]),
    );
    const size = (f: Filter): number =>
      "and" in f
        ? f.and.reduce((n, c) => n + size(c), 0)
        : "or" in f
          ? f.or.reduce((n, c) => n + size(c), 0)
          : 1;
    let nonTrivial = 0;
    for (let i = 0; i < 400; i++) {
      let raw = tree(4);
      while (size(raw) > 50) raw = tree(4);
      const f = canonicalizeFilter(raw, mixedFilterable);
      const expected = memoryIds(mixedRows, f, mixedFilterable);
      const where = filterSql(f, targets, mixedFilterable) ?? sql`TRUE`;
      const actual = await ids("mixed", where);
      expect({ i, f, ids: actual }).toEqual({ i, f, ids: expected });
      if (expected.length > 0 && expected.length < MIXED_ROWS) nonTrivial++;
    }
    // The generator must actually exercise selective filters.
    expect(nonTrivial).toBeGreaterThan(100);
  });
});
