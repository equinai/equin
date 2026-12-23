import type { ReactElement, ReactNode } from "react";
import type { FieldFaceProps } from "@plugins/apps/plugins/flashcards/plugins/decks/web";
import { KatexMath } from "@plugins/page/plugins/math/plugins/render/web";
import { WorldAtlas } from "@plugins/map/plugins/world-atlas/web";
import {
  countryMapType,
  FigureValueSchema,
  figureMarkup,
  figureProblem,
  ImageValueSchema,
  markedType,
  numberType,
  parseMarked,
  splitMath,
  textLookOf,
  textListType,
  textType,
  keyType,
} from "../../core";
import "./field-faces.css";

/** A formula (KaTeX), inline or on its own line. */
function Formula({
  tex,
  display,
}: {
  tex: string;
  display: boolean;
}): ReactElement {
  return <KatexMath expression={tex} display={display} className="fc-math" />;
}

/** Plain text with its formulas (`\( … \)`, `\[ … \]`) drawn. */
function WithMath({ text }: { text: string }): ReactNode {
  const split = splitMath(text);
  // The value passed the same split when it was written.
  if (!split.ok)
    throw new Error(
      `flashcards: a stored text's formulas do not pair: ${split.problem}`,
    );
  return split.segments.map((s, i) =>
    s.kind === "math" ? (
      <Formula key={i} tex={s.tex} display={s.display} />
    ) : (
      s.text
    ),
  );
}

/**
 * A plain text drawn at `size`, in its field's look — its formulas drawn
 * when its type allows them (`math`: `text` does, `text-list` does not).
 */
function textAt(
  text: string,
  math: boolean,
  { field, size }: FieldFaceProps,
  inExtra: () => ReactElement,
): ReactElement {
  const drawn = math ? <WithMath text={text} /> : text;
  switch (size) {
    case "extra":
      return inExtra();
    case "inline":
      return <span className="fc-text-inline">{drawn}</span>;
    case "title":
      return (
        <span className="fc-text-title" data-look={textLookOf(field.options)}>
          {drawn}
        </span>
      );
    case "glyph":
      return <>{drawn}</>;
    case "card":
    case "answer":
    case "chip":
      return (
        <div
          className="fc-text"
          data-look={textLookOf(field.options)}
          data-size={size}
        >
          {drawn}
        </div>
      );
  }
}

/** `text`: the string, in its look (a prompt or a word); in a fold, a paragraph. */
export function TextFace(props: FieldFaceProps): ReactElement {
  const text = textType.text(props.value);
  return textAt(text, true, props, () => (
    <p>
      <WithMath text={text} />
    </p>
  ));
}

/**
 * `text-list`: the items joined by "; " in its look; in a fold, after the
 * field's label, joined by " · " (the prototype's related terms).
 */
export function TextListFace(props: FieldFaceProps): ReactElement {
  const items = textListType.check(props.value);
  if (!items.ok)
    throw new Error(
      `flashcards: a stored text list is refused: ${items.problems.join("; ")}`,
    );
  const list = items.value as string[];
  return textAt(list.join("; "), false, props, () => (
    <p className="fc-list-extra">
      <span>{props.field.label}</span> {list.join(" · ")}
    </p>
  ));
}

function Marked({ text }: { text: string }): ReactNode {
  const parsed = parseMarked(text);
  // The value passed the same parse when it was written.
  if (!parsed.ok)
    throw new Error(
      `flashcards: a stored answer is not marked text: ${parsed.problem}`,
    );
  return parsed.runs.map((r, i) =>
    r.kind === "br" ? (
      <br key={i} />
    ) : r.kind === "math" ? (
      <Formula
        key={i}
        // KaTeX draws in its own fonts: bold is asked of TeX, not of CSS.
        tex={r.bold ? `\\boldsymbol{${r.tex}}` : r.tex}
        display={r.display}
      />
    ) : r.bold ? (
      <b key={i}>{r.text}</b>
    ) : (
      r.text
    ),
  );
}

/**
 * `marked`: the answer as a line or bullets — bold and line breaks drawn
 * from parsed runs, never as HTML.
 */
export function MarkedFace({ value, size }: FieldFaceProps): ReactElement {
  if (size === "inline" || size === "title" || size === "glyph")
    return <span className="fc-text-inline">{markedType.text(value)}</span>;
  if (size === "extra") return <p>{markedType.text(value)}</p>;
  if (typeof value === "string")
    return (
      <div className="fc-marked-a" data-size={size}>
        <Marked text={value} />
      </div>
    );
  if (!Array.isArray(value))
    throw new Error(
      "flashcards: a stored marked answer is neither a line nor bullets",
    );
  return (
    <ul className="fc-marked-bullets" data-size={size}>
      {value.map((b, i) => (
        <li key={i}>
          <Marked text={String(b)} />
        </li>
      ))}
    </ul>
  );
}

/** `figure`: an allow-listed SVG of shapes and text, coloured by the theme. */
export function FigureFace({ value, size }: FieldFaceProps): ReactElement {
  const figure = FigureValueSchema.parse(value);
  if (size === "inline" || size === "title" || size === "glyph")
    return <>{figure.alt}</>;
  // Checked on write; checked again here because it is drawn as markup.
  const problem = figureProblem(figure.svg);
  if (problem !== null)
    throw new Error(`flashcards: a stored figure is refused: ${problem}`);
  return (
    <div
      className="fc-figure"
      data-size={size}
      role="img"
      aria-label={figure.alt}
      // An allow-listed SVG of shapes and text (figure.ts), never a script or a link.
      dangerouslySetInnerHTML={{ __html: figureMarkup(figure.svg) }}
    />
  );
}

/**
 * `image`: any SVG, drawn as an <img> of a data URL — isolated from the page
 * (no script runs, its ids and styles stay its own), in its own colours.
 */
export function ImageFace({ value, size }: FieldFaceProps): ReactElement {
  const image = ImageValueSchema.parse(value);
  return (
    <img
      className="fc-image"
      data-size={size}
      alt={image.alt}
      src={`data:image/svg+xml;charset=utf-8,${encodeURIComponent(image.svg)}`}
    />
  );
}

/** `country-map`: the country on a map to move and zoom; its name where there is no room for one. */
export function CountryMapFace({ value, size }: FieldFaceProps): ReactElement {
  const country = countryMapType.text(value);
  if (
    size === "inline" ||
    size === "title" ||
    size === "glyph" ||
    size === "chip"
  )
    return <span className="fc-text-inline">{country}</span>;
  return (
    <div className="fc-country-map">
      <WorldAtlas country={country} />
    </div>
  );
}

/** `key` and `number`: kept with the card, never drawn on it — as text where a host asks. */
export function KeyFace({ value }: FieldFaceProps): ReactElement {
  return <span className="fc-text-inline">{keyType.text(value)}</span>;
}

export function NumberFace({ value }: FieldFaceProps): ReactElement {
  return <span className="fc-text-inline">{numberType.text(value)}</span>;
}
