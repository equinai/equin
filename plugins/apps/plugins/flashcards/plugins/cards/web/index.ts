import type { PluginDefinition } from "@plugins/framework/plugins/web-sdk/core";
import { Pane } from "@plugins/primitives/plugins/pane/web";
import { cardsPane } from "./panes";

export { cardsPane } from "./panes";

export default {
  description:
    "All cards (/flashcards/cards/<deckId>): every card of one deck as a DataView — Rows or a Gallery of cards, grouped by part ▸ section, each section saying how much of it is known. Opens on the sections picked for rounds; the section chip shows others (Selected for rounds / All sections / a tree of tick boxes) without changing what a round asks. Fields: the deck's own (word, glyphs, English, question, answer, figure…, drawn for the cards on screen) plus Memory (New / Ready / resting for how long), Times asked and Last answer, chosen per view in its Properties; a memory filter (All / New / Ready / Resting) and search over every card. A card opens in place onto the whole card and what is remembered of it. Read from flashcards.card-summaries and flashcards.deck-memory (the whole deck) and flashcards.cards (the cards on screen).",
  contributions: [Pane.Register({ pane: cardsPane })],
  slots: { "flashcards-cards": cardsPane },
} satisfies PluginDefinition;
