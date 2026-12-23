import type { MachinePluginDefinition } from "@plugins/framework/plugins/server-core/core";
import { KeepInFork } from "@plugins/database/plugins/admin/server";
import { _flashcardsCards } from "../server/internal/tables";
import { importDeckTool } from "./internal/import-tool";

export default {
  description:
    "Flashcards decks, desktop half: the flashcards_import_deck MCP tool — a whole deck from a JSON file on this computer — a deck document (the section tree with each section's cards as payloads) or a file in a source format a plugin declares (FlashcardsServer.SourceFormat, by its `format` field), made the deck's content in one transaction and one history version; sections matched by title path and cards by their deck's identity fields, so a re-import keeps the progress of every card it still holds; cards are removed only when the call states their exact count (removeCards) — and flashcards_cards declared copied into every worktree fork.",
  contributions: [
    KeepInFork({
      table: _flashcardsCards,
      reason:
        "The user's own cards, which nothing rebuilds: agents working on Flashcards read them, and the kept placements, memory and ask messages have foreign keys to them. ~7 MB of card data per fork (Dec 23), growing with the decks.",
    }),
  ],
  register: [importDeckTool],
} satisfies MachinePluginDefinition;
