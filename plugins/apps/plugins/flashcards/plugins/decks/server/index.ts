import type { ServerPluginDefinition } from "@plugins/framework/plugins/server-core/core";
import { IdKinds } from "@plugins/ids/server";
import { TaskCategory } from "@plugins/tasks/plugins/task-category/server";
import {
  cardIdKind,
  deckIdKind,
  FLASHCARDS_CATEGORY_ID,
  nodeIdKind,
  updateDeckSettingsEndpoint,
} from "../core";
import { deckHistorySource } from "./internal/history";
import { deckResourceContributions } from "./internal/resources";
import { handleUpdateDeckSettings } from "./internal/settings";
import { readDeckTool, writeDeckTool } from "./internal/tools";

export {
  _flashcardsCards,
  _flashcardsDecks,
  _flashcardsNodes,
  _flashcardsPlacements,
} from "./internal/tables";
export {
  deckModelOf,
  deriveCards,
  DeriveUnavailableError,
  fieldTypeOf,
  FlashcardsServer,
  generatorOf,
  sourceFormatOf,
  sourceFormats,
  type DeckTemplate,
  type DeriveResult,
  type DeriveValue,
  type FieldDerive,
  type GenerateAnswer,
  type GenerateInput,
  type Generator,
  type RefusedCard,
} from "./internal/registries";
export { readDeck, type DeckRow } from "./internal/deck-read";
export { CreateSchema, decksHelp } from "./internal/tools";
export {
  deckChanges,
  importDeck,
  readDeckState,
  writeDeck,
  type DeckCreate,
  type ImportDeckInput,
  type ImportDeckOutcome,
  type WriteDeckInput,
  type WriteDeckOutcome,
} from "./internal/write";
export type { CardState, DeckState, NodeState } from "./internal/state";
export type { DeckOp } from "./internal/ops";

export default {
  description:
    "Flashcards decks, the record: the flashcards_decks / flashcards_nodes / flashcards_cards / flashcards_placements tables (a card belongs to its deck and sits in one or more of its sections — one card, one memory, however many sections hold it), served live (flashcards.decks, .nodes and .placements per deck, .cards as a window and by id); the field-type registries — FlashcardsServer.FieldType (portable: a deck's cards and faces are checked on every host), FieldDerive (a write-computed field's maker, partial), Generator (“10 more”, partial), Template (a ready-made deck's fields) and SourceFormat; the flashcards_read_deck and flashcards_write_deck MCP tools (ops in order, one transaction, every payload checked and derived before any row is written); the deck history source (every tool write a version, restorable); and the deck settings endpoint (picked sections, shown / recalled faces — the deck's direction — round size); and the Flashcards task category, the one a new deck asked of an agent is filed under.",
  httpRoutes: {
    [updateDeckSettingsEndpoint.route]: handleUpdateDeckSettings,
  },
  contributions: [
    TaskCategory({
      id: FLASHCARDS_CATEGORY_ID,
      label: "Flashcards",
      order: 22,
    }),
    IdKinds.Kind({ kind: deckIdKind }),
    IdKinds.Kind({ kind: nodeIdKind }),
    IdKinds.Kind({ kind: cardIdKind }),
    ...deckResourceContributions,
  ],
  register: [deckHistorySource, readDeckTool, writeDeckTool],
} satisfies ServerPluginDefinition;
