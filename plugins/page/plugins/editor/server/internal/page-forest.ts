import { inArray, sql } from "drizzle-orm";
import type { NodePgDatabase } from "drizzle-orm/node-postgres";
import { z } from "zod";
import { db, currentTxId } from "@plugins/database/server";
import { executeRows } from "@plugins/database/plugins/sql-rows/core";
import { HttpError } from "@plugins/infra/plugins/endpoints/server";
import type { RankExecutor } from "@plugins/primitives/plugins/rank/server";
import { _blocks } from "./tables";
import { loadPagesBlocks, type BlockRow } from "./forest";
import type { BlockReadExecutor } from "./page-id";
import { reconcileDocRanks } from "./doc-rank";
import {
  PAGE_TREE,
  placedRows,
  reparentedRows,
  writtenScopes,
  type LockScope,
} from "./write-footprint";
import { PAGE_BLOCK_TYPE } from "../../core";

/**
 * Advisory-lock namespace for "structural write to one page's block forest".
 * Arbitrary but fixed: `pg_advisory_xact_lock(classid, objid)` partitions the
 * lock space by `classid`, so this constant keeps our keys from colliding with
 * any other advisory-lock user in the cluster (e.g. the jobs lock).
 */
const PAGE_FOREST_LOCK_CLASS = 0x70616765; // "page"

/**
 * A forest a structural write touches, named by the page that scopes it.
 *
 * `null` is the WORKSPACE ROOT — the sibling space of root pages. It is a forest
 * like any other (`(parent_id, rank)` with `parent_id IS NULL` has its own live
 * unique index) and must serialize like one, so it is a first-class scope rather
 * than a hole a caller can fall through. It is spelled as the row's own
 * `page_id`, so a caller hands over the value it already has and cannot forget
 * to translate it.
 */
export type PageScope = string | null;

/**
 * Lock-key stand-in for the workspace root. A control character keeps it out of
 * the block-id space (ids are `block-<ts>-<rand>` / user-visible page ids), so it
 * can never collide with a real page's key by construction rather than by luck.
 */
const WORKSPACE_ROOT_SCOPE = "\u0000workspace-root";

/** Lock-key stand-in for {@link PAGE_TREE}, outside the block-id space likewise. */
const PAGE_TREE_SCOPE = "\u0000page-tree";

/**
 * 32-bit FNV-1a over the page id. A hash collision costs only extra
 * serialization between two unrelated pages — never correctness — so a cheap
 * stable hash is the right tool, and computing it HERE (rather than with
 * Postgres' `hashtextextended`) keeps the key independent of an internal catalog
 * function's behaviour across versions.
 */
