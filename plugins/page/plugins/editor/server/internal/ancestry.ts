import { sql } from "drizzle-orm";
import { z } from "zod";
import { executeRows } from "@plugins/database/plugins/sql-rows/core";
import { HttpError } from "@plugins/infra/plugins/endpoints/server";
import {
  childrenPageOf,
  type BlockReadExecutor,
  type LiveParent,
} from "./page-id";
import type { PageForestCtx } from "./page-forest";
import { PAGE_TREE } from "./write-footprint";

/**
 * `parentId` and every row above it, walking `parent_id` upward across page
 * boundaries — the cross-page cycle guard's read. A page-scoped forest cannot
 * answer "is this destination inside one of the moving blocks?" once the
 * destination lives in another page: a dragged sub-page's content rows are
 * keyed to that sub-page, so `isDescendant` over the source page's rows never
 * sees them. Depth-capped so a corrupt `parent_id` cycle terminates.
 */
async function ancestorsOf(
  executor: BlockReadExecutor,
  parentId: string,
): Promise<Set<string>> {
  const rows = await executeRows(executor, {
    label: "page_blocks ancestor walk",
    query: sql`
    WITH RECURSIVE up AS (
      SELECT id, parent_id, 0 AS depth FROM page_blocks WHERE id = ${parentId}
      UNION ALL
      SELECT b.id, b.parent_id, up.depth + 1
      FROM page_blocks b JOIN up ON b.id = up.parent_id
      WHERE up.depth < 1000
    )
    SELECT id FROM up
  `,
    row: z.object({ id: z.string() }),
  });
  return new Set(rows.map((r) => r.id));
}

/**
 * Refuse (400) a move that would put a block under itself or its own subtree.
 * A cross-page move must ask the database, not a forest — see
 * {@link ancestorsOf}.
 *
 * A move to another page takes the page-tree lock first: the chain above the
 * destination runs through pages this write does not hold, so only that lock
 * keeps the answer true until the commit. Within one page, the page's own lock
 * covers every row the answer depends on.
 */
export async function assertNotIntoOwnSubtree(
  ctx: PageForestCtx,
  moving: readonly { id: string; pageId: string | null }[],
  destParent: LiveParent | null,
): Promise<void> {
  const destPageId = childrenPageOf(destParent);
  if (moving.some((b) => b.pageId !== destPageId)) {
    ctx.requireScopes([PAGE_TREE]);
  }
  if (destParent === null) return;
  const above = await ancestorsOf(ctx.tx, destParent.id);
  const hit = moving.find((b) => above.has(b.id));
  if (hit !== undefined) {
    throw new HttpError(
      400,
      `Cannot move block ${hit.id} under ${destParent.id}: the destination is inside it`,
    );
  }
}
