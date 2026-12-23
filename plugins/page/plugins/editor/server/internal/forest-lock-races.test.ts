/**
 * Races between a structural write's UNLOCKED lock-naming read and its lock,
 * on a real Postgres with the real migration chain.
 *
 * Each test holds a page's lock from an outer write, starts the write under
 * test, waits until that write is really queued on the lock (`pg_locks`, never
 * a sleep), changes the forest, commits — and only then does the queued write
 * run. So the interleaving is the one the unlocked read allows, every time.
 *
 * Every test ends on the invariant the races broke: no live row hangs off a
 * trashed one, every live row is on its parent's page, and every row is
 * reachable from a root.
 */
import {
  describe,
  test,
  expect,
  beforeAll,
  afterAll,
  beforeEach,
  afterEach,
} from "bun:test";
import { eq, sql } from "drizzle-orm";
import { drizzle, type NodePgDatabase } from "drizzle-orm/node-postgres";
import { Pool } from "pg";
import { type TestDb } from "@plugins/database/plugins/db-test-fixture/server/testing";
import { createMigratedTestDb } from "@plugins/database/plugins/db-test-fixture/plugins/migrated/server/testing";
import { collectContributions } from "@plugins/framework/plugins/server-core/core";
import { TrashEntrySchema } from "@plugins/infra/plugins/trash/core";
import { _trashEntries } from "@plugins/infra/plugins/trash/server";
import { Rank } from "@plugins/primitives/plugins/rank/core";
import { defineBlock, textBlockSchema, type Block } from "../../core";
import { pageBlockHandle } from "../../core/schemas";
import { _blocks } from "./tables";
import { Editor } from "./block-registry";
import { parseBlockData } from "./parse-block-data";
import { applyPageBlockPatch } from "./handle-patch-blocks";
import { insertNewBlock } from "./handle-create-block";
import { moveBlocksInto } from "./handle-move-blocks";
import { applyPageBlockOp } from "./handle-apply-block-op";
import { trashBlockRoots, updateBlocks } from "./forest-writer";
import { recomputePageIdSubtree } from "./page-id";
import { withPageForest, type PageForestCtx } from "./page-forest";
import { PAGE_TREE } from "./write-footprint";
import {
  deleteBlocksSubtree,
  purgeTrashedBlocks,
  untrashBlocks,
} from "./trash-blocks";

const textStub = defineBlock({
  type: "text",
  schema: textBlockSchema({}),
  empty: () => ({ text: [] }),
});

let t: TestDb;
// The fixture's own pool is `max: 1`, so concurrent writes need their own.
let pool: Pool;
let writers: NodePgDatabase;

beforeAll(async () => {
  t = await createMigratedTestDb({ prefix: "forest_lock_races_test" });
  pool = new Pool({
    connectionString: t.connectionString,
    max: 4,
    statement_timeout: 10_000,
  });
  writers = drizzle(pool);
  collectContributions([
    {
      id: "forest-lock-races-test",
      contributions: [
        Editor.BlockData(pageBlockHandle),
        Editor.BlockData(textStub),
      ],
    },
  ]);
});

afterAll(async () => {
  await pool.end();
  await t.drop();
});

beforeEach(async () => {
  await t.db.execute(sql`DELETE FROM page_blocks`);
  await t.db.execute(sql`DELETE FROM trash_entries`);
  // Three root pages: P holds a toggle-like container T with a child, Q holds
  // one line, and E is empty (its own partition has no row at all).
  await seed("P", null, null, "page", "a0");
  await seed("Q", null, null, "page", "a1");
  await seed("E", null, null, "page", "a2");
  await seed("T", "P", "P", "text", "a0");
  await seed("child", "T", "P", "text", "a0");
  await seed("line", "P", "P", "text", "a1");
  await seed("q1", "Q", "Q", "text", "a0");
});

