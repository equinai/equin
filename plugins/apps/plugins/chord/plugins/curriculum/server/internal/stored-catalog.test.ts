/**
 * The stored catalog row against a real Postgres: which row answers for which
 * index, and what a row written by other code reads as.
 *
 * Run: `./equin test plugins/apps/plugins/chord/plugins/curriculum`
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
import {
  createTestDb,
  type TestDb,
} from "@plugins/database/plugins/db-test-fixture/server/testing";
import {
  chordTokenFromParts,
  type TokenSetCount,
} from "@plugins/apps/plugins/chord/plugins/song-index/core";
import { foldCatalog } from "./fold-catalog";
import {
  catalogCodeDigest,
  readCatalogStamp,
  readStoredCatalog,
  writeStoredCatalog,
} from "./stored-catalog";

let t: TestDb;

const I = chordTokenFromParts({ root: 0, intervals: [4, 3], inversion: 0 });
const V = chordTokenFromParts({ root: 7, intervals: [4, 3], inversion: 0 });
const SETS: TokenSetCount[] = [
  { mode: "major", tokens: [I, V], windows: 3 },
  { mode: "major", tokens: [I], windows: 1 },
];
const CATALOG = foldCatalog(SETS);
const code = () => Promise.resolve("this-code");

beforeAll(async () => {
  t = await createTestDb({ prefix: "chord_catalog_test" });
  // Mirrors `tables.ts`: the throwaway database runs no migrations.
  await t.db.execute(sql`
    CREATE TABLE chord_catalog (
      id integer PRIMARY KEY,
      index_key text NOT NULL,
      code_digest text NOT NULL,
      catalog jsonb NOT NULL,
      updated_at timestamptz NOT NULL DEFAULT now()
    )
  `);
});
afterAll(async () => {
  await t?.drop();
});
beforeEach(async () => {
  await t.db.execute(sql`DELETE FROM chord_catalog`);
});

describe("the stored catalog", () => {
  test("is null before any build", async () => {
    expect(await readCatalogStamp(t.db, "index-a")).toBeNull();
    expect(await readStoredCatalog(t.db, "index-a", code)).toBeNull();
  });

  test("reads back exactly what was built", async () => {
    const stamp = { indexKey: "index-a", codeDigest: "this-code" };
    await writeStoredCatalog(t.db, stamp, CATALOG);
    expect(await readCatalogStamp(t.db, "index-a")).toEqual(stamp);
    expect(await readStoredCatalog(t.db, "index-a", code)).toEqual({
      stamp,
      catalog: CATALOG,
    });
  });

  test("never answers for another index", async () => {
    await writeStoredCatalog(
      t.db,
      { indexKey: "index-a", codeDigest: "this-code" },
      CATALOG,
    );
    expect(await readCatalogStamp(t.db, "index-b")).toBeNull();
    expect(await readStoredCatalog(t.db, "index-b", code)).toBeNull();
  });

  test("a second build replaces the first", async () => {
    await writeStoredCatalog(
      t.db,
      { indexKey: "index-a", codeDigest: "this-code" },
      foldCatalog([]),
    );
    await writeStoredCatalog(
      t.db,
      { indexKey: "index-b", codeDigest: "this-code" },
      CATALOG,
    );
    expect(await readCatalogStamp(t.db, "index-a")).toBeNull();
    expect((await readStoredCatalog(t.db, "index-b", code))?.catalog).toEqual(
      CATALOG,
    );
  });

  test("another code's row is answered while it still reads as a catalog", async () => {
    await writeStoredCatalog(
      t.db,
      { indexKey: "index-a", codeDigest: "older-code" },
      CATALOG,
    );
    const stored = await readStoredCatalog(t.db, "index-a", code);
    expect(stored?.stamp.codeDigest).toBe("older-code");
    expect(stored?.catalog).toEqual(CATALOG);
  });

  test("another code's shape is not built yet; this code's is a bug", async () => {
    const insert = (digest: string) =>
      t.db.execute(sql`
        INSERT INTO chord_catalog (id, index_key, code_digest, catalog)
        VALUES (1, 'index-a', ${digest}, '{"shelves": []}')
        ON CONFLICT (id) DO UPDATE SET code_digest = EXCLUDED.code_digest
      `);
    await insert("older-code");
    expect(await readStoredCatalog(t.db, "index-a", code)).toBeNull();
    await insert("this-code");
    await expect(readStoredCatalog(t.db, "index-a", code)).rejects.toThrow();
  });
});

test("the code that builds the catalog can be digested", async () => {
  expect(await catalogCodeDigest()).toMatch(/^[0-9a-f]{64}$/);
});
