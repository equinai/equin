import { useMemo, useState, type ReactElement } from "react";
import {
  allFound,
  flashcardsCardSummaries,
  type CardSummary,
  type DeckModel,
} from "@plugins/apps/plugins/flashcards/plugins/decks/core";
import { useDeckModel } from "@plugins/apps/plugins/flashcards/plugins/decks/web";
import {
  flashcardsDeckMemory,
  type DeckMemory,
  type DeckProgress,
  type Tally,
} from "@plugins/apps/plugins/flashcards/plugins/memory/core";
import {
  useDeckDetail,
  type DeckRow,
} from "@plugins/apps/plugins/flashcards/plugins/selector/web";
import { useLive } from "@plugins/network/plugins/live/web";
import { useCombinedResources } from "@plugins/network/plugins/live/plugins/live-state/web";
import {
  defineDataView,
  type QuickFilter,
  type RowDetailOptions,
} from "@plugins/primitives/plugins/data-view/core";
import {
  DataView,
  DataViewTypeToggle,
} from "@plugins/primitives/plugins/data-view/web";
import { Text } from "@plugins/primitives/plugins/css/plugins/text/web";
import { Placeholder } from "@plugins/primitives/plugins/css/plugins/placeholder/web";
import { useNow } from "@plugins/primitives/plugins/relative-time/web";
import { closeChecked } from "@plugins/primitives/plugins/tree/core";
import { cardFields } from "../internal/card-fields";
import {
  cardRows,
  cardsIn,
  sectionsInOrder,
  type CardRow,
  type Placement,
  type SectionNode,
} from "../internal/card-rows";
import { CardDetail } from "./card-detail";
import { SectionFilter, type SectionChoice } from "./section-filter";

/**
 * The All cards list's surface: one for every deck. Its one view is drawn as
 * Rows or a Gallery (the toolbar's layout toggle); its Properties, sort,
 * filter and grouping are kept per deck (`schemaKey`: each deck has its own
 * fields), its layout for every deck.
 */
export const CARDS_VIEW = defineDataView("flashcards.cards");

/** Memory, one press away: All / New / Ready / Resting. */
const QUICK_FILTERS: readonly QuickFilter[] = [
  {
    kind: "segmented",
    id: "memory",
    fieldId: "memory",
    label: "Memory",
    // "All 198 · New 66 · Ready 20 · Resting 112" (the mock's chips).
    counts: true,
    options: [
      { id: "all", label: "All", rule: null },
      { id: "new", label: "New", rule: { operatorId: "is", value: "new" } },
      {
        id: "ready",
        label: "Ready",
        rule: { operatorId: "is", value: "ready" },
      },
      {
        id: "resting",
        label: "Resting",
        rule: { operatorId: "is", value: "resting" },
      },
    ],
  },
];

/** A memory state is a matter of minutes at most: the list re-reads the clock each minute. */
const CLOCK_MS = 60_000;

/**
 * Every card of one deck, as rows or as a gallery of cards, grouped by part
 * ▸ section (each section saying how much of it is known). It opens on the
 * sections picked for rounds (every section when none is), and the section
 * chip shows others — the pane's own choice: a round still asks what the
 * deck picks. A card opens in place onto the whole card and what is
 * remembered of it.
 *
 * Its rows are read whole: the deck's sections and placements, every card's
 * summary (what a search reads) and its memory — so search and the memory
 * filter run on every card, never on a loaded prefix. A card's fields are
 * read for the cards on screen only (`rowRead`).
 */
export function AllCards({ deck }: { deck: DeckRow }): ReactElement {
  const detail = useDeckDetail(deck.id);
  const summaries = useLive(flashcardsCardSummaries, { deckId: deck.id });
  const memory = useLive(flashcardsDeckMemory, { deckId: deck.id });
  const all = useCombinedResources({
    nodes: detail.nodes,
    placements: detail.placements,
    progress: detail.progress,
    summaries,
    memory,
  });
  const model = useDeckModel(deck.fields);
  const nowMs = useNow(CLOCK_MS);
  // While the deck loads (or failed), the same surface draws that state —
  // the view's skeleton, or the failure with Retry.
  if (all.status === "loading" || all.status === "error")
    return (
      <DataView<CardRow>
        storageKey={CARDS_VIEW}
        schemaKey={deck.id}
        rows={NO_ROWS}
        readiness={all}
        fields={cardFields({ model, sections: NO_SECTIONS, nowMs })}
        rowKey={(r) => r.cardId}
        views={VIEW_TYPES}
        viewOptions={LAYOUT_MEASURES}
        // The loaded list's toolbar, so it keeps its shape when rows land.
        promotedSettings={PROMOTED}
        switcherForm="none"
        actions={<DataViewTypeToggle label="View" options={LAYOUTS} />}
      />
    );
  const found = allFound({
    progress: all.data.progress,
    summaries: all.data.summaries,
    memory: all.data.memory,
  });
  // The deck deleted while open: the pane's guard draws Not Found once the
  // deck list drops it; until then, say so rather than draw a stale list.
  if (found.kind === "no-such-deck")
    return <Placeholder>This deck no longer exists.</Placeholder>;
  const data: DeckCards = {
    nodes: all.data.nodes,
    placements: all.data.placements,
    ...found.value,
  };
  return <CardsList deck={deck} data={data} model={model} nowMs={nowMs} />;
}

/**
 * Each layout's reading column, the mock's less its 20px insets: the rows
 * read at 680px (`.cards`: 720px), the gallery at 1000px (`.cards.gallery`:
 * 1040px, six tiles across).
 */
const ROWS_MEASURE = "42.5rem";
const GALLERY_MEASURE = "62.5rem";
const LAYOUT_MEASURES = {
  list: { measure: ROWS_MEASURE },
  gallery: { measure: GALLERY_MEASURE },
};

