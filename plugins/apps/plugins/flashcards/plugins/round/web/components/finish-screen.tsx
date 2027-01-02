import type { ReactElement } from "react";
import {
  DEFAULT_ROUND_MODE,
  type RoundMode,
} from "@plugins/apps/plugins/flashcards/plugins/decks/core";
import {
  CardChip,
  useDeckModel,
} from "@plugins/apps/plugins/flashcards/plugins/decks/web";
import { RoundSizeStepper } from "@plugins/apps/plugins/flashcards/plugins/selector/web";
import { Grid } from "@plugins/primitives/plugins/css/plugins/grid/web";
import { Scroll } from "@plugins/primitives/plugins/css/plugins/scroll/web";
import {
  Button,
  keyActivatesFocusedControl,
} from "@plugins/primitives/plugins/css/plugins/ui-kit/web";
import { linkProps } from "@plugins/primitives/plugins/link-gesture/web";
import { useSurfaceShortcuts } from "@plugins/primitives/plugins/shortcuts/web";
import { symbol } from "@plugins/ui/plugins/icons/core";
import { Icon } from "@plugins/ui/plugins/icons/web";
import { useStartRound } from "../internal/use-start-round";
import { roundPane } from "../panes";
import type { RoundData } from "./study-screen";

const checkIcon = symbol("check");

/**
 * The finish screen (the prototype's `.done`, scene `done`): how many cards
 * were done (of how many, for a round stopped before its queue emptied), the ones that took more than one try, then Continue with — a
 * round size of any number and New cards / Mix / Rehearse (Mix, home's Play,
 * marked; Enter starts it; a pick is for that round only), the misses in whichever comes next — and Home.
 */
export function FinishScreen({ data }: { data: RoundData }): ReactElement {
  const { view, deck, progress, state } = data;
  const model = useDeckModel(deck.fields);
  const start = useStartRound();
  const back = roundPane.useBack();
  const go = (mode: RoundMode) => start(deck.id, mode, deck.roundSize);
  useSurfaceShortcuts([
    {
      id: "flashcards.continue",
      keys: "enter",
      label: "Continue with Mix",
      group: "Flashcards",
      // Enter on a mode button reached by keyboard starts that mode.
      when: (e: KeyboardEvent) => !keyActivatesFocusedControl(e),
      handler: () => void go(DEFAULT_ROUND_MODE),
    },
  ]);

  const gone = new Set(view.goneCardIds);
  const done = view.round.items.filter((id) => !gone.has(id));
  // A stopped round says how far it got: only the cards cleared (answered
  // right, after any misses) are done, never the ones left in its queue.
  const left = new Set(state.queue);
  const cleared = done.filter((id) => !left.has(id));
  const stopped = cleared.length < done.length;
  const again = done.filter((id) => state.missed.has(id));
  const modes: readonly { mode: RoundMode; name: string; sub: string }[] = [
    {
      mode: "new",
      name: "New cards",
      sub: `${progress.picked.unseen} not seen yet`,
    },
    { mode: "mix", name: "Mix", sub: "new and known" },
    {
      mode: "rehearse",
      name: "Rehearse",
      sub: `${progress.picked.known} known, resting`,
    },
  ];
  return (
    <Scroll className="fc-round-main">
      <div className="fc-done">
        <div className="fc-tick">
          <Icon icon={checkIcon} />
        </div>
        <h1 className="fc-done-title">
          {stopped
            ? `${cleared.length} of ${done.length} cards done`
            : `${done.length} cards done`}
        </h1>
        <div className="fc-done-sum">
          {again.length > 0
            ? `${again.length} took more than one try`
            : stopped
              ? "Stopped before the end"
              : "All right the first time"}
        </div>
        {again.length > 0 ? (
          <div className="fc-missed">
            {again.map((id) => {
              const card = data.cards.get(id);
              if (card === undefined)
                throw new Error(`flashcards round: card ${id} not read`);
              return (
                <span key={id} className="fc-missed-card">
                  <CardChip model={model} card={card} />
                </span>
              );
            })}
          </div>
        ) : null}
        <div className="fc-next">
          <div className="fc-next-head">
            <span>Continue with</span>
            <RoundSizeStepper deck={deck} />
          </div>
          <Grid cols={3} gap="smd" className="fc-modes">
            {modes.map(({ mode, name, sub }) => (
              <Button
                key={mode}
                variant="outline"
                className="fc-mode"
                data-default={mode === DEFAULT_ROUND_MODE ? "" : undefined}
                onClick={() => go(mode)}
              >
                {name}
                <small>{sub}</small>
              </Button>
            ))}
          </Grid>
          {again.length > 0 ? (
            <div className="fc-next-note">
              The {again.length} you missed are in the next round
            </div>
          ) : null}
        </div>
        <button
          type="button"
          className="fc-back-home"
          disabled={back === null}
          {...(back === null ? {} : linkProps(back))}
        >
          Home
        </button>
      </div>
    </Scroll>
  );
}
