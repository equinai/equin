import { and, asc, count, eq, inArray } from "drizzle-orm";
import type { NodePgDatabase } from "drizzle-orm/node-postgres";
import {
  directionKey,
  type DeckId,
  type NodeId,
} from "@plugins/apps/plugins/flashcards/plugins/decks/core";
import {
  _flashcardsDecks,
  _flashcardsNodes,
  _flashcardsPlacements,
  type DeckRow,
} from "@plugins/apps/plugins/flashcards/plugins/decks/server";
import {
  deckOrder,
  isKnown,
} from "@plugins/apps/plugins/flashcards/plugins/memory/core";
import { _flashcardsMemory } from "@plugins/apps/plugins/flashcards/plugins/memory/server";
import { HttpError } from "@plugins/infra/plugins/endpoints/server";
import {
  presetIdKind,
  PRESETS_PER_DECK_MAX,
  type Preset,
  type PresetId,
} from "../../core";
import { _flashcardsPresets } from "./tables";

/** The database the presets are written on: the app's `db`, or a suite's throwaway. */
export type Db = NodePgDatabase;

export type SavePresetOutcome =
  { kind: "saved"; presetId: PresetId } | { kind: "too-many" };

/**
 * `savePresetEndpoint`: one transaction holding the deck's row, so two saves
 * never pass the deck's bound together. A name the deck already has keeps
 * its preset's id and takes the new sections.
 */
export function savePreset(
  db: Db,
  deckId: DeckId,
  body: { name: string; nodeIds: readonly NodeId[] },
): Promise<SavePresetOutcome> {
  return db.transaction(async (tx) => {
    const [deck] = await tx
      .select({ id: _flashcardsDecks.id })
      .from(_flashcardsDecks)
      .where(eq(_flashcardsDecks.id, deckId))
      .for("update");
    if (deck === undefined) throw new HttpError(404, `No deck ${deckId}`);

    const nodeIds = [...new Set(body.nodeIds)];
    const found = await tx
      .select({ id: _flashcardsNodes.id })
      .from(_flashcardsNodes)
      .where(
        and(
          eq(_flashcardsNodes.deckId, deckId),
          inArray(_flashcardsNodes.id, nodeIds),
        ),
      );
    if (found.length !== nodeIds.length) {
      const mine = new Set(found.map((r) => r.id));
      throw new HttpError(
        400,
        `not sections of deck ${deckId}: ${nodeIds.filter((id) => !mine.has(id)).join(", ")}`,
      );
    }

    const [same] = await tx
      .select({ id: _flashcardsPresets.id })
      .from(_flashcardsPresets)
      .where(
        and(
          eq(_flashcardsPresets.deckId, deckId),
          eq(_flashcardsPresets.name, body.name),
        ),
      );
    if (same !== undefined) {
      await tx
        .update(_flashcardsPresets)
        .set({ nodeIds })
        .where(eq(_flashcardsPresets.id, same.id));
      return { kind: "saved", presetId: same.id };
    }
    const [held] = await tx
      .select({ n: count() })
      .from(_flashcardsPresets)
      .where(eq(_flashcardsPresets.deckId, deckId));
    if ((held?.n ?? 0) >= PRESETS_PER_DECK_MAX) return { kind: "too-many" };
    const presetId = presetIdKind.mint();
    await tx
      .insert(_flashcardsPresets)
      .values({ id: presetId, deckId, name: body.name, nodeIds });
    return { kind: "saved", presetId };
  });
}

/** `deletePresetEndpoint`: the preset's row goes; one already gone is left. */
export async function deletePreset(db: Db, presetId: PresetId): Promise<void> {
  await db
    .delete(_flashcardsPresets)
    .where(eq(_flashcardsPresets.id, presetId));
}

/**
 * One deck's presets, oldest first, each with its distinct cards (a saved
 * section counts with everything under it, as a round counts it) and how
 * many of them are known in the deck's current direction.
 */
export async function loadPresets(
  db: Pick<Db, "select">,
  deck: DeckRow,
): Promise<Preset[]> {
  const deckId = deck.id;
  const presets = await db
    .select({
      id: _flashcardsPresets.id,
      name: _flashcardsPresets.name,
      nodeIds: _flashcardsPresets.nodeIds,
    })
    .from(_flashcardsPresets)
    .where(eq(_flashcardsPresets.deckId, deckId))
    .orderBy(asc(_flashcardsPresets.createdAt), asc(_flashcardsPresets.id));
  // No preset: nothing to count, the deck's tree and memory are not read.
  if (presets.length === 0) return [];
  const direction = directionKey({
    show: deck.showFaces,
    recall: deck.recallFaces,
  });
  const [nodes, placements, memory] = await Promise.all([
    db
      .select({
        id: _flashcardsNodes.id,
        parentId: _flashcardsNodes.parentId,
        rank: _flashcardsNodes.rank,
      })
      .from(_flashcardsNodes)
      .where(eq(_flashcardsNodes.deckId, deckId)),
    db
      .select({
        cardId: _flashcardsPlacements.cardId,
        nodeId: _flashcardsPlacements.nodeId,
        rank: _flashcardsPlacements.rank,
      })
      .from(_flashcardsPlacements)
      .where(eq(_flashcardsPlacements.deckId, deckId)),
    db
      .select({
        cardId: _flashcardsMemory.cardId,
        lastAnswer: _flashcardsMemory.lastAnswer,
      })
      .from(_flashcardsMemory)
      .where(
        and(
          eq(_flashcardsMemory.deckId, deckId),
          eq(_flashcardsMemory.direction, direction),
        ),
      ),
  ]);
  const known = new Set(memory.filter((m) => isKnown(m)).map((m) => m.cardId));
  return presets.map((p) => {
    const cards = deckOrder(nodes, placements, new Set(p.nodeIds));
    return {
      ...p,
      known: cards.filter((id) => known.has(id)).length,
      total: cards.length,
    };
  });
}
