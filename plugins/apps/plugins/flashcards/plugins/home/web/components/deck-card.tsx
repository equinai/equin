import type { ReactElement, ReactNode } from "react";
import {
  allFound,
  DEFAULT_ROUND_MODE,
  type DeckId,
  type NodeId,
  type RoundMode,
} from "@plugins/apps/plugins/flashcards/plugins/decks/core";
import {
  deckOrder,
  type DeckProgress,
} from "@plugins/apps/plugins/flashcards/plugins/memory/core";
import { useStartRound } from "@plugins/apps/plugins/flashcards/plugins/round/web";
import {
  DeckSelector,
  presetOf,
  RoundSizeStepper,
  useDeckDetail,
  type DeckRow,
  type NodeRow,
} from "@plugins/apps/plugins/flashcards/plugins/selector/web";
import {
  useCombinedResources,
  ResourceErrorInline,
} from "@plugins/network/plugins/live/plugins/live-state/web";
import {
  FoldSwap,
  useCollapsible,
  type UseCollapsibleReturn,
} from "@plugins/primitives/plugins/collapsible/web";
import { Meter } from "@plugins/primitives/plugins/css/plugins/meter/web";
import {
  Button,
  ControlSizeProvider,
} from "@plugins/primitives/plugins/css/plugins/ui-kit/web";
import { Loading } from "@plugins/primitives/plugins/loading/web";
import { Placeholder } from "@plugins/primitives/plugins/css/plugins/placeholder/web";
import { closeChecked } from "@plugins/primitives/plugins/tree/core";
import { symbol } from "@plugins/ui/plugins/icons/core";
import { Icon } from "@plugins/ui/plugins/icons/web";
import { cardsPane } from "@plugins/apps/plugins/flashcards/plugins/cards/web";
import { useOpenPane } from "@plugins/primitives/plugins/pane/web";
import { activationProps } from "@plugins/primitives/plugins/link-gesture/web";
import { Stack } from "@plugins/primitives/plugins/css/plugins/spacing/web";
import { Theme } from "@plugins/primitives/plugins/css/plugins/theme-boundary/web";
import { subThemeScope } from "@plugins/primitives/plugins/css/plugins/ui-kit/core";
import { deckActionsTheme } from "../internal/deck-actions-theme";
import { DeckHistoryButton } from "./deck-history";
import "./deck-card.css";

const chevronIcon = symbol("chevron-right");
const playIcon = symbol("play-arrow");
const cardsIcon = symbol("view-list");

/**
 * One deck (the prototype's `.deck`): its name, what is picked, how much of
 * the deck is known, and Play — which starts a round of Mix at once. Pressing the
 * name opens the card onto what to study: the sections (any of them, in any
 * order), the faces shown and recalled, how many cards, Play. Every choice is
 * saved on the deck as it is made.
 */
