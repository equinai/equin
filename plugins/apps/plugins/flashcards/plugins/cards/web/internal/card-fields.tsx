import type { ReactNode } from "react";
import {
  flashcardsCards,
  type DeckField,
  type DeckModel,
  type FieldSize,
  type NodeId,
} from "@plugins/apps/plugins/flashcards/plugins/decks/core";
import {
  FieldView,
  type CardOf,
} from "@plugins/apps/plugins/flashcards/plugins/decks/web";
import {
  ANSWER_NAMES,
  ANSWERS,
  CARD_STATES,
  cardState,
  restLabel,
  type CardState,
} from "@plugins/apps/plugins/flashcards/plugins/memory/core";
import type { FieldDef } from "@plugins/primitives/plugins/data-view/core";
import { rowRead } from "@plugins/primitives/plugins/data-view/web";
import {
  ResourceErrorInline,
  type ResourceResult,
} from "@plugins/network/plugins/live/plugins/live-state/web";
import { StatusDot } from "@plugins/primitives/plugins/css/plugins/status-dot/web";
import { Stack } from "@plugins/primitives/plugins/css/plugins/spacing/web";
import { Text } from "@plugins/primitives/plugins/css/plugins/text/web";
import { Loading } from "@plugins/primitives/plugins/loading/web";
import type { CardRow, SectionNode } from "./card-rows";

/** The memory states as the list names them. */
const STATE_NAMES: Record<CardState, string> = {
  new: "New",
  ready: "Ready",
  resting: "Resting",
};

/** One card on screen, read by id (`flashcards.cards`): undefined off screen. */
type CardRead = ResourceResult<CardOf | null> | undefined;

/**
 * The fields of a deck's All cards list:
 *
 * - each of the deck's faces and attachments (word, sitelen pona, English,
 *   question, answer, figure…), drawn by its field type from the card, read
 *   for the cards on screen only. Shown by default: the deck's `chip` and
 *   `summary` fields — what names a card; the others are a tick away in
 *   the view's Properties. The first summary field is the card's title
 *   (drawn at the `title` size: its own look in the list's title type — a
 *   word in italics); the deck's glyph (`ask.glyph`) is a gallery tile's mark and a row's lead.
 * - Memory (New / Ready / resting for how long), Times asked and Last answer,
 *   from the deck's memory in its direction (`flashcards.deck-memory`).
 * - Section, the card's shown sections as a tree (the list's grouping, a
 *   card under each of them at its rank there; not shown).
 *
 * Field ids are the deck's own field ids, so one saved view serves every
 * deck: a field a deck does not have is simply not in its list.
 */
export function cardFields({
  model,
  sections,
  nowMs,
}: {
  model: DeckModel;
  sections: readonly SectionNode[];
  nowMs: number;
}): FieldDef<CardRow>[] {
  const fields = model.fields;
  const named = new Set([...fields.chip, ...fields.summary]);
  const title = fields.summary[0];
  const deckFields = fields.fields.filter(
    (f) => f.role === "face" || f.role === "attachment",
  );
  return [
    ...deckFields.map((f): FieldDef<CardRow> => ({
      id: f.id,
      label: f.label,
      type: "text",
      primary: f.id === title ? true : undefined,
      visible: named.has(f.id),
      sortable: false,
      filterable: false,
      groupable: false,
      rowRead: rowRead({
        collection: flashcardsCards,
        id: (r: CardRow) => r.cardId,
        cell: (_r, read) => (
          <CardFieldCell
            model={model}
            field={f}
            read={read}
            size={
              f.id === fields.ask?.glyph
                ? "glyph"
                : f.id === title
                  ? "title"
                  : "inline"
            }
          />
        ),
      }),
    })),
    {
      id: "memory",
      label: "Memory",
      type: "enum",
      options: CARD_STATES.map((s) => ({ value: s, label: STATE_NAMES[s] })),
      value: (r) => cardState(r.record, nowMs),
      cell: (r) => <MemoryCell row={r} nowMs={nowMs} />,
      // What the cell says, so a list leaves out the line most cards share
      // ("Ready") but never a resting card's own rest time ("2 days").
      drawnValue: (r) => memoryLabel(r, nowMs),
    },
    {
      id: "asked",
      label: "Times asked",
      type: "number",
      visible: false,
      value: (r) => r.record?.asked ?? 0,
      cell: (r) =>
        r.record === null ? <Text tone="faint">–</Text> : `${r.record.asked}×`,
    },
    {
      id: "lastAnswer",
      label: "Last answer",
      type: "enum",
      visible: false,
      options: ANSWERS.map((a) => ({ value: a, label: ANSWER_NAMES[a] })),
      value: (r) => r.record?.lastAnswer ?? null,
    },
    {
      // Multi-valued: a card in two shown sections groups under each.
      id: "section",
      label: "Section",
      type: "tag",
      visible: false,
      groupable: true,
      sortable: false,
      filterable: false,
      options: sections.map((s) => ({
        value: s.id,
        label: s.title,
        ...(s.parentId === null ? {} : { parent: s.parentId }),
      })),
      values: (r) => [...r.nodeIds],
      // Inside a section, a card stands at its own rank there.
      groupRank: (r, section) => {
        const rank = r.ranks.get(section as NodeId);
        if (rank === undefined)
          throw new Error(
            `flashcards cards: card ${r.cardId} has no rank in section ${section}`,
          );
        return rank;
      },
    },
  ];
}

/** One field of a card on screen, drawn by its type; nothing when the card does not fill it. */
function CardFieldCell({
  model,
  field,
  read,
  size,
}: {
  model: DeckModel;
  field: DeckField;
  read: CardRead;
  size: FieldSize;
}): ReactNode {
  // Off screen: no read is made, nothing to draw.
  if (read === undefined) return null;
  if (read.status === "loading") return <Loading variant="text" />;
  if (read.status === "error")
    return (
      <ResourceErrorInline
        variant="inline"
        subject="this card"
        error={read.error}
        refetch={read.refetch}
      />
    );
  const card = read.data;
  if (card === null) return null;
  if (!model.fills(card.payload, card.derived).has(field.id)) return null;
  return <FieldView model={model} field={field} card={card} size={size} />;
}

/** The words the Memory cell draws: a resting card's rest time, else its
 *  state's name. */
function memoryLabel(row: CardRow, nowMs: number): string {
  const state = cardState(row.record, nowMs);
  return state === "resting" && row.record !== null
    ? restLabel(row.record.dueAt - nowMs)
    : STATE_NAMES[state];
}

/**
 * What is remembered of a card, said in one word and a dot (the mock's
 * `.st`): New (never asked), Ready (its rest is over: a round may ask it),
 * else how long it still rests.
 */
export function MemoryCell({
  row,
  nowMs,
}: {
  row: CardRow;
  nowMs: number;
}): ReactNode {
  const state = cardState(row.record, nowMs);
  return (
    // `data-memory`: the state, for the prototype mapping (`.st.new`, `.st.ready`).
    <Stack direction="row" gap="xs" align="center" data-memory={state}>
      <StatusDot
        tone={
          state === "new"
            ? "faint"
            : state === "ready"
              ? "attention"
              : "success"
        }
      />
      <Text tone={state === "ready" ? "primary" : undefined}>
        {memoryLabel(row, nowMs)}
      </Text>
    </Stack>
  );
}
