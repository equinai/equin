import { and, eq, inArray } from "drizzle-orm";
import type { db as Db } from "@plugins/database/server";
import { canonicalJson } from "@plugins/network/plugins/live/plugins/canonical-params/core";
import {
  cardIdKind,
  nodeIdKind,
  type CardId,
  type CardJson,
  type CardOrigin,
  type DeckFields,
  type DeckId,
  type NodeId,
} from "../../core";
import { deckModelOf, filledFieldsOf } from "./registries";
import {
  _flashcardsCards,
  _flashcardsDecks,
  _flashcardsNodes,
  _flashcardsPlacements,
} from "./tables";

/** A transaction (or the pool) the deck reads and writes run on. */
export type DeckTx =
  typeof Db | Parameters<Parameters<typeof Db.transaction>[0]>[0];

export interface NodeState {
  id: NodeId;
  parentId: NodeId | null;
  title: string;
  rank: string;
  example: string | null;
  notes: string | null;
}

export interface CardState {
  id: CardId;
  payload: CardJson;
  derived: CardJson | null;
  origin: CardOrigin;
}

export interface PlacementState {
  cardId: CardId;
  nodeId: NodeId;
  rank: string;
}

/**
 * A deck's content held in memory: what a tool call edits op by op and what
 * a history restore replaces whole, then written back as one diff
 * (`writeDeckState`). Maps keep insertion order; ranks give the real order.
 */
export interface DeckState {
  id: DeckId;
  name: string;
  /**
   * What the deck's cards are (`DeckFieldsSchema`). A write's field ops only
   * add fields no card fills yet and edit how a field is drawn, so every
   * card stays valid; a history restore brings a version's fields back.
   */
  fields: DeckFields;
  nodes: Map<NodeId, NodeState>;
  cards: Map<CardId, CardState>;
  /** Keyed by `placementKey(cardId, nodeId)`. */
  placements: Map<string, PlacementState>;
}

export const placementKey = (cardId: string, nodeId: string) =>
  `${cardId} ${nodeId}`;

export function cloneState(s: DeckState): DeckState {
  return {
    id: s.id,
    name: s.name,
    fields: s.fields,
    nodes: new Map([...s.nodes].map(([k, v]) => [k, { ...v }])),
    cards: new Map([...s.cards].map(([k, v]) => [k, { ...v }])),
    placements: new Map([...s.placements].map(([k, v]) => [k, { ...v }])),
  };
}

/** The deck `id`'s content, or null when there is no such deck. `lock` holds its row until the transaction ends. */
export async function loadDeckState(
  tx: DeckTx,
  id: DeckId,
  opts: { lock: boolean },
): Promise<DeckState | null> {
  const q = tx
    .select({
      id: _flashcardsDecks.id,
      name: _flashcardsDecks.name,
      fields: _flashcardsDecks.fields,
    })
    .from(_flashcardsDecks)
    .where(eq(_flashcardsDecks.id, id));
  const [deck] = opts.lock ? await q.for("update") : await q;
  if (deck === undefined) return null;
  const [nodes, cards, placements] = await Promise.all([
    tx
      .select({
        id: _flashcardsNodes.id,
        parentId: _flashcardsNodes.parentId,
        title: _flashcardsNodes.title,
        rank: _flashcardsNodes.rank,
        example: _flashcardsNodes.example,
        notes: _flashcardsNodes.notes,
      })
      .from(_flashcardsNodes)
      .where(eq(_flashcardsNodes.deckId, id)),
    tx
      .select({
        id: _flashcardsCards.id,
        payload: _flashcardsCards.payload,
        derived: _flashcardsCards.derived,
        origin: _flashcardsCards.origin,
      })
      .from(_flashcardsCards)
      .where(eq(_flashcardsCards.deckId, id)),
    tx
      .select({
        cardId: _flashcardsPlacements.cardId,
        nodeId: _flashcardsPlacements.nodeId,
        rank: _flashcardsPlacements.rank,
      })
      .from(_flashcardsPlacements)
      .where(eq(_flashcardsPlacements.deckId, id)),
  ]);
  return {
    id: deck.id,
    name: deck.name,
    fields: deck.fields,
    nodes: new Map(nodes.map((n) => [n.id, n])),
    cards: new Map(cards.map((c) => [c.id, c])),
    placements: new Map(
      placements.map((p) => [placementKey(p.cardId, p.nodeId), p]),
    ),
  };
}

/**
 * Whether two card JSON values are the same, whatever their key order: a
 * payload read back from `jsonb` has its keys in Postgres's order, one
 * just checked in its schema's — `JSON.stringify` would call every stored
 * card changed.
 */
