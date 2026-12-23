import { z } from "zod";
import { defineFieldType } from "@plugins/apps/plugins/flashcards/plugins/decks/core";
import { cappedList } from "@plugins/packages/plugins/list-bound/core";
import { isAtlasCountry } from "@plugins/map/plugins/world-atlas/core";
import { figureProblem } from "./figure";
import { markedPlainText, parseMarked } from "./marked";
import { splitMath } from "./math";

/** The most items a text list holds (a card's meanings, its related terms, its tags). */
export const TEXT_LIST_MAX = 20;
/** The most bullets a marked answer lists. */
export const BULLETS_MAX = 8;
/** The largest image an `image` field holds (a flag's SVG is a few KB). */
export const IMAGE_BYTES_MAX = 200_000;

const normalize = (s: string) => s.trim().replace(/[ \t]+/g, " ");

/** Plain text, trimmed, runs of spaces made one. */
export const plainText = (max: number) =>
  z.string().transform(normalize).pipe(z.string().min(1).max(max));

/** Plain text that may hold formulas (`math.ts`): `\( … \)` or `\[ … \]`. */
const textWithMath = (max: number) =>
  plainText(max).superRefine((s, ctx) => {
    const split = splitMath(s);
    if (!split.ok) ctx.addIssue({ code: "custom", message: split.problem });
  });

/** How an agent writes a formula, said once for every type that draws them. */
const MATH_HELP =
  "Formulas are LaTeX: `\\\\( … \\\\)` inline, `\\\\[ … \\\\]` on their own line (never `$…$` — a $ is money); inside them write TeX as is.";

/** Marked text (`marked.ts`): bold, line breaks, the five entities and formulas. */
const markedText = (max: number) =>
  plainText(max).superRefine((s, ctx) => {
    const parsed = parseMarked(s);
    if (!parsed.ok) ctx.addIssue({ code: "custom", message: parsed.problem });
  });

const plainOfMarked = (s: string) => {
  const parsed = parseMarked(s);
  if (!parsed.ok)
    throw new Error(
      `flashcards: a stored value is not marked text: ${parsed.problem}`,
    );
  return markedPlainText(parsed.runs);
};

/**
 * The looks a text field is drawn in (its field's `options.look`):
 * `prompt` — a question or a meaning, the card's serif (the default);
 * `word` — a word to say, larger and in italics.
 */
export const TEXT_LOOKS = ["prompt", "word"] as const;
export type TextLook = (typeof TEXT_LOOKS)[number];

/** The look a field's options name (`prompt` when they name none). */
export function textLookOf(
  options: Record<string, unknown> | undefined,
): TextLook {
  const look = options?.["look"];
  return look === "word" ? "word" : "prompt";
}

/** Plain text, formulas allowed: a question, a meaning, a note. */
export const textType = defineFieldType<string>({
  id: "text",
  label: "Text",
  value: textWithMath(4000),
  help: `a string of plain text (up to 4000 characters; no markup). Its field's \`options.look\` draws it as a "prompt" (a question, a meaning — the default) or a "word" (larger, in italics). ${MATH_HELP}`,
  text: (v) => v,
});

/** A few texts shown together: meanings, related terms, tags. */
export const textListType = defineFieldType<string[]>({
  id: "text-list",
  label: "Text list",
  value: cappedList(plainText(1000), { max: TEXT_LIST_MAX })
    .min(1, "at least one item")
    .refine((m) => new Set(m).size === m.length, "an item is listed twice"),
  help: `a list of 1 to ${TEXT_LIST_MAX} plain strings, shown together (joined by "; "; in a fold, after the field's label, by " · "). \`options.look\` as for text.`,
  text: (v) => v.join("; "),
});

