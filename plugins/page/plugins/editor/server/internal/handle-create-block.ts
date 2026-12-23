import { eq } from "drizzle-orm";
import {
  nextRankUnder,
  rankAfterSibling,
} from "@plugins/primitives/plugins/rank/server";
import { db } from "@plugins/database/server";
import { implement, HttpError } from "@plugins/infra/plugins/endpoints/server";
import { createBlock, type CreateBlockBody } from "../../core";
import { newBlockId } from "../../core";
import { BlockSchema } from "../../core";
import { _blocks } from "./tables";
import { liveBlocks } from "./live-blocks";
import { computePageId, type BlockReadExecutor } from "./page-id";
import { withPageForest, type ForestExecutor } from "./page-forest";
import { insertBlocks, updateBlocks } from "./forest-writer";
import { notifyBlockChange } from "./notify";
import { parseBlockData } from "./parse-block-data";
import { BlockLifecycle } from "./document-hooks";

/**
 * Where a create lands: its parent (an `afterId` insert lands under that
 * sibling's) and the page that puts it on. Both reads are liveness guards too —
 * a trashed block is not addressable, so positioning against one is the same
 * 404 an unknown id gets, and it would otherwise mint a rank against a trashed
 * row's key.
 */
async function destinationOf(
  body: CreateBlockBody,
  executor: BlockReadExecutor,
): Promise<{ parentId: string | null; pageId: string | null }> {
  let parentId = body.parentId ?? null;
  if (body.afterId) {
    const [after] = await executor
      .select({ parentId: liveBlocks.parentId })
      .from(liveBlocks)
      .where(eq(liveBlocks.id, body.afterId))
      .limit(1);
    if (!after) throw new HttpError(404, "Block not found");
    parentId = after.parentId;
  }
  return { parentId, pageId: await computePageId(parentId, executor) };
}

/**
 * The create's locked write. The destination is resolved twice: outside the
 * lock to name the forest, and under it for what is written — the parent may
 * have been trashed or moved to another page in between.
 */
export async function insertNewBlock(
  body: CreateBlockBody,
  executor: ForestExecutor = db,
): Promise<{ id: string; parentId: string | null; pageId: string | null }> {
  const id = newBlockId();
  const { value } = await withPageForest(
    (await destinationOf(body, executor)).pageId,
    async (ctx) => {
      const { parentId, pageId } = await destinationOf(body, ctx.tx);
      ctx.requireScopes([pageId]);
      // The rank is minted under the lock, against the sibling set no concurrent
      // structural write can be permuting.
      const rank = body.afterId
        ? await rankAfterSibling(
            _blocks,
            _blocks.parentId,
            parentId,
            body.afterId,
            _blocks.id,
            ctx.tx,
          )
        : await nextRankUnder(_blocks, _blocks.parentId, parentId, ctx.tx);

      await insertBlocks(ctx.tx, [
        {
          id,
          pageId,
          parentId,
          type: body.type,
          data: parseBlockData(body.type, body.data),
          rank: rank.toJSON(),
        },
      ]);
      if (parentId) {
        await updateBlocks(ctx.tx, [
          { id: parentId, changes: { expanded: true } },
        ]);
      }
      return { id, parentId, pageId };
    },
    executor,
  );
  return value;
}

export const handleCreateBlock = implement(
  createBlock,
  async ({ body, req }) => {
    const { id, parentId, pageId } = await insertNewBlock(body);

    await notifyBlockChange({ pageId, type: body.type, blockId: id });
    // The row exists and the change has fanned out: contributors may now derive
    // state from it (provenance markers, indexes). Generic dispatch — the handler
    // never names a contributor, and a throwing hook fails the create loudly
    // rather than leaving a half-derived row behind a swallowed error.
    for (const hook of BlockLifecycle.AfterCreate.getContributions()) {
      await hook.afterCreate({ id, type: body.type, parentId, pageId }, req);
    }
    const [row] = await db
      .select()
      .from(liveBlocks)
      .where(eq(liveBlocks.id, id))
      .limit(1);
    if (!row) throw new HttpError(500, "Failed to retrieve created block");
    return BlockSchema.parse(row);
  },
);