export function DeckCard({
  deck,
  open,
  onToggle,
}: {
  deck: DeckRow;
  open: boolean;
  onToggle: () => void;
}): ReactElement {
  // The card is a disclosure: the name is its trigger, the picker its
  // content, folded with the shared fold motion. Which card is open is the
  // list's state (at most one), so the fold is controlled.
  const fold = useCollapsible({ open, onOpenChange: onToggle });
  const detail = useDeckDetail(deck.id);
  const all = useCombinedResources({
    nodes: detail.nodes,
    placements: detail.placements,
    progress: detail.progress,
    generations: detail.generations,
    presets: detail.presets,
  });
  // While the deck's detail loads (or failed, or the deck was just deleted
  // and the list has not dropped it yet), the card is still a disclosure: its
  // fold is drawn and opens onto that state, so the trigger never opens onto
  // no fold. A plain call, not a component: the same elements at the same
  // place as the loaded card's.
  const standIn = (state: ReactElement): ReactElement => (
    <div
      className="fc-deck"
      data-name={deck.name}
      data-open={open ? "" : undefined}
    >
      <div className="fc-deck-top">
        <DeckInfo
          deck={deck}
          trigger={fold.triggerProps}
          preset={null}
          summary={null}
        />
      </div>
      {/* The known strip's place: empty until the detail lands. */}
      {null}
      {/* Closed, the state shows where the known strip goes; open, in the
          body — one swap. The same fold (type and place) as the loaded
          card's, so it keeps its instance when the detail lands. */}
      <FoldSwap {...fold.contentProps} closed={state}>
        <div className="fc-deck-body">{state}</div>
      </FoldSwap>
    </div>
  );
  if (all.status === "loading") return standIn(<Loading variant="text" />);
  if (all.status === "error")
    return standIn(
      <ResourceErrorInline
        variant="block"
        subject="this deck"
        error={all.error}
        refetch={all.refetch}
      />,
    );
  const found = allFound({
    progress: all.data.progress,
    presets: all.data.presets,
  });
  if (found.kind === "no-such-deck")
    return standIn(<Placeholder>This deck no longer exists.</Placeholder>);

  const { nodes, placements, generations } = all.data;
  const { progress, presets } = found.value;
  const picked = closeChecked(nodes, deck.pickedNodeIds);
  const cardCount = deckOrder(nodes, placements, picked as Set<NodeId>).length;
  // Why Play cannot start, said where the user looks: closed, Play opens
  // the card onto the sections; open, the line beside Play says it.
  const blocked =
    cardCount > 0
      ? null
      : picked.size === 0
        ? "Pick a section to play"
        : "No cards in what is picked";
  const play = (
    <PlayButton
      deckId={deck.id}
      size={deck.roundSize}
      blocked={blocked}
      onBlocked={open ? null : onToggle}
    >
      {open ? (
        <>
          Play <span>{deck.roundSize}</span>
        </>
      ) : (
        <>
          <span>{deck.roundSize}</span> cards
        </>
      )}
    </PlayButton>
  );
  return (
    <div
      className="fc-deck"
      data-name={deck.name}
      data-open={open ? "" : undefined}
    >
      <div className="fc-deck-top">
        <DeckInfo
          deck={deck}
          trigger={fold.triggerProps}
          preset={presetOf(nodes, presets, picked)?.name ?? null}
          summary={pickedSummary(nodes, picked)}
        />
        {/* The card's corner actions, not the folded content: History and
            All cards while open, Play while closed (open, Play is in the
            foot). */}
        {open ? (
          // The mock's small buttons (`.btn.sm`): the 36px `lg` controls, in
          // the quiet frame of their own sub-theme.
          <Theme name={subThemeScope(deckActionsTheme)} surface="none">
            <ControlSizeProvider size="lg">
              <Stack direction="row" gap="sm" data-part="fc.deck-acts">
                <DeckHistoryButton
                  deckId={deck.id}
                  nodes={nodes}
                  placements={placements}
                />
                <AllCardsButton deckId={deck.id} />
              </Stack>
            </ControlSizeProvider>
          </Theme>
        ) : (
          play
        )}
      </div>
      <KnownStrip progress={progress} />
      {/* A swap with nothing closed: the loading card's fold, kept. */}
      <FoldSwap {...fold.contentProps} closed={null}>
        <div className="fc-deck-body">
          <DeckSelector
            deck={deck}
            nodes={nodes}
            picked={picked}
            progress={progress}
            generations={generations}
            presets={presets}
            scrollSections
          />
          <div className="fc-deck-foot">
            <span
              className="fc-deck-count"
              data-blocked={blocked === null ? undefined : ""}
              role={blocked === null ? undefined : "status"}
            >
              {blocked ?? `${cardCount} cards selected`}
            </span>
            <RoundSizeStepper deck={deck} />
            {play}
            <OneOffModes
              deckId={deck.id}
              size={deck.roundSize}
              blocked={blocked !== null}
              unseen={progress.picked.unseen}
              seen={cardCount - progress.picked.unseen}
            />
          </div>
        </div>
      </FoldSwap>
    </div>
  );
}

/** All cards: the deck's every card, as rows or a gallery (the cards pane). */
function AllCardsButton({ deckId }: { deckId: DeckId }): ReactElement {
  const openPane = useOpenPane();
  return (
    <Button
      variant="frame"
      {...activationProps(openPane.to(cardsPane, { deckId }, { mode: "push" }))}
    >
      <Icon icon={cardsIcon} />
      All cards
    </Button>
  );
}

function DeckInfo({
  deck,
  trigger,
  preset,
  summary,
}: {
  deck: DeckRow;
  /** The card's fold trigger (`useCollapsible`'s bag for a raw button). */
  trigger: UseCollapsibleReturn["triggerProps"];
  /** The preset the picked sections are, by name (said before them), or null. */
  preset: string | null;
  summary: string | null;
}): ReactElement {
  return (
    <button {...trigger} className="fc-deck-info">
      <span className="fc-deck-name">
        {deck.name}
        <Icon icon={chevronIcon} className="fc-deck-chevron" />
      </span>
      <span className="fc-deck-sum">
        {preset === null ? null : (
          <>
            <b className="fc-deck-sum-preset">{preset}</b>
            {" · "}
          </>
        )}
        {summary ?? " "}
      </span>
    </button>
  );
}

