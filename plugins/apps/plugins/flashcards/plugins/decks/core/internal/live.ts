import { z } from "zod";
import { liveCollection, liveValue } from "@plugins/network/plugins/live/core";
import { cappedList } from "@plugins/packages/plugins/list-bound/core";
import { cardIdKind } from "./id-kinds";
import { deckReadSchema } from "./deck-read";
import { compositeKey } from "@plugins/network/plugins/live/plugins/query-resource/core";
import {
  CARDS_PER_DECK_MAX,
  cardsEntityRef,
  DECKS_MAX,
  decksEntityRef,
  NODES_PER_DECK_MAX,
  nodesEntityRef,
  PLACEMENTS_PER_DECK_MAX,
  placementsEntityRef,
} from "./entity";

/** Every deck, oldest first (a new deck joins the end of the list): `useLive(flashcardsDecks)`. */
export const flashcardsDecks = liveCollection("flashcards.decks", {
  from: decksEntityRef,
  carry: {
    pick: [
      "id",
      "name",
      "fields",
      "filledFields",
      "pickedNodeIds",
      "showFaces",
      "recallFaces",
      "answerFaces",
      "roundSize",
      "createdAt",
    ],
  },
  id: "id",
  all: { orderBy: [["createdAt", "asc"]], max: DECKS_MAX },
});

/** One deck's topic tree, in rank order: `useLive(flashcardsNodes, { where: { deckId } })`. */
export const flashcardsNodes = liveCollection("flashcards.nodes", {
  from: nodesEntityRef,
  carry: {
    pick: ["id", "deckId", "parentId", "title", "rank", "example", "notes"],
  },
  id: "id",
  all: {
    by: ["deckId"],
    orderBy: [["rank", "asc"]],
    max: NODES_PER_DECK_MAX,
  },
});

/**
 * Where one deck's cards sit — each (card, node) pair at its rank among the
 * node's cards: `useLive(flashcardsPlacements, { where: { deckId } })`. A
 * card in two sections has two placements and is still one card.
 */
export const flashcardsPlacements = liveCollection("flashcards.placements", {
  from: placementsEntityRef,
  carry: { pick: ["cardId", "nodeId", "deckId", "rank"] },
  id: compositeKey(["cardId", "nodeId"]),
  all: {
    by: ["deckId"],
    orderBy: [["rank", "asc"]],
    max: PLACEMENTS_PER_DECK_MAX,
  },
});

/**
 * Cards, with their payload and derived data. A round reads the cards it asks
 * by id (`{ ids }`); a deck's cards as a window (`{ where: { deckId } }`).
 */
export const flashcardsCards = liveCollection("flashcards.cards", {
  from: cardsEntityRef,
  pick: ["deckId", "origin", "createdAt"],
  carry: { pick: ["id", "payload", "derived"] },
  id: "id",
  sortable: ["createdAt"],
  default: { orderBy: [["createdAt", "asc"]], limit: 200 },
  maxLimit: 1000,
});

export const CardSummariesSchema = cappedList(
  z.object({
    cardId: cardIdKind.schema,
    /** The card in words (the deck's `summary` fields' text, joined): what a search of the deck's cards reads. */
    summary: z.string(),
  }),
  { max: CARDS_PER_DECK_MAX },
);
export type CardSummary = z.infer<typeof CardSummariesSchema>[number];

/**
 * Every card of a deck, each as one line of text (its `summary`), oldest
 * first: `useLive(flashcardsCardSummaries, { deckId })` — the whole deck,
 * small enough to search in full where `flashcards.cards` is a window of
 * payloads (a deck's payloads run to megabytes: figures, images, the derived
 * sitelen sitelen). A list draws a card's fields from `flashcards.cards` by
 * id, only for the cards on screen. An id that names no deck answers
 * `no-such-deck`.
 */
export const flashcardsCardSummaries = liveValue("flashcards.card-summaries", {
  schema: deckReadSchema(CardSummariesSchema),
  params: ["deckId"],
});
