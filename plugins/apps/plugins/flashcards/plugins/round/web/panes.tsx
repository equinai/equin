import type { ReactElement } from "react";
import {
  defineRoute,
  Pane,
  resolveFrom,
  type ResolveResult,
} from "@plugins/primitives/plugins/pane/web";
import { useLive } from "@plugins/network/plugins/live/web";
import {
  flashcardsApp,
  flashcardsHomeRoute,
} from "@plugins/apps/plugins/flashcards/plugins/shell/core";
import { flashcardsRound } from "@plugins/apps/plugins/flashcards/plugins/memory/core";
import { useDecks } from "@plugins/apps/plugins/flashcards/plugins/selector/web";
import { RoundScreen } from "./components/round-screen";

/** A round id from the URL: the round, or Not Found when it names none. */
function useResolveRound({ roundId }: { roundId: string }): ResolveResult {
  return resolveFrom(
    useLive(flashcardsRound, { roundId }),
    (read) => read.kind === "found",
  );
}

/** The round's deck, by name — the tab's title. */
function useRoundTitle({ roundId }: { roundId: string }): string | undefined {
  const round = useLive(flashcardsRound, { roundId });
  const decks = useDecks();
  // Loading or failed: no title of its own yet; the fallback stands in.
  if (round.status === "loading" || round.status === "error") return undefined;
  // No such round: the guard says Not Found; the fallback titles it.
  if (round.data.kind === "no-such-round") return undefined;
  if (decks.status === "loading" || decks.status === "error") return undefined;
  const { deckId } = round.data.view.round;
  return decks.data.find((d) => d.id === deckId)?.name;
}

/**
 * One round (`/flashcards/round/<roundId>`): its study screen while it runs,
 * its finish screen once every card was answered right. A reload lands on
 * the same card — the queue is derived from the round's stored answers.
 * Full-surface and chromeless, as the prototype draws it: the round's own
 * top bar (close, progress, settings) is its only chrome.
 */
export const roundPane = Pane.define({
  route: defineRoute({
    id: "flashcards-round",
    segment: "round/:roundId",
    parent: flashcardsHomeRoute,
  }),
  app: flashcardsApp,
  component: RoundBody,
  useResolve: useResolveRound,
  title: { useText: useRoundTitle, fallback: "Round" },
});

function RoundBody(): ReactElement {
  const { roundId } = roundPane.useParams();
  return <RoundScreen roundId={roundId} />;
}