afterEach(async () => {
  const bad = await t.db.execute<{ id: string }>(sql`
    SELECT c.id FROM page_blocks c JOIN page_blocks p ON p.id = c.parent_id
     WHERE c.deleted_at IS NULL
       AND (p.deleted_at IS NOT NULL
         OR c.page_id IS DISTINCT FROM
            CASE WHEN p.type = 'page' THEN p.id ELSE p.page_id END)`);
  expect(bad.rows).toEqual([]);
  const detached = await t.db.execute<{ id: string }>(sql`
    WITH RECURSIVE down AS (
      SELECT id FROM page_blocks WHERE parent_id IS NULL
      UNION
      SELECT b.id FROM page_blocks b JOIN down d ON b.parent_id = d.id
    )
    SELECT id FROM page_blocks WHERE id NOT IN (SELECT id FROM down)`);
  expect(detached.rows).toEqual([]);
});

async function seed(
  id: string,
  parentId: string | null,
  pageId: string | null,
  type: string,
  rank: string,
): Promise<void> {
  await t.db.insert(_blocks).values({
    id,
    parentId,
    pageId,
    type,
    rank,
    data: parseBlockData(
      type,
      type === "page" ? { title: id, icon: null } : { text: id },
    ),
  });
}

async function row(id: string) {
  const [r] = await t.db.select().from(_blocks).where(eq(_blocks.id, id));
  return r;
}

async function trashed(id: string): Promise<boolean> {
  const r = await row(id);
  if (!r) throw new Error(`${id} is gone`);
  return r.deletedAt !== null;
}

/** Reparent `id` as the move handlers do, inside a held lock. */
async function move(
  ctx: PageForestCtx,
  id: string,
  parentId: string,
  rank: string,
): Promise<void> {
  await updateBlocks(ctx.tx, [{ id, changes: { parentId, rank } }]);
  await recomputePageIdSubtree(ctx.tx, id);
}

/** Resolve once `n` writes wait on a page lock of this database. */
async function queuedOnLock(n = 1): Promise<void> {
  for (let i = 0; i < 300; i++) {
    const res = await t.db.execute<{ n: number }>(sql`
      SELECT count(*)::int AS n FROM pg_locks
       WHERE locktype = 'advisory' AND NOT granted
         AND database = (SELECT oid FROM pg_database
                          WHERE datname = current_database())`);
    if (res.rows[0]!.n >= n) return;
    await Bun.sleep(10);
  }
  throw new Error(`never saw ${n} write(s) queued on a page lock`);
}

/**
 * Run `queued` so that its lock-naming read sees the forest BEFORE `change` and
 * its locked body runs AFTER it.
 */
async function interleave<T>(
  scopes: (string | null)[],
  change: (ctx: PageForestCtx) => Promise<void>,
  queued: () => Promise<T>,
): Promise<PromiseSettledResult<T>> {
  let pending: Promise<PromiseSettledResult<T>[]> | undefined;
  await withPageForest(
    scopes,
    async (ctx) => {
      // Before anything starts: `change` may move a page, and a second run of
      // this body would start `queued` twice.
      ctx.requireScopes([PAGE_TREE]);
      pending = Promise.allSettled([queued()]);
      await queuedOnLock();
      await change(ctx);
    },
    writers,
  );
  return (await pending!)[0]!;
}

async function onlyEntry() {
  const all = await t.db.select().from(_trashEntries);
  expect(all).toHaveLength(1);
  return TrashEntrySchema.parse(all[0]);
}

const lineBlock = (id: string, parentId: string, pageId: string): Block => ({
  id,
  parentId,
  pageId,
  type: "text",
  data: { text: "new" },
  rank: Rank.from("a5"),
  expanded: true,
  createdAt: new Date(),
  updatedAt: new Date(),
});

