import type { PageForestTx, PageScope } from "./page-forest";

/**
 * The lock on WHICH PAGE EACH PAGE IS IN, held by every write that moves a page
 * row to another page.
 *
 * A page's own lock covers its rows, so it cannot answer "is the destination
 * inside what I move?": that chain runs through pages the move does not hold.
 * Two moves with no page in common (A into B, B into A) would each see no cycle
 * and leave both pages inside each other, unreachable from any root. Holding
 * this one, they take turns.
 *
 * The cycle checks require it before they read, and the mutators record it
 * ({@link recordPageMoved}), so a write that did neither is run again holding
 * it. A caller that knows it is crossing pages names it up front, which only
 * saves that second run. Edits and moves within one page never take it.
 *
 * It makes a cycle check trustworthy, it is not one. The check every write gets
 * is `withPageForest`'s own, before the commit: no re-parented row may be
 * inside itself. A handler that asks earlier only refuses in better words.
 */
export const PAGE_TREE = Symbol("page-tree");

/** Everything a forest write can lock. */
export type LockScope = PageScope | typeof PAGE_TREE;

/** What moving blocks from one page to another locks. */
export function moveScopes(from: PageScope, to: PageScope): LockScope[] {
  return from === to ? [from] : [from, to, PAGE_TREE];
}

/**
 * What a forest transaction really wrote — the facts `withPageForest` judges
 * its lock set against before it commits.
 *
 * Which pages a write touches is only known once its rows are read, and the
 * locks have to be taken before that. So a writer NAMES its locks from an
 * unlocked read, and this is what makes a stale name harmless: the lowest-level
 * mutators record here, so no composite writer can forget to, and a write
 * outside the held locks never commits.
 *
 * Keyed by the transaction and private to this module, like
 * `doc-order-dirty.ts`: an abandoned transaction leaves nothing behind.
 */
interface WriteFootprint {
  /**
   * Every partition a placement write touched (the rows' old and new pages),
   * and {@link PAGE_TREE} once a page row changed page.
   */
  scopes: Set<LockScope>;
  /**
   * Pages this transaction inserted. Their partitions need no lock: nobody
   * else can name a page that is not committed yet.
   */
  born: Set<string>;
  /** Rows given a parent, or brought back from the trash. */
  placed: Set<string>;
  /** Rows whose chain of parents this write may have closed on itself. */
  reparented: Set<string>;
}

const footprints = new WeakMap<PageForestTx, WriteFootprint>();

function footprintOf(tx: PageForestTx): WriteFootprint {
  let footprint = footprints.get(tx);
  if (!footprint) {
    footprint = {
      scopes: new Set(),
      born: new Set(),
      placed: new Set(),
      reparented: new Set(),
    };
    footprints.set(tx, footprint);
  }
  return footprint;
}

export function recordWrittenScopes(
  tx: PageForestTx,
  scopes: Iterable<PageScope>,
): void {
  const footprint = footprintOf(tx);
  for (const scope of scopes) footprint.scopes.add(scope);
}

/** Record that `tx` moved an existing page row to another page. */
export function recordPageMoved(tx: PageForestTx): void {
  footprintOf(tx).scopes.add(PAGE_TREE);
}

export function recordBornPages(
  tx: PageForestTx,
  pageIds: Iterable<string>,
): void {
  const footprint = footprintOf(tx);
  for (const id of pageIds) footprint.born.add(id);
}

export function recordPlacedRows(
  tx: PageForestTx,
  ids: Iterable<string>,
): void {
  const footprint = footprintOf(tx);
  for (const id of ids) footprint.placed.add(id);
}

/**
 * Record rows given ANOTHER parent, and new rows listed before their parent in
 * one insert (or naming themselves). A write that closes a loop of parents
 * always records one of its rows: a chain that ended at a root still does until
 * one of its rows changes parent.
 */
export function recordReparentedRows(
  tx: PageForestTx,
  ids: Iterable<string>,
): void {
  const footprint = footprintOf(tx);
  for (const id of ids) footprint.reparented.add(id);
}

/** What `tx` wrote that must have been locked. */
export function writtenScopes(tx: PageForestTx): LockScope[] {
  const footprint = footprints.get(tx);
  if (!footprint) return [];
  return [...footprint.scopes].filter(
    (scope) => typeof scope !== "string" || !footprint.born.has(scope),
  );
}

export function placedRows(tx: PageForestTx): string[] {
  return [...(footprints.get(tx)?.placed ?? [])];
}

export function reparentedRows(tx: PageForestTx): string[] {
  return [...(footprints.get(tx)?.reparented ?? [])];
}
