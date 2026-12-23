import type { PluginDefinition } from "@plugins/framework/plugins/web-sdk/core";
import { Pane } from "@plugins/primitives/plugins/pane/web";
import { ThemeEngine } from "@plugins/ui/plugins/theme-engine/web";
import { homePane } from "./components/home-pane";
import { deckActionsTheme } from "./internal/deck-actions-theme";

export default {
  description:
    "The Flashcards home pane, the app's index (/flashcards): every deck as a card (a DataView list) — its name, the sections picked, how much of it is known and Play, which starts a round of Mix at once; open, a card shows what to study: the section tree as tri-state boxes with each section's known bar (any sections, any order, several at once), the kind's Show / Recall faces, the number of cards, Play, and New cards / Rehearse for one round; its corner carries History (the deck's versions, each restorable) and All cards (the cards pane). Every choice is saved on the deck.",
  contributions: [
    Pane.Register({ pane: homePane }),
    ThemeEngine.SubTheme(deckActionsTheme),
  ],
  slots: { "flashcards-home": homePane },
} satisfies PluginDefinition;
