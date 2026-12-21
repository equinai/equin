import { useState, type ReactElement } from "react";
import {
  allFound,
  flashcardsCards,
  type CardId,
} from "@plugins/apps/plugins/flashcards/plugins/decks/core";
import {
  answerCardEndpoint,
  flashcardsRound,
  roundState,
  type LoggedAnswer,
  type RoundView,
} from "@plugins/apps/plugins/flashcards/plugins/memory/core";
import {
  useDeckDetail,
  useDecks,
} from "@plugins/apps/plugins/flashcards/plugins/selector/web";
import { useEndpointMutation } from "@plugins/infra/plugins/endpoints/web";
import { useLive } from "@plugins/network/plugins/live/web";
import {
  ResourceErrorInline,
  useCombinedResources,
} from "@plugins/network/plugins/live/plugins/live-state/web";
import { Center } from "@plugins/primitives/plugins/css/plugins/center/web";
import { Loading } from "@plugins/primitives/plugins/loading/web";
import { Placeholder } from "@plugins/primitives/plugins/css/plugins/placeholder/web";
import { FinishScreen } from "./finish-screen";
import { StudyScreen, type RoundData } from "./study-screen";
import "./round.css";

/**
 * A round, read live: its stored answers replayed into the queue
 * (`roundState`), with the answer just given applied at once while its
 * push is on the way. Runs → the study screen; every card answered right
 * (or the round stopped) → the finish screen.
 */
export function RoundScreen({ roundId }: { roundId: string }): ReactElement {
  const view = useLive(flashcardsRound, { roundId });
  if (view.status === "loading") return <RoundStandIn />;
  if (view.status === "error")
    return (
      <RoundStandIn>
        <ResourceErrorInline
          variant="block"
          subject="this round"
          error={view.error}
          refetch={view.refetch}
        />
      </RoundStandIn>
    );
  // The pane's guard unmounts this body on a settled miss; until it does
  // (the round deleted while open), say so rather than draw a stale round.
  if (view.data.kind === "no-such-round")
    return (
      <Center axis="both" className="fc-round-standin">
        <Placeholder>This round no longer exists.</Placeholder>
      </Center>
    );
  return <RoundWithDeck view={view.data.view} />;
}

function RoundStandIn({ children }: { children?: ReactElement }): ReactElement {
  return (
    <Center axis="both" className="fc-round-standin">
      {children ?? <Loading variant="spinner" />}
    </Center>
  );
}

function RoundWithDeck({ view }: { view: RoundView }): ReactElement {
  const { round } = view;
  const decks = useDecks();
  const detail = useDeckDetail(round.deckId);
  const cards = useLive(flashcardsCards, { ids: round.items });
  const all = useCombinedResources({
    decks,
    cards,
    nodes: detail.nodes,
    placements: detail.placements,
    progress: detail.progress,
    generations: detail.generations,
    presets: detail.presets,
  });
  const answers = usePendingAnswers(view);

  if (all.status === "loading") return <RoundStandIn />;
  if (all.status === "error")
    return (
      <RoundStandIn>
        <ResourceErrorInline
          variant="block"
          subject="this round's deck"
          error={all.error}
          refetch={all.refetch}
        />
      </RoundStandIn>
    );
  const deck = all.data.decks.find((d) => d.id === round.deckId);
  const found = allFound({
    progress: all.data.progress,
    presets: all.data.presets,
  });
  // The deck deleted while the round is open: its rounds go with it, so the
  // round's own read answers no-such-round next; until it does, say so.
  if (deck === undefined || found.kind === "no-such-deck")
    return (
      <Center axis="both" className="fc-round-standin">
        <Placeholder>This round's deck no longer exists.</Placeholder>
      </Center>
    );
  const gone = new Set<CardId>(view.goneCardIds);
  const state = roundState(round, answers.list, (id) => !gone.has(id));
  const data: RoundData = {
    view,
    deck,
    cards: new Map(all.data.cards.map((c) => [c.id, c] as const)),
    nodes: all.data.nodes,
    placements: all.data.placements,
    progress: found.value.progress,
    generations: all.data.generations,
    presets: found.value.presets,
    answers: answers.list,
    state,
  };
  if (state.done || round.finishedAt !== null)
    return <FinishScreen data={data} />;
  return <StudyScreen data={data} onAnswer={answers.give} />;
}

/**
 * The round's answers: the stored ones, then the ones given here that the
 * live read does not hold yet — so the next card shows the moment an answer
 * (or a change of a past one) is given. An answer the server did not record
 * (out of turn: another tab answered first; the round finished) is dropped,
 * and the live read says where the round stands.
 */
function usePendingAnswers(view: RoundView): {
  list: readonly LoggedAnswer[];
  give: (turn: LoggedAnswer) => void;
} {
  const [pending, setPending] = useState<readonly LoggedAnswer[]>([]);
  const answer = useEndpointMutation(answerCardEndpoint);
  const stored = view.answers.length;
  const list = [...view.answers, ...pending.filter((p) => p.seq >= stored)];
  const give = (turn: LoggedAnswer) => {
    setPending((cur) => [...cur.filter((p) => p.seq >= stored), turn]);
    void answer
      .mutateAsync({ params: { roundId: view.round.id }, body: turn })
      .then(
        (res) => {
          if (res.kind !== "recorded")
            setPending((cur) => cur.filter((p) => p.seq < turn.seq));
        },
        (err: unknown) => {
          setPending((cur) => cur.filter((p) => p.seq < turn.seq));
          throw err;
        },
      );
  };
  return { list, give };
}
