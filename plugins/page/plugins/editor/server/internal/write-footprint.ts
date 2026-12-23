import type { PageForestTx, PageScope } from "./page-forest";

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
  /** Every partition a placement write touched: the rows' old and new pages. */
  scopes: Set<PageScope>;
  /**
   * Pages this transaction inserted. Their partitions need no lock: nobody
   * else can name a page that is not committed yet.
   */
  born: Set<string>;
  /** Rows given a parent, or brought back from the trash. */
  placed: Set<string>;
}

const footprints = new WeakMap<PageForestTx, WriteFootprint>();

function footprintOf(tx: PageForestTx): WriteFootprint {
  let footprint = footprints.get(tx);
  if (!footprint) {
    footprint = { scopes: new Set(), born: new Set(), placed: new Set() };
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

/** The partitions `tx` wrote that must have been locked. */
export function writtenScopes(tx: PageForestTx): PageScope[] {
  const footprint = footprints.get(tx);
  if (!footprint) return [];
  return [...footprint.scopes].filter(
    (scope) => scope === null || !footprint.born.has(scope),
  );
}

export function placedRows(tx: PageForestTx): string[] {
  return [...(footprints.get(tx)?.placed ?? [])];
}
