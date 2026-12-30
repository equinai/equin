import { and, eq } from "drizzle-orm";
import type { NodePgDatabase } from "drizzle-orm/node-postgres";
import { sourceDigest } from "@plugins/packages/plugins/source-digest/server";
import { tokenSetsCode } from "@plugins/apps/plugins/chord/plugins/song-index/server";
import { CatalogSchema, type Catalog } from "../../core";
import { catalogFoldCode } from "./fold-catalog";
import { _chordCatalog } from "./tables";

// ── The stored catalog row ───────────────────────────────────────────────────
//
// Two stamps say what the row was built from: the load of the index
// (`loadReadyIndexIdentity`) and the code that folded it. Every function takes
// the database, so a suite can drive it on a throwaway.

const ROW_ID = 1;

/** What a catalog is built from: one load of the index, and the code that folds it. */
export type CatalogStamp = { indexKey: string; codeDigest: string };

/** The digest of the code that builds the catalog: the token-set query and the fold. */
export function catalogCodeDigest(): Promise<string> {
  return sourceDigest([tokenSetsCode, catalogFoldCode]);
}

/** The stamp of the row, when it describes this index — whichever code folded it — or null. */
export async function readCatalogStamp(
  db: NodePgDatabase,
  indexKey: string,
): Promise<CatalogStamp | null> {
  const [row] = await db
    .select({
      indexKey: _chordCatalog.indexKey,
      codeDigest: _chordCatalog.codeDigest,
    })
    .from(_chordCatalog)
    .where(
      and(eq(_chordCatalog.id, ROW_ID), eq(_chordCatalog.indexKey, indexKey)),
    );
  return row ?? null;
}

/**
 * The catalog of this index, or null when none is stored for it.
 *
 * A row folded by other code is answered while it still reads as a catalog:
 * same index, the previous rules, until the rebuild this backend asked for lands.
 * One whose shape that code has since changed is null (not built yet); a row
 * this very code wrote and cannot read is a bug, and throws.
 */
export async function readStoredCatalog(
  db: NodePgDatabase,
  indexKey: string,
  codeDigest: () => Promise<string> = catalogCodeDigest,
): Promise<{ stamp: CatalogStamp; catalog: Catalog } | null> {
  const [row] = await db
    .select({
      codeDigest: _chordCatalog.codeDigest,
      catalog: _chordCatalog.catalog,
    })
    .from(_chordCatalog)
    .where(
      and(eq(_chordCatalog.id, ROW_ID), eq(_chordCatalog.indexKey, indexKey)),
    );
  if (row === undefined) return null;
  const parsed = CatalogSchema.safeParse(row.catalog);
  if (!parsed.success) {
    if (row.codeDigest === (await codeDigest())) throw parsed.error;
    return null;
  }
  return {
    stamp: { indexKey, codeDigest: row.codeDigest },
    catalog: parsed.data,
  };
}

export async function writeStoredCatalog(
  db: NodePgDatabase,
  stamp: CatalogStamp,
  catalog: Catalog,
): Promise<void> {
  const row = { ...stamp, catalog };
  await db
    .insert(_chordCatalog)
    .values({ id: ROW_ID, ...row })
    .onConflictDoUpdate({ target: _chordCatalog.id, set: row });
}