/** An answer: one marked line, or 2 to 8 marked bullets. */
export const markedType = defineFieldType<string | string[]>({
  id: "marked",
  label: "Marked answer",
  value: z.union([
    markedText(2000),
    cappedList(markedText(1000), { max: BULLETS_MAX }).min(
      2,
      "a list answer has at least two bullets (else write it as one line)",
    ),
  ]),
  help: `one line, or 2 to ${BULLETS_MAX} bullets; only <b>…</b>, <br> and &lt; &gt; &amp; &quot; &#39; are markup — write a literal < as &lt; (not inside a formula). ${MATH_HELP} E.g. \`["<b>Precision</b> = \\\\(\\\\frac{TP}{TP + FP}\\\\)", "<b>Recall</b> = \\\\(\\\\frac{TP}{TP + FN}\\\\)"]\`.`,
  text: (v) =>
    typeof v === "string" ? plainOfMarked(v) : v.map(plainOfMarked).join("; "),
});

/** One SVG of shapes and text coloured by the theme (`figure.ts`). */
export const FigureValueSchema = z.object({
  svg: z
    .string()
    .trim()
    .max(20_000)
    .superRefine((s, ctx) => {
      const problem = figureProblem(s);
      if (problem !== null) ctx.addIssue({ code: "custom", message: problem });
    }),
  /** What the figure shows, in words (its accessible name). */
  alt: plainText(500),
});
export type FigureValue = z.infer<typeof FigureValueSchema>;

export const figureType = defineFieldType<FigureValue>({
  id: "figure",
  label: "Figure",
  value: FigureValueSchema,
  help: '`{ "svg", "alt" }` — one inline <svg> of shapes and text coloured by var(--ink|--muted|--line|--fill|--far|--accent|--surface|--good|--bad), or fixed colours where the thing drawn has its own; no scripts, links or url(). `alt` says what it shows.',
  text: (v) => v.alt,
});

/** Any SVG, drawn as an image (isolated: its ids, styles and colours stay its own). */
export const ImageValueSchema = z.object({
  svg: z
    .string()
    .trim()
    .max(IMAGE_BYTES_MAX)
    .refine(
      (s) => /^<svg[\s>]/.test(s) && s.endsWith("</svg>"),
      "an image is one <svg>…</svg> document",
    ),
  alt: plainText(500),
});
export type ImageValue = z.infer<typeof ImageValueSchema>;

export const imageType = defineFieldType<ImageValue>({
  id: "image",
  label: "Image",
  value: ImageValueSchema,
  help: `\`{ "svg", "alt" }\` — any SVG document (up to ${IMAGE_BYTES_MAX / 1000} KB), drawn as an image in its own colours (a flag); \`alt\` says what it shows.`,
  text: (v) => v.alt,
});

/** A country on the world map (`map/world-atlas`), by its name there. */
export const countryMapType = defineFieldType<string>({
  id: "country-map",
  label: "Country map",
  value: plainText(100).refine(
    isAtlasCountry,
    'not a country the map draws: write its everyday English name ("Czechia", "DR Congo", "Côte d\'Ivoire")',
  ),
  help: "a string: a country or territory's everyday English name (`Austria`, `Czechia`, `DR Congo`, `Timor-Leste`). Drawn as a globe and a close-up with that country highlighted, which the user drags and zooms, and which names every country under the pointer. Put it in a fold when the country is what the card asks.",
  text: (v) => v,
});

/** A card's stable id in its source (what an import matches it by). Never drawn. */
export const keyType = defineFieldType<string>({
  id: "key",
  label: "Key",
  value: plainText(200),
  help: "a string: the card's stable id in its source file (what a re-import matches it by).",
  text: (v) => v,
});

/** A whole number (a difficulty, a rank). */
export const numberType = defineFieldType<number>({
  id: "number",
  label: "Number",
  value: z.number().int().min(-1_000_000_000).max(1_000_000_000),
  help: "a whole number.",
  text: (v) => String(v),
});

/** Every generic field type, for the web and server registrations. */
export const GENERIC_FIELD_TYPES = [
  textType,
  textListType,
  markedType,
  figureType,
  imageType,
  countryMapType,
  keyType,
  numberType,
] as const;
