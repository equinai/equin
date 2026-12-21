import type { ReactElement } from "react";
import type { FieldFaceProps } from "@plugins/apps/plugins/flashcards/plugins/decks/web";
import { Text } from "@plugins/primitives/plugins/css/plugins/text/web";
import { sitelenPonaText, TokiTextSchema } from "../../core";
import { declareNasinNanpa } from "../internal/font";
import "./toki-pona-face.css";

/** A phrase or a sentence (several words): drawn smaller than a word. */
const longOf = (toki: string) => (toki.includes(" ") ? "" : undefined);

/** The Toki Pona text a field draws: its own value, or its source's (a computed field). */
const tokiOf = (v: unknown) => TokiTextSchema.parse(v);

/**
 * `toki-pona-text`: the word itself, in the serif's italics (the
 * prototype's `.f-word`); as a card's title in All cards, in the list's
 * title type, still in italics (`.cr i`, `.gt i`); in the finish screen's
 * list of cards, plain.
 */
export function TokiPonaTextFace({
  value,
  size,
}: FieldFaceProps): ReactElement {
  const toki = tokiOf(value);
  if (size === "inline" || size === "glyph") return <>{toki}</>;
  if (size === "title") return <span className="fc-tp-title">{toki}</span>;
  if (size === "extra") return <p>{toki}</p>;
  return (
    <div
      className="fc-tp-face fc-tp-word"
      data-size={size}
      data-long={longOf(toki)}
    >
      {toki}
    </div>
  );
}

/**
 * `sitelen-pona` (computed from its source when drawn): the nasin-nanpa
 * font's ligatures over the latin text, a proper name in its name box; in a
 * list of cards and in the ask thread's head, its glyphs at the host's size.
 */
export function SitelenPonaFace({
  source,
  size,
}: FieldFaceProps): ReactElement {
  declareNasinNanpa();
  const toki = tokiOf(source);
  const glyphs = sitelenPonaText(toki);
  switch (size) {
    case "inline":
    case "title":
      return <span className="fc-tp-chip-glyph">{glyphs}</span>;
    case "glyph":
      return <span className="fc-tp-glyph">{glyphs}</span>;
    case "extra":
      return <p className="fc-tp-chip-glyph">{glyphs}</p>;
    case "card":
    case "answer":
    case "chip":
      return (
        <div
          className="fc-tp-face fc-tp-sitelen-pona"
          data-size={size}
          data-long={longOf(toki)}
        >
          {glyphs}
        </div>
      );
  }
}

/**
 * `sitelen-sitelen` (made when the card is written): the picture the server
 * rendered, coloured by the theme. A card written where the renderer does
 * not run (the website's demo) has none: the round leaves it out of the
 * faces it offers, and says so should it be asked.
 */
export function SitelenSitelenFace({
  value,
  source,
  size,
}: FieldFaceProps): ReactElement {
  if (typeof value !== "string")
    return <Text tone="muted">No sitelen sitelen picture for this card.</Text>;
  return (
    <div
      className="fc-tp-face fc-tp-sitelen-sitelen"
      data-size={size}
      data-long={longOf(tokiOf(source))}
      // The renderer's SVG, made on the server from the pinned
      // sitelen-sitelen-renderer and stored with the card.
      dangerouslySetInnerHTML={{ __html: value }}
    />
  );
}
