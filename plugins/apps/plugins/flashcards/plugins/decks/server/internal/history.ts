import { db } from "@plugins/database/server";
import { defineHistorySource } from "@plugins/history/plugins/engine/server";
import {
  DECK_HISTORY_SOURCE,
  deckIdKind,
  DeckSnapshotSchema,
  type CardId,
  type CardJson,
  type DeckSnapshot,
} from "../../core";
import { deckModelOf, deriveCards } from "./registries";
import {
  loadDeckState,
  placementKey,
  sameJson,
  writeDeckState,
  type DeckState,
} from "./state";

const byKey = <T>(entries: Iterable<[string, T]>): T[] =>
  [...entries]
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
    .map(([, v]) => v);

/**
 * The deck as a version holds it. Records in key order: the tables are read
 * unordered, and a version is stored as what changed since the one before
 * (`keyedMembers`), so an order that moved with every update would be stored
 * whole each time.
 */
function snapshotOf(s: DeckState): DeckSnapshot {
  return {
    name: s.name,
    fields: s.fields,
    nodes: byKey(s.nodes),
    cards: byKey(s.cards).map((c) => ({
      id: c.id,
      payload: c.payload,
      origin: c.origin,
    })),
    placements: byKey(s.placements),
  };
}

/**
 * Every write through `flashcards_write_deck` is a version of its deck
 * (`history/engine`), so an agent's edit can be seen and undone from the
 * deck's history. Never coalesced: each write is an agent's deliberate tool
 * call. A version holds the deck's content and fields — not its study
 * settings, not what a derive makes (the sitelen sitelen SVGs): a restore keeps a card's derived
 * data when its payload is unchanged and derives it again otherwise. Ids are
 * kept, so a card the restore keeps keeps its memory; one it removes takes
 * its memory with it.
 */
export const deckHistorySource = defineHistorySource({
  id: DECK_HISTORY_SOURCE,
  coalesce: false,
  // A version is stored as the records its write changed (a deck of 3k cards
  // edited 10–20 cards at a time: ~25 KB a version, not the deck's 5.4 MB).
  keyedMembers: {
    nodes: ["id"],
    cards: ["id"],
    placements: ["cardId", "nodeId"],
  },
  serialize: async (entityId) => {
    const state = await loadDeckState(db, deckIdKind.key(entityId), {
      lock: false,
    });
    if (state === null) return null; // the deck is gone
    return { snapshot: snapshotOf(state), label: state.name };
  },
  restore: async (entityId, raw) => {
    const snap = DeckSnapshotSchema.parse(raw);
    const id = deckIdKind.key(entityId);
    const current = await loadDeckState(db, id, { lock: false });
    if (current === null)
      throw new Error(
        `flashcards: cannot restore ${entityId}, the deck no longer exists`,
      );
    // The version's fields come back with it. A face added since is never
    // taken away: the user's memory and study settings are kept per face.
    const facesOf = (fields: DeckSnapshot["fields"]) =>
      new Set(fields.fields.filter((f) => f.role === "face").map((f) => f.id));
    const versionFaces = facesOf(snap.fields);
    const lost = [...facesOf(current.fields)].filter(
      (f) => !versionFaces.has(f),
    );
    if (lost.length > 0)
      throw new Error(
        `flashcards: the version has no face ${lost.join(", ")}, which the deck has now: restoring it would drop the memory kept for that face`,
      );
    const model = deckModelOf(snap.fields);
    // Derive, before the transaction, every card whose payload the restore
    // changes — every card when what is derived changed with the fields.
    const sameDerive = sameJson(
      model.derivedFields,
      deckModelOf(current.fields).derivedFields,
    );
    const changed = snap.cards.filter((c) => {
      const now = current.cards.get(c.id);
      return (
        !sameDerive || now === undefined || !sameJson(now.payload, c.payload)
      );
    });
    const results = await deriveCards(
      model,
      changed.map((c) => c.payload),
    );
    const derived = new Map<CardId, CardJson | null>();
    for (const [i, r] of results.entries()) {
      if (!r.ok)
        throw new Error(
          `flashcards: the version's card ${changed[i]!.id} is refused now: ${r.problems.join("; ")}`,
        );
      derived.set(changed[i]!.id, r.derived);
    }
    await db.transaction(async (tx) => {
      const before = await loadDeckState(tx, id, { lock: true });
      if (before === null)
        throw new Error(
          `flashcards: ${entityId} was deleted during the restore`,
        );
      const after: DeckState = {
        id,
        name: snap.name,
        fields: snap.fields,
        nodes: new Map(snap.nodes.map((n) => [n.id, { ...n }])),
        cards: new Map(
          snap.cards.map((c) => {
            const now = before.cards.get(c.id);
            let d: CardJson | null;
            if (derived.has(c.id)) d = derived.get(c.id) ?? null;
            else if (now !== undefined && sameJson(now.payload, c.payload))
              d = now.derived;
            else
              throw new Error(
                `flashcards: card ${c.id} changed during the restore; restore again`,
              );
            return [c.id, { ...c, derived: d }];
          }),
        ),
        placements: new Map(
          snap.placements.map((p) => [
            placementKey(p.cardId, p.nodeId),
            { ...p },
          ]),
        ),
      };
      await writeDeckState(tx, before, after);
    });
  },
});