export const sameJson = (a: unknown, b: unknown) =>
  canonicalJson(a) === canonicalJson(b);

/** How many rows of each table a write touched. */
export interface DeckDiff {
  renamed: boolean;
  /** The deck's fields, by field id (a field changed: any of its keys). */
  fields: { added: number; changed: number; removed: number };
  nodes: { added: number; changed: number; removed: number };
  cards: { added: number; changed: number; removed: number };
  placements: { added: number; changed: number; removed: number };
}

export function emptyDiff(diff: DeckDiff): boolean {
  const zero = (c: { added: number; changed: number; removed: number }) =>
    c.added + c.changed + c.removed === 0;
  return (
    !diff.renamed &&
    zero(diff.fields) &&
    zero(diff.nodes) &&
    zero(diff.cards) &&
    zero(diff.placements)
  );
}

/**
 * Write `after` over `before` (the deck's stored content, loaded in this
 * transaction): only the rows that differ. Ids are kept, so a card edited in
 * place keeps its memory. Removals go first (children before parents, so a
 * node's cascade never meets a row this write still wants), then inserts
 * (parents before children), then updates.
 */
export async function writeDeckState(
  tx: DeckTx,
  before: DeckState,
  after: DeckState,
): Promise<DeckDiff> {
  const deckId = before.id;
  const diff: DeckDiff = {
    renamed: before.name !== after.name,
    fields: fieldsDiff(before.fields, after.fields),
    nodes: { added: 0, changed: 0, removed: 0 },
    cards: { added: 0, changed: 0, removed: 0 },
    placements: { added: 0, changed: 0, removed: 0 },
  };
  const refielded = !sameJson(before.fields, after.fields);
  if (diff.renamed || refielded)
    await tx
      .update(_flashcardsDecks)
      .set({
        ...(diff.renamed && { name: after.name }),
        ...(refielded && { fields: after.fields }),
      })
      .where(eq(_flashcardsDecks.id, deckId));

  // Removals.
  const goneP = [...before.placements.values()].filter(
    (p) => !after.placements.has(placementKey(p.cardId, p.nodeId)),
  );
  for (const p of goneP)
    await tx
      .delete(_flashcardsPlacements)
      .where(
        and(
          eq(_flashcardsPlacements.cardId, p.cardId),
          eq(_flashcardsPlacements.nodeId, p.nodeId),
        ),
      );
  diff.placements.removed = goneP.length;
  const goneC = [...before.cards.keys()].filter((id) => !after.cards.has(id));
  if (goneC.length > 0)
    await tx
      .delete(_flashcardsCards)
      .where(inArray(_flashcardsCards.id, goneC));
  diff.cards.removed = goneC.length;
  const goneN = [...before.nodes.keys()].filter((id) => !after.nodes.has(id));
  if (goneN.length > 0)
    await tx
      .delete(_flashcardsNodes)
      .where(inArray(_flashcardsNodes.id, goneN));
  diff.nodes.removed = goneN.length;

  // Inserts: nodes parents first (a node's parent is inserted before it).
  const newNodes = [...after.nodes.values()].filter(
    (n) => !before.nodes.has(n.id),
  );
  const inserted = new Set<NodeId>();
  const pending = [...newNodes];
  while (pending.length > 0) {
    const ready = pending.filter(
      (n) => n.parentId === null || !pending.some((p) => p.id === n.parentId),
    );
    if (ready.length === 0)
      throw new Error("flashcards: a cycle among new nodes");
    await tx
      .insert(_flashcardsNodes)
      .values(ready.map((n) => ({ ...n, deckId })));
    for (const n of ready) {
      inserted.add(n.id);
      pending.splice(pending.indexOf(n), 1);
    }
  }
  diff.nodes.added = newNodes.length;
  const newCards = [...after.cards.values()].filter(
    (c) => !before.cards.has(c.id),
  );
  for (let i = 0; i < newCards.length; i += 500)
    await tx
      .insert(_flashcardsCards)
      .values(newCards.slice(i, i + 500).map((c) => ({ ...c, deckId })));
  diff.cards.added = newCards.length;

  // Updates (nodes before placements: a placement's node exists by now).
  for (const n of after.nodes.values()) {
    const was = before.nodes.get(n.id);
    if (was === undefined) continue;
    if (
      was.parentId !== n.parentId ||
      was.title !== n.title ||
      was.rank !== n.rank ||
      was.example !== n.example ||
      was.notes !== n.notes
    ) {
      await tx
        .update(_flashcardsNodes)
        .set({
          parentId: n.parentId,
          title: n.title,
          rank: n.rank,
          example: n.example,
          notes: n.notes,
        })
        .where(eq(_flashcardsNodes.id, n.id));
      diff.nodes.changed++;
    }
  }
  for (const c of after.cards.values()) {
    const was = before.cards.get(c.id);
    if (was === undefined) continue;
    if (
      !sameJson(was.payload, c.payload) ||
      !sameJson(was.derived, c.derived) ||
      was.origin !== c.origin
    ) {
      await tx
        .update(_flashcardsCards)
        .set({ payload: c.payload, derived: c.derived, origin: c.origin })
        .where(eq(_flashcardsCards.id, c.id));
      diff.cards.changed++;
    }
  }
  const newP: PlacementState[] = [];
  for (const [key, p] of after.placements) {
    const was = before.placements.get(key);
    if (was === undefined) newP.push(p);
    else if (was.rank !== p.rank) {
      await tx
        .update(_flashcardsPlacements)
        .set({ rank: p.rank })
        .where(
          and(
            eq(_flashcardsPlacements.cardId, p.cardId),
            eq(_flashcardsPlacements.nodeId, p.nodeId),
          ),
        );
      diff.placements.changed++;
    }
  }
  for (let i = 0; i < newP.length; i += 1000)
    await tx
      .insert(_flashcardsPlacements)
      .values(newP.slice(i, i + 1000).map((p) => ({ ...p, deckId })));
  diff.placements.added = newP.length;

  // The pick follows the content: never a deleted section, never nothing on
  // a deck that has sections. The filled fields too: the face pickers offer
  // only the faces some card fills.
  const [deck] = await tx
    .select({
      picked: _flashcardsDecks.pickedNodeIds,
      filled: _flashcardsDecks.filledFields,
    })
    .from(_flashcardsDecks)
    .where(eq(_flashcardsDecks.id, deckId));
  if (deck === undefined)
    throw new Error(`flashcards: deck ${deckId} gone inside its own write`);
  const picked = pickAfterWrite(deck.picked, after);
  const filled = filledFieldsOf(
    deckModelOf(after.fields),
    after.cards.values(),
  );
  if (!sameJson(picked, deck.picked) || !sameJson(filled, deck.filled))
    await tx
      .update(_flashcardsDecks)
      .set({ pickedNodeIds: picked, filledFields: filled })
      .where(eq(_flashcardsDecks.id, deckId));
  return diff;
}

