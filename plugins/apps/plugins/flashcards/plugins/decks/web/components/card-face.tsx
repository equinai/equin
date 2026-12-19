import { useState, type ReactElement, type ReactNode } from "react";
import type { CardJson, DeckField, DeckModel, FieldSize } from "../../core";
import {
  FoldMotion,
  useCollapsible,
} from "@plugins/primitives/plugins/collapsible/web";
import { Flashcards } from "../slots";
import "./card-face.css";

/** One card, as every card view is given it. */
export interface CardOf {
  readonly payload: CardJson;
  readonly derived: CardJson | null;
}

/** One field of a card, drawn by its type (`Flashcards.FieldType`). */
export function FieldView({
  model,
  field,
  card,
  size,
}: {
  model: DeckModel;
  field: DeckField;
  card: CardOf;
  size: FieldSize;
}): ReactElement {
  return (
    <Flashcards.FieldType.Dispatch
      type={field.type}
      field={field}
      value={model.valueOf(field, card.payload, card.derived)}
      source={model.sourceOf(field, card.payload)}
      size={size}
    />
  );
}

/**
 * One face of a card (the round's card, its answer, a small "also" face):
 * the face's field, with the attachments the card fills for it drawn above
 * it. A face with none is the field alone, no box of its own. The deck's
 * extras are the whole card's, not a face's: `CardExtras` draws them, after
 * every face the answer shows.
 */
export function CardFace({
  model,
  face,
  card,
  size,
}: {
  model: DeckModel;
  face: string;
  card: CardOf;
  size: "card" | "answer" | "chip";
}): ReactElement {
  const field = model.field(face);
  const view = (f: DeckField, s: FieldSize) => (
    <FieldView key={f.id} model={model} field={f} card={card} size={s} />
  );
  if (size === "chip") return view(field, size);
  const filled = model.fills(card.payload, card.derived);
  const attachments = model.fields.fields.filter(
    (f) => f.role === "attachment" && f.attachTo === face && filled.has(f.id),
  );
  if (attachments.length === 0) return view(field, size);
  return (
    <div className="fc-face" data-size={size}>
      {attachments.map((a) => view(a, size))}
      {view(field, size)}
    </div>
  );
}

/**
 * The deck's extras a revealed card fills, folded one fold open at a time —
 * drawn last, under the recalled face and the other faces the answer shows,
 * since they explain the whole card. Nothing when the card fills none.
 */
export function CardExtras({
  model,
  card,
}: {
  model: DeckModel;
  card: CardOf;
}): ReactNode {
  const extras = model.fields.fields.filter((f) => f.role === "extra");
  if (extras.length === 0) return null;
  const view = (f: DeckField, s: FieldSize) => (
    <FieldView key={f.id} model={model} field={f} card={card} size={s} />
  );
  return (
    <Folds
      extras={extras}
      filled={model.fills(card.payload, card.derived)}
      view={view}
    />
  );
}

/**
 * The extras, one fold per `fold` word (in the deck's order), each opened by
 * its word, one open at a time. The words sit on one line and the open
 * fold's body under them (`card-face.css`: each fold's body is ordered after
 * every word), so each fold is a collapsible of its own — its word the
 * trigger, its body the region.
 */
function Folds({
  extras,
  filled,
  view,
}: {
  extras: readonly DeckField[];
  filled: ReadonlySet<string>;
  view: (f: DeckField, s: FieldSize) => ReactElement;
}): ReactNode {
  const [open, setOpen] = useState<string | null>(null);
  const folds: { word: string; fields: DeckField[] }[] = [];
  for (const f of extras) {
    const word = f.fold!;
    const at = folds.find((x) => x.word === word);
    if (at === undefined) folds.push({ word, fields: [f] });
    else at.fields.push(f);
  }
  const shown = folds.filter((x) => x.fields.some((f) => filled.has(f.id)));
  if (shown.length === 0) return null;
  return (
    <div className="fc-more">
      {shown.map((x) => (
        <Fold
          key={x.word}
          word={x.word}
          fields={x.fields.filter((f) => filled.has(f.id))}
          open={open === x.word}
          onToggle={() => setOpen((cur) => (cur === x.word ? null : x.word))}
          view={view}
        />
      ))}
    </div>
  );
}

/** One fold: its word, and its fields' paragraphs folding under the words. */
function Fold({
  word,
  fields,
  open,
  onToggle,
  view,
}: {
  word: string;
  fields: readonly DeckField[];
  open: boolean;
  onToggle: () => void;
  view: (f: DeckField, s: FieldSize) => ReactElement;
}): ReactNode {
  const { triggerProps, contentProps } = useCollapsible({
    open,
    onOpenChange: onToggle,
  });
  return (
    <>
      <button
        {...triggerProps}
        className="fc-fold"
        onClick={(e) => {
          triggerProps.onClick();
          // Space and Enter belong to the round (reveal / Right), not to this button.
          e.currentTarget.blur();
        }}
      >
        {word}
      </button>
      <FoldMotion {...contentProps} className="fc-fold-region">
        <div
          className="fc-fold-body"
          data-single={fields.length === 1 ? "" : undefined}
        >
          {fields.map((f) => view(f, "extra"))}
        </div>
      </FoldMotion>
    </>
  );
}

/**
 * A card named in a list of cards (the finish screen's "took more than one
 * try"): the deck's `chip` fields the card fills, inline.
 */
export function CardChip({
  model,
  card,
}: {
  model: DeckModel;
  card: CardOf;
}): ReactElement {
  const filled = model.fills(card.payload, card.derived);
  return (
    <>
      {model.fields.chip
        .filter((id) => filled.has(id))
        .map((id) => (
          <FieldView
            key={id}
            model={model}
            field={model.field(id)}
            card={card}
            size="inline"
          />
        ))}
    </>
  );
}
