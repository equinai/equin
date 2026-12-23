/**
 * Real-DB suite for the cross-page selection move (`moveBlocksInto`): what a
 * move of many blocks leaves behind (every block's parent, page and order), and
 * what it does when its destination changes page while it waits for the lock.
 *
 * Run: `./equin test plugins/page/plugins/editor/server/internal/handle-move-blocks.test.ts`
 * (requires the running embedded cluster — `./equin build` first).
 */

import {
  describe,
  test,
  expect,
  beforeAll,
  afterAll,
  beforeEach,
} from "bun:test";
import { eq, sql } from "drizzle-orm";
import { Pool } from "pg";
import { drizzle, type NodePgDatabase } from "drizzle-orm/node-postgres";
import { z } from "zod";
import { executeRows } from "@plugins/database/plugins/sql-rows/core";
import { type TestDb } from "@plugins/database/plugins/db-test-fixture/server/testing";
import { createMigratedTestDb } from "@plugins/database/plugins/db-test-fixture/plugins/migrated/server/testing";
import { collectContributions } from "@plugins/framework/plugins/server-core/core";
import { defineBlock, textBlockSchema } from "../../core";
import { pageBlockHandle } from "../../core/schemas";
import { Editor } from "./block-registry";
import { moveBlocksInto } from "./handle-move-blocks";
import { turnBlockIntoPage } from "./handle-turn-into-page";
import { withPageForest, type PageForestTx } from "./page-forest";
import { parseBlockData } from "./parse-block-data";
import { _blocks } from "./tables";

// Stand-in for `page/text`, which imports this plugin (importing it back would
// be a cycle).
const textBlockStub = defineBlock({
  type: "text",
  schema: textBlockSchema({}),
  empty: () => ({ text: [] }),
});

let t: TestDb;
/** Two connections besides the fixture's: the holder, the first and the second writer. */
let poolA: Pool;
let poolB: Pool;
let dbA: NodePgDatabase;
let dbB: NodePgDatabase;

beforeAll(async () => {
  t = await createMigratedTestDb({ prefix: "move_blocks_test" });
  poolA = new Pool({ connectionString: t.connectionString, max: 1 });
  poolB = new Pool({ connectionString: t.connectionString, max: 1 });
  dbA = drizzle(poolA);
  dbB = drizzle(poolB);
  collectContributions([
    {
      id: "move-blocks-test",
      contributions: [
        Editor.BlockData(pageBlockHandle),
        Editor.BlockData(textBlockStub),
      ],
    },
  ]);
});

afterAll(async () => {
  await poolA.end();
  await poolB.end();
  await t.drop();
});

beforeEach(async () => {
  await t.db.execute(sql`DELETE FROM page_blocks`);
});

interface Seed {
  id: string;
  parentId: string | null;
  pageId: string | null;
  rank: string;
  type?: "page" | "text";
}

/** Inserts in the order given: parents before their children. */
async function seed(rows: Seed[]): Promise<void> {
  await t.db.insert(_blocks).values(
    rows.map(({ type = "text", ...r }) => ({
      ...r,
      type,
      data: parseBlockData(
        type,
        type === "page" ? { title: r.id, icon: null } : { text: [] },
      ),
    })),
  );
}

/** Every child of `parentId` in rank order, with the page it is filed under. */
async function children(parentId: string) {
  const rows = await t.db
    .select({ id: _blocks.id, rank: _blocks.rank, pageId: _blocks.pageId })
    .from(_blocks)
    .where(eq(_blocks.parentId, parentId));
  return rows
    .sort((x, y) => (x.rank < y.rank ? -1 : 1))
    .map(({ id, pageId }) => ({ id, pageId }));
}

const pad = (i: number) => String(i + 1).padStart(3, "0");

/**
 * Resolves once `count` writers of this database are queued on a page lock,
 * `writer` being the last of them. A writer that ends without queueing throws
 * here, rather than leaving this waiting with the lock held.
 */