/** The layouts the one view takes (the toggle's two segments). */
const VIEW_TYPES = ["list", "gallery"];
const LAYOUTS = [
  { type: "list", label: "Rows" },
  { type: "gallery", label: "Gallery" },
] as const;

const NO_ROWS: readonly CardRow[] = [];
const NO_SECTIONS: readonly SectionNode[] = [];
const PROMOTED = ["data-view.properties"] as const;

interface DeckCards {
  readonly nodes: readonly SectionNode[];
  readonly placements: readonly Placement[];
  readonly progress: DeckProgress;
  readonly summaries: readonly CardSummary[];
  readonly memory: DeckMemory;
}

function CardsList({
  deck,
  data,
  model,
  nowMs,
}: {
  deck: DeckRow;
  data: DeckCards;
  model: DeckModel;
  nowMs: number;
}): ReactElement {
  const [choice, setChoice] = useState<SectionChoice | null>(null);
  const sections = useMemo(() => sectionsInOrder(data.nodes), [data.nodes]);
  // No choice made yet: the sections picked for rounds, else every one.
  const picked = deck.pickedNodeIds;
  const effective = useMemo(
    (): SectionChoice =>
      choice ?? (picked.length > 0 ? { kind: "rounds" } : { kind: "all" }),
    [choice, picked],
  );
  const shown = useMemo((): ReadonlySet<string> => {
    if (effective.kind === "all") return new Set(sections.map((s) => s.id));
    if (effective.kind === "rounds") return closeChecked(sections, picked);
    return effective.ids;
  }, [effective, sections, picked]);
  const rows = useMemo(
    () =>
      cardRows({
        nodes: data.nodes,
        placements: data.placements,
        summaries: data.summaries,
        records: data.memory.cards,
        shown,
      }),
    [data, shown],
  );
  const fields = useMemo(
    () => cardFields({ model, sections, nowMs }),
    [model, sections, nowMs],
  );
  const known = useMemo(
    () =>
      new Map<string, Tally>(data.progress.sections.map((s) => [s.nodeId, s])),
    [data.progress],
  );
  const counts = useMemo(
    () => new Map([...known].map(([id, s]) => [id, s.total])),
    [known],
  );
  const opening = useMemo(
    (): RowDetailOptions<CardRow> => ({
      detailOnActivate: true,
      detailExclusive: true,
      detail: (row) => <CardDetail row={row} model={model} nowMs={nowMs} />,
    }),
    [model, nowMs],
  );
  const glyph = model.fields.ask?.glyph;
  // The card's second words (English): under the word in a tile (`.gt
  // .en`); in a row, on the word's line after it, muted and cut short
  // before Memory (`.cr .en`: the subtitle run, the row kept to one line).
  const second = model.fields.summary[1];
  // The glyph leads (a tile's mark, a row's lead). In the gallery, Memory
  // sits in the tile's centred foot (`trail`), or, without a glyph, closes
  // the panel's foot at its far end (`edge`, the mock's `.gt.q`); in the
  // rows it is always the last column (`edge`, the mock's `.st`).
  const place = useMemo(
    () => (glyph === undefined ? {} : { [glyph]: "lead" as const }),
    [glyph],
  );
  const viewOptions = useMemo(
    () => ({
      // Each section's cards on one raised panel (the mock's `.rows`).
      list: {
        ...opening,
        frame: "section",
        lines: 1 as const,
        measure: ROWS_MEASURE,
        place: {
          memory: "edge" as const,
          ...(second === undefined ? {} : { [second]: "line2" as const }),
        },
      },
      // A deck with a glyph draws tiles (the glyph large on top, the
      // mock's `.gt`); one without, panels (the question first, `.gt.q`).
      gallery: {
        ...opening,
        card: glyph === undefined ? "panel" : "tile",
        measure: GALLERY_MEASURE,
        place: {
          memory: glyph === undefined ? ("edge" as const) : ("trail" as const),
          ...(second === undefined ? {} : { [second]: "line2" as const }),
        },
      },
    }),
    [opening, glyph, second],
  );

  return (
    <DataView<CardRow>
      storageKey={CARDS_VIEW}
      schemaKey={deck.id}
      rows={rows}
      fields={fields}
      rowKey={(r) => r.cardId}
      searchAccessor={(r) => r.summary}
      searchPlaceholder="Find a card"
      views={VIEW_TYPES}
      quickFilters={QUICK_FILTERS}
      // The mock's Fields button: which fields show, beside Filter and Sort.
      promotedSettings={PROMOTED}
      viewOptions={viewOptions}
      sectionSummary={(section) => {
        const tally = section.key === null ? undefined : known.get(section.key);
        if (tally === undefined || tally.total === 0) return null;
        return (
          <Text tone="muted" variant="caption">
            {`${Math.round((tally.known / tally.total) * 100)}% known`}
          </Text>
        );
      }}
      place={place}
      // The card's other words (English) never give way first.
      emphasis={model.fields.summary.slice(1)}
      switcherForm="none"
      title={
        <Text tone="muted" data-part="fc.cards-count">
          {`${cardsIn(data.placements, shown)} of ${data.summaries.length} cards`}
        </Text>
      }
      actions={
        <>
          <SectionFilter
            sections={sections}
            choice={effective}
            shown={shown}
            counts={counts}
            onChange={setChoice}
          />
          <DataViewTypeToggle label="View" options={LAYOUTS} />
        </>
      }
      emptyState={
        <Text tone="muted">
          {shown.size > 0
            ? "No cards in these sections."
            : effective.kind === "rounds"
              ? "No section is selected for rounds: pick All sections, or sections, from the section menu."
              : "No section is shown: pick one from the section menu."}
        </Text>
      }
    />
  );
}