/** How much of the deck is known in its current direction (the prototype's `.deck-bar`). */
function KnownStrip({ progress }: { progress: DeckProgress }): ReactElement {
  const { known, total } = progress.deck;
  const share = total === 0 ? 0 : known / total;
  return (
    <Meter
      size="strip"
      value={share}
      label="Known"
      title={`${Math.round(share * 100)}% known`}
    />
  );
}

/**
 * The picked sections in words, in deck order, joined by " · " — or
 * "Nothing selected". A section picked whole is named by itself rather than
 * by its leaves, so a deck of three levels with whole domains picked reads
 * "Math · Deep learning", not its hundreds of topics; a partly picked one
 * names the leaves picked under it.
 */
function pickedSummary(
  nodes: readonly NodeRow[],
  picked: ReadonlySet<string>,
): string {
  const children = new Map<string | null, NodeRow[]>();
  for (const n of nodes) {
    const list = children.get(n.parentId) ?? [];
    list.push(n);
    children.set(n.parentId, list);
  }
  for (const list of children.values())
    list.sort((a, b) => (a.rank < b.rank ? -1 : a.rank > b.rank ? 1 : 0));
  const whole = new Map<string, boolean>();
  const isWhole = (n: NodeRow): boolean => {
    const known = whole.get(n.id);
    if (known !== undefined) return known;
    const kids = children.get(n.id) ?? [];
    const answer = kids.length === 0 ? picked.has(n.id) : kids.every(isWhole);
    whole.set(n.id, answer);
    return answer;
  };
  const names: string[] = [];
  const walk = (parent: string | null): void => {
    for (const n of children.get(parent) ?? []) {
      if (isWhole(n)) names.push(n.title);
      else walk(n.id);
    }
  };
  walk(null);
  return names.length === 0 ? "Nothing selected" : names.join(" · ");
}

/**
 * Play: a round of Mix (`DEFAULT_ROUND_MODE`) at the deck's size, started at once and
 * opened. When it cannot start (`blocked`, the reason), it opens the deck
 * card onto its sections (`onBlocked`) — or, the card open with the reason
 * beside it, is disabled.
 */
function PlayButton({
  deckId,
  size,
  blocked,
  onBlocked,
  children,
}: {
  deckId: DeckId;
  size: number;
  blocked: string | null;
  onBlocked: (() => void) | null;
  children: ReactNode;
}): ReactElement {
  const start = useStartRound();
  return (
    <Button
      className="fc-play"
      disabled={blocked !== null && onBlocked === null}
      onClick={() =>
        blocked === null
          ? start(deckId, DEFAULT_ROUND_MODE, size)
          : onBlocked?.()
      }
    >
      <Icon icon={playIcon} className="fc-play-icon" />
      {children}
    </Button>
  );
}

/**
 * The other modes, for one round only (Anki's custom study): New cards (the
 * picked cards never asked in the deck's direction) and Rehearse (the ones
 * asked before; whether their rest is over is not counted — no due counts —
 * so a Rehearse with every card resting says so when pressed). Each is off
 * when it holds no card. Neither changes what Play starts.
 */
function OneOffModes({
  deckId,
  size,
  blocked,
  unseen,
  seen,
}: {
  deckId: DeckId;
  size: number;
  /** Nothing playable is picked: Play's reason, beside it, covers these too. */
  blocked: boolean;
  unseen: number;
  seen: number;
}): ReactElement {
  const start = useStartRound();
  const modes: readonly {
    mode: RoundMode;
    name: string;
    count: number;
    sub: string;
  }[] = [
    {
      mode: "new",
      name: "New cards",
      count: unseen,
      sub: `${unseen} not seen`,
    },
    { mode: "rehearse", name: "Rehearse", count: seen, sub: `${seen} seen` },
  ];
  return (
    <div className="fc-deck-modes">
      <span className="fc-deck-modes-label">Just this once</span>
      {modes.map(({ mode, name, count, sub }) => (
        <Button
          key={mode}
          variant="outline"
          className="fc-deck-mode"
          disabled={blocked || count === 0}
          onClick={() => start(deckId, mode, size)}
        >
          {name}
          <small>{sub}</small>
        </Button>
      ))}
    </div>
  );
}