describe("trashing a subtree against a concurrent move", () => {
  test("a block moved INTO the subtree meanwhile is trashed with it", async () => {
    const res = await interleave(
      ["P"],
      (ctx) => move(ctx, "line", "T", "a4"),
      () => deleteBlocksSubtree(["T"], writers),
    );
    expect(res.status).toBe("fulfilled");
    expect(await trashed("line")).toBe(true);
    expect((await row("line"))!.trashEntryId).toBe((await onlyEntry()).id);
  });

  test("a block moved OUT of the subtree meanwhile stays live", async () => {
    await interleave(
      ["P"],
      (ctx) => move(ctx, "child", "P", "a4"),
      () => deleteBlocksSubtree(["T"], writers),
    );
    expect(await trashed("T")).toBe(true);
    expect(await trashed("child")).toBe(false);
  });

  test("a sub-page moved in brings a partition the delete had not locked", async () => {
    await seed("S", "Q", "Q", "page", "a4");
    await seed("s1", "S", "S", "text", "a0");
    await interleave(
      ["P", "Q"],
      (ctx) => move(ctx, "S", "T", "a4"),
      () => deleteBlocksSubtree(["T"], writers),
    );
    expect(await trashed("S")).toBe(true);
    expect(await trashed("s1")).toBe(true);
  });

  test("the root itself moved to another page: trashed there, whole", async () => {
    await interleave(
      ["P", "Q"],
      (ctx) => move(ctx, "T", "Q", "a4"),
      () => deleteBlocksSubtree(["T"], writers),
    );
    expect(await trashed("T")).toBe(true);
    expect(await trashed("child")).toBe(true);
    expect((await row("T"))!.pageId).toBe("Q");
  });
});

describe("trashing against a concurrent insert", () => {
  test("a delete of an EMPTY page excludes a writer inserting into it", async () => {
    // The delete locks the page's own (row-less) partition, so it waits here.
    await interleave(
      ["E"],
      async (ctx) => {
        await ctx.tx.insert(_blocks).values({
          id: "e1",
          parentId: "E",
          pageId: "E",
          type: "text",
          rank: "a0",
          data: parseBlockData("text", { text: "typed" }),
        });
      },
      () => deleteBlocksSubtree(["E"], writers),
    );
    expect(await trashed("e1")).toBe(true);
  });

  test("a write into a page trashed meanwhile is refused, and writes nothing", async () => {
    await deleteBlocksSubtree(["E"], writers);
    await expect(
      applyPageBlockPatch(
        "E",
        { creates: [lineBlock("e2", "E", "E")], updates: [], deleteIds: [] },
        writers,
      ),
    ).rejects.toThrow(/not found/);
    expect(await row("e2")).toBeUndefined();
  });

  test("a new block whose parent was trashed meanwhile is a 404, not an orphan", async () => {
    const res = await interleave(
      ["P"],
      async (ctx) => {
        await ctx.tx.execute(sql`
          INSERT INTO trash_entries (id, source_id, root_entity_id, label)
          VALUES ('trash-x', 'page-blocks', 'T', 'T')`);
        await trashBlockRoots(ctx.tx, ["T", "child"], "trash-x");
      },
      () =>
        insertNewBlock(
          { parentId: "T", type: "text", data: { text: "new" } },
          writers,
        ),
    );
    expect(res).toMatchObject({ status: "rejected", reason: { status: 404 } });
  });

  test("a new block follows a parent that moved to another page", async () => {
    const res = await interleave(
      ["P", "Q"],
      (ctx) => move(ctx, "T", "Q", "a4"),
      () =>
        insertNewBlock(
          { afterId: "child", type: "text", data: { text: "new" } },
          writers,
        ),
    );
    expect(res).toMatchObject({
      status: "fulfilled",
      value: { parentId: "T", pageId: "Q" },
    });
  });

  test("a create under a parent that left the page is refused", async () => {
    const res = await interleave(
      ["P", "Q"],
      (ctx) => move(ctx, "T", "Q", "a4"),
      () =>
        applyPageBlockPatch(
          "P",
          { creates: [lineBlock("n", "T", "P")], updates: [], deleteIds: [] },
          writers,
        ),
    );
    expect(res.status).toBe("rejected");
    expect(await row("n")).toBeUndefined();
  });
});