async function queuedOnLock(
  tx: PageForestTx,
  count: number,
  writer: Promise<unknown>,
): Promise<void> {
  let ended = false;
  const end = () => {
    ended = true;
  };
  writer.then(end, end);
  for (;;) {
    const [r] = await executeRows(tx, {
      label: "writers queued on a page lock",
      query: sql`
        SELECT count(*)::int AS n FROM pg_locks
        WHERE locktype = 'advisory' AND NOT granted
          AND database = (SELECT oid FROM pg_database WHERE datname = current_database())`,
      row: z.object({ n: z.number() }),
    });
    if (r!.n >= count) return;
    if (ended) {
      await writer;
      throw new Error("a writer finished without waiting for the page lock");
    }
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
}

/**
 * Runs `first` then `second` on page P with `second` having read which pages to
 * lock BEFORE `first` changed anything: P is held until both are queued on it,
 * and Postgres grants a contended lock in arrival order.
 */
async function secondReadsBeforeFirstWrites(
  first: () => Promise<unknown>,
  second: () => Promise<unknown>,
): Promise<void> {
  let running: Promise<unknown>[] = [];
  await withPageForest(
    "P",
    async ({ tx }) => {
      running = [first()];
      await queuedOnLock(tx, 1, running[0]!);
      running.push(second());
      await queuedOnLock(tx, 2, running[1]!);
    },
    t.db,
  );
  await Promise.all(running);
}

describe("moveBlocksInto", () => {
  test("a move of many batches keeps every block's parent, page and order", async () => {
    const ids = Array.from({ length: 50 }, (_, i) => `b${pad(i)}`);
    await seed([
      { id: "P", parentId: null, pageId: null, rank: "a1", type: "page" },
      { id: "Q", parentId: null, pageId: null, rank: "a2", type: "page" },
      { id: "stays", parentId: "P", pageId: "P", rank: "a1" },
      { id: "first", parentId: "Q", pageId: "Q", rank: "a1" },
      { id: "last", parentId: "Q", pageId: "Q", rank: "a2" },
      ...ids.map((id, i) => ({
        id,
        parentId: "P",
        pageId: "P",
        rank: `b${pad(i)}5`,
      })),
      ...ids.map((id) => ({
        id: `${id}-child`,
        parentId: id,
        pageId: "P",
        rank: "a1",
      })),
    ]);

    // Named out of order: the document's order is what must survive.
    await moveBlocksInto(
      { ids: [...ids].reverse(), parentId: "Q", afterId: "first" },
      t.db,
    );

    expect(await children("Q")).toEqual(
      ["first", ...ids, "last"].map((id) => ({ id, pageId: "Q" })),
    );
    for (const id of ids)
      expect(await children(id)).toEqual([{ id: `${id}-child`, pageId: "Q" }]);
    expect(await children("P")).toEqual([{ id: "stays", pageId: "P" }]);
  });

  test("a move within one page puts right a block filed under the wrong page", async () => {
    await seed([
      { id: "P", parentId: null, pageId: null, rank: "a1", type: "page" },
      { id: "Q", parentId: null, pageId: null, rank: "a2", type: "page" },
      { id: "x", parentId: "P", pageId: "P", rank: "a1" },
      { id: "stray", parentId: "x", pageId: "Q", rank: "a1" },
      { id: "y", parentId: "P", pageId: "P", rank: "a2" },
    ]);
    await moveBlocksInto({ ids: ["x"], parentId: "y", afterId: null }, t.db);
    expect(await children("P")).toEqual([{ id: "y", pageId: "P" }]);
    expect(await children("y")).toEqual([{ id: "x", pageId: "P" }]);
    expect(await children("x")).toEqual([{ id: "stray", pageId: "P" }]);
  });

  describe("the destination changes page while the move waits for the lock", () => {
    const ids = Array.from({ length: 20 }, (_, i) => `b${pad(i)}`);
    beforeEach(async () => {
      await seed([
        { id: "P", parentId: null, pageId: null, rank: "a1", type: "page" },
        { id: "Q", parentId: null, pageId: null, rank: "a2", type: "page" },
        { id: "to", parentId: "P", pageId: "P", rank: "a1" },
        { id: "kept", parentId: "to", pageId: "P", rank: "a1" },
        ...ids.map((id, i) => ({
          id,
          parentId: "P",
          pageId: "P",
          rank: `b${pad(i)}5`,
        })),
        { id: "nested", parentId: ids[0]!, pageId: "P", rank: "a1" },
      ]);
    });
    const move = () =>
      moveBlocksInto({ ids, parentId: "to", afterId: "kept" }, dbB);

    test("turned into a page: the blocks are filed under it", async () => {
      await secondReadsBeforeFirstWrites(
        () =>
          turnBlockIntoPage(
            "to",
            { title: "To", seedChild: { type: "text", data: { text: [] } } },
            dbA,
          ),
        move,
      );
      expect(await children("P")).toEqual([{ id: "to", pageId: "P" }]);
      expect(await children("to")).toEqual(
        ["kept", ...ids].map((id) => ({ id, pageId: "to" })),
      );
      expect(await children(ids[0]!)).toEqual([{ id: "nested", pageId: "to" }]);
    });

    test("moved to another page: the blocks follow it there", async () => {
      await secondReadsBeforeFirstWrites(
        () =>
          moveBlocksInto({ ids: ["to"], parentId: "Q", afterId: null }, dbA),
        move,
      );
      expect(await children("Q")).toEqual([{ id: "to", pageId: "Q" }]);
      expect(await children("to")).toEqual(
        ["kept", ...ids].map((id) => ({ id, pageId: "Q" })),
      );
      expect(await children(ids[0]!)).toEqual([{ id: "nested", pageId: "Q" }]);
    });
  });
});
