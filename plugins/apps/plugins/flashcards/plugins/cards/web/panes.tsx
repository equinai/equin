import type { ReactElement } from "react";
import { useDecks } from "@plugins/apps/plugins/flashcards/plugins/selector/web";
import {
  flashcardsApp,
  flashcardsHomeRoute,
} from "@plugins/apps/plugins/flashcards/plugins/shell/core";
import {
  defineRoute,
  Pane,
  PaneChrome,
  resolveFrom,
  type ResolveResult,
} from "@plugins/primitives/plugins/pane/web";
import { AllCards } from "./components/all-cards";

function useResolveCards({ deckId }: { deckId: string }): ResolveResult {
  return resolveFrom(useDecks(), (decks) => decks.some((d) => d.id === deckId));
}

/** The deck, by name — the tab's title. */
function useCardsTitle({ deckId }: { deckId: string }): string | undefined {
  const decks = useDecks();
  if (decks.status !== "ready") return undefined;
  return decks.data.find((d) => d.id === deckId)?.name;
}

/**
 * Every card of one deck (`/flashcards/cards/<deckId>`), opened from the
 * deck's card on home (All cards), titled with the deck's name; its header's
 * Back returns home. A flow pane: the list's own reading column
 * (`measure`) is wider than the theme's page, so a gallery has room for its
 * cards.
 */
export const cardsPane = Pane.define({
  route: defineRoute({
    id: "flashcards-cards",
    segment: "cards/:deckId",
    parent: flashcardsHomeRoute,
  }),
  app: flashcardsApp,
  component: CardsBody,
  useResolve: useResolveCards,
  title: { useText: useCardsTitle, fallback: "All cards" },
});

function CardsBody(): ReactElement {
  const { deckId } = cardsPane.useParams();
  const decks = useDecks();
  const deck =
    decks.status === "ready"
      ? decks.data.find((d) => d.id === deckId)
      : undefined;
  return (
    <PaneChrome pane={cardsPane} layout="flow">
      {deck === undefined ? null : <AllCards deck={deck} />}
    </PaneChrome>
  );
}