describe("a move whose blocks changed page meanwhile", () => {
  test("re-runs holding the page it really writes", async () => {
    const runs: string[] = [];
    await interleave(
      ["P", "Q"],
      (ctx) => move(ctx, "T", "Q", "a4"),
      () =>
        // Named from a stale read: `T` was on P when the locks were chosen.
        withPageForest(
          ["P"],
          async (ctx) => {
            runs.push("run");
            await move(ctx, "line", "T", "a4");
          },
          writers,
        ),
    );
    expect(runs).toHaveLength(2);
    expect((await row("line"))!.pageId).toBe("Q");
  });

  test("waits for a delete of its destination on the page it moved to", async () => {
    // `T` leaves P for Q while the move waits on P, and a delete of `T` is
    // already next in line on Q. The move named only P.
    let moving: Promise<PromiseSettledResult<unknown>[]> | undefined;
    let deleting: Promise<unknown> | undefined;
    await withPageForest(
      ["P", "Q"],
      async (ctx) => {
        moving = Promise.allSettled([
          moveBlocksInto(
            { ids: ["line"], parentId: "T", afterId: null },
            writers,
          ),
        ]);
        await queuedOnLock();
        deleting = withPageForest(
          "Q",
          async ({ tx }) => {
            await tx.execute(sql`
              INSERT INTO trash_entries (id, source_id, root_entity_id, label)
              VALUES ('trash-x', 'page-blocks', 'T', 'T')`);
            await trashBlockRoots(tx, ["T", "child"], "trash-x");
            // Uncommitted: the move must be waiting for Q, not reading `T` live.
            await queuedOnLock();
          },
          writers,
        );
        await queuedOnLock(2);
        await move(ctx, "T", "Q", "a4");
      },
      writers,
    );
    await deleting;
    expect((await moving!)[0]).toMatchObject({
      status: "rejected",
      reason: { status: 404 },
    });
    expect(await row("line")).toMatchObject({
      parentId: "P",
      pageId: "P",
      deletedAt: null,
    });
  });

  test("after-commit work of an abandoned run never fires", async () => {
    const fired: number[] = [];
    let run = 0;
    await withPageForest(
      ["P"],
      async (ctx) => {
        const n = ++run;
        ctx.afterCommit(() => {
          fired.push(n);
        });
        await move(ctx, "line", "Q", "a4");
      },
      writers,
    );
    expect(fired).toEqual([2]);
  });
});

describe("page moves that cross", () => {
  // A on P, B on Q, C on R: no two of these pages share a parent page, so two
  // moves of them hold disjoint page locks.
  beforeEach(async () => {
    await seed("R", null, null, "page", "a3");
    await seed("A", "P", "P", "page", "a5");
    await seed("B", "Q", "Q", "page", "a5");
    await seed("C", "R", "R", "page", "a5");
  });

  /** Resolve once `n` sessions of this database wait on a lock of any kind. */
  async function waiting(n: number): Promise<void> {
    for (let i = 0; i < 300; i++) {
      const res = await t.db.execute<{ n: number }>(sql`
        SELECT count(*)::int AS n FROM pg_stat_activity
         WHERE datname = current_database() AND wait_event_type = 'Lock'`);
      if (res.rows[0]!.n >= n) return;
      await Bun.sleep(10);
    }
    throw new Error(`never saw ${n} session(s) waiting on a lock`);
  }

  /**
   * Start both writes and let neither place its page before the other has gone
   * as far as it can: the pages' rows are held (`NO KEY`, so a foreign-key check
   * on them passes), which stops a write between its cycle check and its UPDATE.
   */
  async function cross(
    first: () => Promise<unknown>,
    second: () => Promise<unknown>,
  ): Promise<PromiseSettledResult<unknown>[]> {
    let both: Promise<PromiseSettledResult<unknown>[]> | undefined;
    await writers.transaction(async (tx) => {
      await tx.execute(
        sql`SELECT id FROM page_blocks WHERE id IN ('A', 'B') FOR NO KEY UPDATE`,
      );
      const one = first();
      await waiting(1);
      both = Promise.allSettled([one, second()]);
      await waiting(2);
    });
    return both!;
  }

  const moveInto = (id: string, parentId: string) => () =>
    moveBlocksInto({ ids: [id], parentId, afterId: null }, writers);

  /** The first paste of a cut page: the node keeps the page's own id. */
  const pasteInto = (id: string, pageId: string) => () =>
    applyPageBlockOp(
      pageId,
      {
        kind: "paste",
        afterId: null,
        parentId: pageId,
        forest: [
          {
            id,
            type: "page",
            data: { title: id, icon: null },
            expanded: false,
            children: [],
            pageSource: { pageId: id },
          },
        ],
      },
      writers,
    );

  test("A into B while B goes into A: the second is refused", async () => {
    const [first, second] = await cross(moveInto("A", "B"), moveInto("B", "A"));
    expect(first!.status).toBe("fulfilled");
    expect(second).toMatchObject({
      status: "rejected",
      reason: { status: 400 },
    });
    expect((await row("A"))!.pageId).toBe("B");
    expect((await row("B"))!.pageId).toBe("Q");
  });

  // The paste locks every page inside the one it moves, so these two meet on
  // A's own lock too; the next test is the one only the page-tree lock stops.
  test("a paste of A into B while B goes into A: the second is refused", async () => {
    const [first, second] = await cross(
      pasteInto("A", "B"),
      moveInto("B", "A"),
    );
    expect(first!.status).toBe("fulfilled");
    expect(second).toMatchObject({
      status: "rejected",
      reason: { status: 400 },
    });
  });

  test("a paste whose page gained a sub-page after its locks were named", async () => {
    // C goes into A while the paste of A into B waits, so the paste does not
    // hold C — and B goes into C at the same time.
    let done: Promise<PromiseSettledResult<unknown>[]> | undefined;
    await writers.transaction(async (rows) => {
      await rows.execute(
        sql`SELECT id FROM page_blocks WHERE id IN ('A', 'B') FOR NO KEY UPDATE`,
      );
      let paste: Promise<unknown> | undefined;
      await withPageForest(
        ["A", "R"],
        async (ctx) => {
          ctx.requireScopes([PAGE_TREE]);
          paste = pasteInto("A", "B")();
          await queuedOnLock();
          await move(ctx, "C", "A", "a4");
        },
        writers,
      );
      await waiting(1);
      done = Promise.allSettled([paste!, moveInto("B", "C")()]);
      await waiting(2);
    });
    // Either may take the page-tree lock first; the other sees its page there.
    const [pasted, moved] = await done!;
    if (pasted!.status === "fulfilled") {
      expect(moved).toMatchObject({
        status: "rejected",
        reason: { status: 400 },
      });
    } else {
      expect(pasted).toMatchObject({ reason: { status: 409 } });
      expect(moved!.status).toBe("fulfilled");
    }
  });
});