/** How many of a deck's fields `after` adds, changes and removes, by field id. */
function fieldsDiff(before: DeckFields, after: DeckFields): DeckDiff["fields"] {
  const was = new Map(before.fields.map((f) => [f.id, f]));
  const now = new Map(after.fields.map((f) => [f.id, f]));
  let added = 0;
  let changed = 0;
  for (const [id, f] of now) {
    const old = was.get(id);
    if (old === undefined) added++;
    else if (!sameJson(old, f)) changed++;
  }
  const removed = [...was.keys()].filter((id) => !now.has(id)).length;
  return { added, changed, removed };
}

/**
 * The deck's picked sections once its content is `after`: the ones still in
 * the deck; and when none is left while the deck has sections, the first
 * section in deck order that holds cards and has no sub-sections (else the
 * first top-level one). So a deck is playable the first time it is seen — a
 * new deck written by an agent, or one whose picked sections were deleted —
 * and the choice is made here, where content is written, never by the
 * screens. A pick the user empties on purpose (the settings endpoint) stays
 * empty until the deck's content is next written.
 */
export function pickAfterWrite(
  picked: readonly NodeId[],
  after: DeckState,
): NodeId[] {
  const kept = picked.filter((id) => after.nodes.has(id));
  if (kept.length > 0 || after.nodes.size === 0) return kept;
  const children = new Map<NodeId | null, NodeState[]>();
  for (const n of after.nodes.values()) {
    const list = children.get(n.parentId) ?? [];
    list.push(n);
    children.set(n.parentId, list);
  }
  for (const list of children.values())
    list.sort((a, b) => (a.rank < b.rank ? -1 : a.rank > b.rank ? 1 : 0));
  const holding = new Set([...after.placements.values()].map((p) => p.nodeId));
  const firstLeaf = (parent: NodeId | null): NodeId | null => {
    for (const n of children.get(parent) ?? []) {
      if (!children.has(n.id)) {
        if (holding.has(n.id)) return n.id;
        continue;
      }
      const found = firstLeaf(n.id);
      if (found !== null) return found;
    }
    return null;
  };
  const leaf = firstLeaf(null);
  return [leaf ?? children.get(null)![0]!.id];
}

/** Mint ids for a new node / card. */
export const mintNodeId = (): NodeId => nodeIdKind.mint();
export const mintCardId = (): CardId => cardIdKind.mint();
