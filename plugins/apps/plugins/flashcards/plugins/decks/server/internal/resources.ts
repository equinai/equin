import { asc, eq } from "drizzle-orm";
import { db } from "@plugins/database/server";
import {
  serveCollection,
  serveValue,
} from "@plugins/network/plugins/live/server";
import type { NodePgDatabase } from "drizzle-orm/node-postgres";
import {
  flashcardsCardSummaries,
  flashcardsCards,
  type CardSummary,
  flashcardsDecks,
  flashcardsNodes,
  flashcardsPlacements,
} from "../../core";
import {
  _flashcardsCards,
  _flashcardsDecks,
  _flashcardsNodes,
  _flashcardsPlacements,
} from "./tables";
import { deckModelOf } from "./registries";
import { readDeck, type DeckRow } from "./deck-read";

export const decksServed = serveCollection(flashcardsDecks, {
  from: _flashcardsDecks,
});
export const nodesServed = serveCollection(flashcardsNodes, {
  from: _flashcardsNodes,
});
export const placementsServed = serveCollection(flashcardsPlacements, {
  from: _flashcardsPlacements,
});
export const cardsServed = serveCollection(flashcardsCards, {
  from: _flashcardsCards,
});

/** Every card of a deck in words, oldest first (`flashcards.card-summaries`). */
export async function loadCardSummaries(
  exec: Pick<NodePgDatabase, "select">,
  deck: DeckRow,
): Promise<CardSummary[]> {
  const model = deckModelOf(deck.fields);
  const cards = await exec
    .select({ id: _flashcardsCards.id, payload: _flashcardsCards.payload })
    .from(_flashcardsCards)
    .where(eq(_flashcardsCards.deckId, deck.id))
    .orderBy(asc(_flashcardsCards.createdAt), asc(_flashcardsCards.id));
  return cards.map((c) => ({
    cardId: c.id,
    summary: model.summary(c.payload),
  }));
}

export const cardSummariesServed = serveValue(flashcardsCardSummaries, {
  source: "db",
  reads: {
    tables: [_flashcardsDecks, _flashcardsCards],
    reason: "a deck's fields (its summary) and its cards' payloads",
  },
  loader: ({ deckId }) =>
    readDeck(db, deckId, (deck) => loadCardSummaries(db, deck)),
});

export const deckResourceContributions = [
  ...cardSummariesServed.declare,
  ...decksServed.declare,
  ...nodesServed.declare,
  ...placementsServed.declare,
  ...cardsServed.declare,
];