describe("the page-tree lock", () => {
  /** Whether `write` has to wait while another write holds the page-tree lock. */
  async function waitsForPageTree(
    write: () => Promise<unknown>,
  ): Promise<boolean> {
    let waited = false;
    let pending: Promise<unknown> | undefined;
    await withPageForest(
      [],
      async (ctx) => {
        ctx.requireScopes([PAGE_TREE]);
        pending = write();
        waited = await Promise.race([
          pending.then(() => false),
          queuedOnLock().then(() => true),
        ]);
      },
      writers,
    );
    await pending;
    return waited;
  }

  test("a page moved within its page does not wait for it", async () => {
    await seed("S", "P", "P", "page", "a5");
    expect(
      await waitsForPageTree(() =>
        moveBlocksInto({ ids: ["S"], parentId: "T", afterId: null }, writers),
      ),
    ).toBe(false);
  });

  test("a page moved to another page waits, whether or not its writer checks for a cycle", async () => {
    await seed("S", "P", "P", "page", "a5");
    expect(
      await waitsForPageTree(() =>
        withPageForest(["P", "Q"], (ctx) => move(ctx, "S", "Q", "a5"), writers),
      ),
    ).toBe(true);
    expect((await row("S"))!.pageId).toBe("Q");
    expect(
      await waitsForPageTree(() =>
        withPageForest(
          ["P", "Q"],
          ({ tx }) =>
            updateBlocks(tx, [
              { id: "S", changes: { parentId: "P", pageId: "P", rank: "a5" } },
            ]),
          writers,
        ),
      ),
    ).toBe(true);
    expect((await row("S"))!.pageId).toBe("P");
  });
});

