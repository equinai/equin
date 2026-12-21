import {
  _flashcardsDecks,
  _flashcardsNodes,
  _flashcardsPlacements,
  readDeck,
} from "@plugins/apps/plugins/flashcards/plugins/decks/server";
import { _flashcardsMemory } from "@plugins/apps/plugins/flashcards/plugins/memory/server";
import { db } from "@plugins/database/server";
import { serveValue } from "@plugins/network/plugins/live/server";
import { flashcardsPresets } from "../../core";
import { loadPresets } from "./presets";
import { _flashcardsPresets } from "./tables";

export const presetsServed = serveValue(flashcardsPresets, {
  source: "db",
  reads: {
    tables: [
      _flashcardsPresets,
      _flashcardsDecks,
      _flashcardsNodes,
      _flashcardsPlacements,
      _flashcardsMemory,
    ],
    reason:
      "a deck's presets, its direction, its tree and where its cards sit (a preset's cards), and what is known in that direction (each preset's known share)",
  },
  loader: ({ deckId }) => readDeck(db, deckId, (deck) => loadPresets(db, deck)),
});