function pageLockKey(scope: string): number {
  let hash = 0x811c9dc5;
  for (let i = 0; i < scope.length; i++) {
    hash ^= scope.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  // Postgres' int4 is signed; `| 0` lands the value in range.
  return hash | 0;
}

/**
 * A transaction PROVEN to hold the write lock on the forests it names.
 *
 * The brand is unforgeable: {@link withPageForest} is its only producer, so a
 * handler that opens a bare `db.transaction` holds a `RankExecutor` and every
 * write helper it reaches for fails to compile. That closes the TRANSITIVE half
 * of the guardrail — the direct half (importing `_blocks` and writing it by
 * hand) is closed by the `page-editor/no-adhoc-forest-write` lint rule. Neither
 * is sufficient alone; this is the same pair
 * `database/no-pool-await-in-transaction` names in its own header.
 */
declare const forestTx: unique symbol;
export type PageForestTx = RankExecutor & { readonly [forestTx]: true };

export interface PageForestCtx {
  /** The locked transaction. Every forest write requires it. */
  readonly tx: PageForestTx;
  /**
   * Every LIVE row of the locked pages, loaded under the lock. Memoized, and
   * LAZY — the laziness is what makes "the read happened under the lock" true by
   * CONSTRUCTION: there is no earlier point at which a handler could read. It
   * also means a delete/purge spanning many pages pays for no forest it never
   * reads.
   */
  forest(): Promise<BlockRow[]>;
  /**
   * State the scopes this write turns out to need, once its rows are read under
   * the lock. Any that is not held abandons this run and starts another holding
   * it too. `withPageForest` checks every write before it commits whether or
   * not this was called; calling it first avoids doing the work twice, and is
   * how a write names partitions its mutators cannot see (a purge's cascade).
   */
  requireScopes(scopes: readonly LockScope[]): void;
  /**
   * Work that must NOT hold the lock — re-push, reindex, notify fan-out, the
   * final read-back. Queued here and drained the moment the transaction commits,
   * so it can neither stretch the lock nor await the pool from inside the
   * transaction (`database/no-pool-await-in-transaction`).
   */
  afterCommit(cb: () => void | Promise<void>): void;
}

/**
 * Any drizzle handle that can OPEN a transaction: the global pool handle
 * (production) or a db-test-fixture throwaway DB. A transaction handle is
 * deliberately NOT accepted — `withPageForest` owns its own transaction, and
 * nesting one inside another would take the locks at a savepoint whose rollback
 * would not release them coherently. Same shape, same reason, as
 * `trash-blocks.ts`'s `BlockExecutor`.
 */
export type ForestExecutor = NodePgDatabase;

/** Thrown inside a run whose locks did not cover what it touches; never escapes. */
class ScopesOutgrown extends Error {
  constructor(readonly missing: readonly LockScope[]) {
    super(
      `page forest write needs locks it does not hold: ${missing
        .map((s) =>
          s === PAGE_TREE ? "the page tree" : (s ?? "the workspace root"),
        )
        .join(", ")}`,
    );
  }
}

/**
 * How many runs one write may take to settle its lock set. One extra run covers
 * a caller that named too few pages; each one after that needs a concurrent
 * write that re-scoped the same rows between two runs. Reaching the bound means
 * a write whose scopes differ on every run, which is a bug in it.
 */
const MAX_RUNS = 8;

/**
 * THE structural-write chokepoint: run `fn` against one transaction that holds
 * the write lock on every page forest it names.
 *
 * ## Why the lock exists
 *
 * A structural write is a read-modify-write over the WHOLE forest: load the
 * page's rows, run the pure reducer to get the target tree, diff, and write back
 * the changed rows' columns (`parentId`, `rank`, `type`, `data`, `expanded`).
 * With the read outside the write transaction, two concurrent ops on one page
 * both read the pre-state and the later writer's UPDATE reasserts its stale
 * snapshot over every column — including ones its own op never reasoned about.
 * Captured in the wild as:
 *
 *   indent  BEFORE[aaa<-page  bbb<-page]  AFTER[aaa<-page  bbb<-aaa ]
 *   split   BEFORE[aaa<-page  bbb<-page]  ← read AFTER the indent committed
 *           AFTER[aaa<-page  bbb<-page  ccc<-page]
 *
 * The split only meant to truncate `bbb`'s text, but its row UPDATE carried
 * `parentId` from a pre-indent read and silently un-indented the block. The
 * damage is invisible to the client, which had already predicted both ops
 * correctly — the next authoritative push simply supersedes the indent.
 *
 * This was always possible; a human pausing between Tab and Enter hid it. The
 * caret authority replays a buffered structural keystroke the instant its target
 * mounts, so two ops now leave the client microseconds apart and interleave
 * routinely.
 *
 * `pg_advisory_xact_lock` is TRANSACTION-scoped, so it is released on commit and
 * is safe under PgBouncer's transaction pooling — a session-scoped lock is not.
 *
 * ## Why the order is sorted
 *
 * Multi-page writers exist (a cross-page `move`, a subtree delete spanning
 * sub-pages), and two of them naming the same pair of pages in opposite order
 * would deadlock in Postgres. Acquiring in sorted key order over a deduped set,
 * as the transaction's FIRST statements, makes the wait-for graph acyclic by
 * construction.
 *
 * ## Why a write may run twice
 *
 * The scopes are chosen from a read made BEFORE the locks, so another write can
 * move the rows to other pages in between. What a run really wrote is recorded
 * by the lowest-level mutators (`write-footprint.ts`); a run that touched a
 * partition it does not hold is rolled back and `fn` runs again holding that
 * one as well, in sorted order from a fresh transaction. So a caller cannot be
 * wrong about its locks, only slower — and `fn` MUST derive everything it
 * writes from reads on `ctx`, and touch nothing outside `ctx` that a rollback
 * would not undo.
 *
 * The same mechanism takes the page-tree lock ({@link PAGE_TREE}) for a write
 * that moves a page to another page, whether or not its caller named it.
 *
 * Before the commit it also refuses any live row left under a trashed parent,
 * or on another page than its parent's ({@link assertRowsLanded}), and any row
 * left inside itself ({@link assertNoRowInsideItself}). With the partitions held
 * (and the page tree, for a page that changed page), none can become true after
 * the check.
 *
 * The watermark is `currentTxId` read INSIDE the transaction, so no handler
 * hand-rolls the ack token the optimistic-mutation primitive compares against.
 *
 * ## Why the sidebar order is re-minted here
 *
 * `page_blocks.doc_rank` orders a page's sub-pages in DOCUMENT order, which no
 * single row states: a sub-page sits directly in its page or under content
 * blocks, so dragging a toggle moves the sub-page inside it without any write
 * to the sub-page's row. This is the one chokepoint every structural write
 * passes, so after `fn` and before the watermark it re-mints `doc_rank` for
 * exactly the groups the write's mutators marked (`reconcileDocRanks`) — in the
 * same transaction, under the same locks. A write that marked nothing pays
 * nothing.
 *
 * An EMPTY scope list is a transaction with no lock. It is reachable only from
 * the id-derived scope resolvers (`pageScopesOf`) when every named row has
 * already vanished — a state in which the callback provably has nothing to
 * write. Never pass one from a handler that does.
 */
export async function withPageForest<T>(
  scopes: LockScope | LockScope[],
  fn: (ctx: PageForestCtx) => Promise<T>,
  executor: ForestExecutor = db,
): Promise<{ value: T; watermark: string }> {
  const requested: LockScope[] = Array.isArray(scopes) ? scopes : [scopes];
  // Only real pages have rows to load; the workspace root names a sibling space
  // and the page tree a relation, neither a content set.
  const pageIds = [
    ...new Set(requested.filter((s): s is string => typeof s === "string")),
  ];

  const held = new Set<LockScope>(requested);
  for (let run = 1; ; run++) {
    try {
      return await runLocked(held, pageIds, fn, executor);
    } catch (err) {
      if (!(err instanceof ScopesOutgrown)) throw err;
      if (run === MAX_RUNS) {
        throw new Error(
          `[page-editor] a forest write did not settle its locks in ${MAX_RUNS} runs`,
          { cause: err },
        );
      }
      for (const scope of err.missing) held.add(scope);
    }
  }
}

/** One run of a forest write: one transaction, holding exactly `held`. */
async function runLocked<T>(
  held: ReadonlySet<LockScope>,
  pageIds: string[],
  fn: (ctx: PageForestCtx) => Promise<T>,
  executor: ForestExecutor,
): Promise<{ value: T; watermark: string }> {
  // Sorted and deduped by the key Postgres locks, not by page id: two ids may
  // hash to one key, and the deadlock proof is about the keys.
  const keys = [
    ...new Set(
      [...held].map((s) =>
        pageLockKey(
          s === PAGE_TREE ? PAGE_TREE_SCOPE : (s ?? WORKSPACE_ROOT_SCOPE),
        ),
      ),
    ),
  ].sort((a, b) => a - b);
  const requireScopes = (scopes: readonly LockScope[]): void => {
    const missing = scopes.filter((s) => !held.has(s));
    if (missing.length > 0) throw new ScopesOutgrown(missing);
  };

  const queued: Array<() => void | Promise<void>> = [];
  const committed = await executor.transaction(async (tx) => {
    let forest: Promise<BlockRow[]> | undefined;
    const ctx: PageForestCtx = {
      tx: tx as PageForestTx,
      forest: () => (forest ??= loadPagesBlocks(tx, pageIds)),
      afterCommit: (cb) => {
        queued.push(cb);
      },
      requireScopes,
    };
    for (const key of keys) {
      await tx.execute(
        sql`SELECT pg_advisory_xact_lock(${PAGE_FOREST_LOCK_CLASS}::int4, ${key}::int4)`,
      );
    }
    const value = await fn(ctx);
    requireScopes(writtenScopes(ctx.tx));
    await assertRowsLanded(ctx.tx);
    await assertNoRowInsideItself(ctx.tx);
    await reconcileDocRanks(ctx.tx);
    // Ack token: the commit's xid8, read inside the write transaction (Rule A).
    return { value, watermark: await currentTxId(tx) };
  });

  for (const cb of queued) await cb();
  return committed;
}

/**
 * Refuse to commit a live row this write placed under a trashed parent (404: a
 * trashed block is not addressable) or on another page than its parent's (409:
 * the parent moved since the caller read it). Either row would be one no page
 * shows, and the first would be destroyed when its parent is purged.
 *
 * Asked at the end, not per handler: a write may place a row and trash it in
 * the same transaction. One primary-key join over the placed rows; a write that
 * placed none asks nothing.
 */
async function assertRowsLanded(tx: PageForestTx): Promise<void> {
  const ids = placedRows(tx);
  if (ids.length === 0) return;
  const [stray] = await executeRows(tx, {
    label: "page_blocks placed rows landed",
    query: sql`
      SELECT c.id, c.parent_id, p.deleted_at IS NOT NULL AS parent_trashed
        FROM page_blocks c JOIN page_blocks p ON p.id = c.parent_id
       WHERE c.id = ANY(${sql.param(ids)}::text[])
         AND c.deleted_at IS NULL
         AND (p.deleted_at IS NOT NULL
           OR c.page_id IS DISTINCT FROM
              CASE WHEN p.type = ${PAGE_BLOCK_TYPE} THEN p.id ELSE p.page_id END)
       LIMIT 1`,
    row: z.object({
      id: z.string(),
      parent_id: z.string(),
      parent_trashed: z.boolean(),
    }),
  });
  if (!stray) return;
  if (stray.parent_trashed) {
    throw new HttpError(404, `Block ${stray.parent_id} not found`);
  }
  throw new HttpError(
    409,
    `Cannot place block ${stray.id} under ${stray.parent_id}: that block is on another page`,
  );
}

/**
 * Refuse (409) to commit a row this write left inside itself: its chain of
 * parents would come back to it and never reach a root, so no page would show it
 * or anything nested in it.
 *
 * Asked here because a writer may be blind. A patch (undo, redo) writes the
 * `parentId` it recorded, and the block that was the parent then may have been
 * moved inside the row since.
 *
 * Walks up from the re-parented rows only, once per destination, so an edit that
 * re-parents nothing asks nothing: a new loop always runs through one of them.
 * Trashed rows are not skipped: a loop among them has no root to restore from.
 * `UNION` ends the walk of a loop.
 */
async function assertNoRowInsideItself(tx: PageForestTx): Promise<void> {
  const ids = reparentedRows(tx);
  if (ids.length === 0) return;
  const [looped] = await executeRows(tx, {
    label: "page_blocks re-parented rows not inside themselves",
    query: sql`
      WITH RECURSIVE up AS (
        SELECT DISTINCT parent_id AS dest, parent_id AS above
          FROM page_blocks
         WHERE id = ANY(${sql.param(ids)}::text[]) AND parent_id IS NOT NULL
        UNION
        SELECT up.dest, b.parent_id
          FROM up JOIN page_blocks b ON b.id = up.above
         WHERE b.parent_id IS NOT NULL
      )
      SELECT c.id, c.parent_id
        FROM page_blocks c JOIN up ON up.dest = c.parent_id AND up.above = c.id
       WHERE c.id = ANY(${sql.param(ids)}::text[])
       ORDER BY c.id
       LIMIT 1`,
    row: z.object({ id: z.string(), parent_id: z.string() }),
  });
  if (!looped) return;
  throw new HttpError(
    409,
    `Cannot place block ${looped.id} under ${looped.parent_id}: that block is inside it`,
  );
}

/**
 * The page scopes a write over these blocks must hold: the page each one is on,
 * and the partition of each one that IS a page — an empty page has no row to
 * name its own partition, and a writer inserting into it holds just that lock.
 *
 * Outside a lock this only NAMES the locks to take; `withPageForest` corrects a
 * name that went stale.
 */
export async function pageScopesOf(
  executor: BlockReadExecutor,
  blockIds: string[],
): Promise<PageScope[]> {
  if (blockIds.length === 0) return [];
  const rows = await executor
    .select({ id: _blocks.id, type: _blocks.type, pageId: _blocks.pageId })
    .from(_blocks)
    .where(inArray(_blocks.id, blockIds));
  return [
    ...new Set(
      rows.flatMap((r) =>
        r.type === PAGE_BLOCK_TYPE ? [r.pageId, r.id] : [r.pageId],
      ),
    ),
  ];
}