describe("purge", () => {
  test("a purge racing a restore deletes nothing that came back", async () => {
    await deleteBlocksSubtree(["T"], writers);
    const entry = await onlyEntry();
    let restore: Promise<unknown> | undefined;
    let purge: Promise<unknown> | undefined;
    await withPageForest(
      ["P"],
      async () => {
        // Both have read the entry's rows as trashed; the restore is first in
        // the lock's queue, so the purge runs over rows that are live again.
        restore = untrashBlocks(entry, writers);
        await queuedOnLock();
        purge = purgeTrashedBlocks([entry], writers);
        await queuedOnLock(2);
      },
      writers,
    );
    await Promise.all([restore, purge]);
    expect(await trashed("T")).toBe(false);
    expect(await trashed("child")).toBe(false);
  });

  test("a live block under a trashed one keeps its entry from being purged, and only that one", async () => {
    await deleteBlocksSubtree(["T"], writers);
    const entry = await onlyEntry();
    await deleteBlocksSubtree(["q1"], writers);
    const clean = (await t.db.select().from(_trashEntries))
      .map((e) => TrashEntrySchema.parse(e))
      .find((e) => e.id !== entry.id)!;
    // The state the old race left behind; no writer can reach it any more.
    await t.db
      .update(_blocks)
      .set({ parentId: "T" })
      .where(eq(_blocks.id, "line"));
    await expect(purgeTrashedBlocks([entry, clean], writers)).rejects.toThrow(
      /line/,
    );
    // Only the damaged entry is kept, with every block it holds.
    expect(await row("q1")).toBeUndefined();
    expect((await onlyEntry()).id).toBe(entry.id);
    expect(await trashed("line")).toBe(false);
    expect(await trashed("T")).toBe(true);
    await t.db
      .update(_blocks)
      .set({ parentId: "P" })
      .where(eq(_blocks.id, "line"));
  });

  test("a live block two cascades away (page_id, then parent_id) stops it", async () => {
    await seed("x", "Q", "Q", "text", "a4");
    await seed("y", "x", "Q", "text", "a0");
    await deleteBlocksSubtree(["E"], writers);
    const entry = await onlyEntry();
    // `x` is trashed under an entry this purge is not given, so `y`, reached
    // only through it, is the one live block in the way.
    await t.db.execute(sql`
      INSERT INTO trash_entries (id, source_id, root_entity_id, label)
      VALUES ('trash-x', 'page-blocks', 'x', 'x')`);
    await t.db
      .update(_blocks)
      .set({ pageId: "E", deletedAt: new Date(), trashEntryId: "trash-x" })
      .where(eq(_blocks.id, "x"));
    await expect(purgeTrashedBlocks([entry], writers)).rejects.toThrow(/\(y\)/);
    expect(await trashed("y")).toBe(false);
    expect(await trashed("E")).toBe(true);
    await t.db
      .update(_blocks)
      .set({ pageId: "Q", deletedAt: null, trashEntryId: null })
      .where(eq(_blocks.id, "x"));
  });

  test("a live block the page_id cascade alone would take stops it too", async () => {
    await deleteBlocksSubtree(["E"], writers);
    const entry = await onlyEntry();
    await t.db.update(_blocks).set({ pageId: "E" }).where(eq(_blocks.id, "q1"));
    await expect(purgeTrashedBlocks([entry], writers)).rejects.toThrow(/q1/);
    expect(await trashed("q1")).toBe(false);
    await t.db.update(_blocks).set({ pageId: "Q" }).where(eq(_blocks.id, "q1"));
  });
});

describe("a loop of parents", () => {
  test("no writer can commit one: a bare re-parent that asked nothing is refused", async () => {
    await expect(
      withPageForest("P", (ctx) => move(ctx, "T", "child", "a0"), writers),
    ).rejects.toMatchObject({ status: 409 });
    expect((await row("T"))!.parentId).toBe("P");
  });

  test("re-scoping a subtree already caught in one ends", async () => {
    await t.db.execute(
      sql`UPDATE page_blocks SET parent_id = 'child' WHERE id = 'T'`,
    );
    await withPageForest(
      "P",
      (ctx) => recomputePageIdSubtree(ctx.tx, "T"),
      writers,
    );
    // Back out of the loop: the file's own invariant holds again.
    await withPageForest("P", (ctx) => move(ctx, "T", "P", "a0"), writers);
    expect((await row("T"))!.parentId).toBe("P");
  });
});
