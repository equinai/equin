import type { PluginDefinition } from "@plugins/framework/plugins/web-sdk/core";
import { Flashcards } from "@plugins/apps/plugins/flashcards/plugins/decks/web";
import {
  countryMapType,
  figureType,
  imageType,
  keyType,
  markedType,
  numberType,
  textListType,
  textType,
} from "../core";
import {
  CountryMapFace,
  FigureFace,
  ImageFace,
  KeyFace,
  MarkedFace,
  NumberFace,
  TextFace,
  TextListFace,
} from "./components/field-faces";

export { TextListFace } from "./components/field-faces";

export default {
  description:
    'The generic Flashcards field types, web half: text (its LaTeX formulas drawn by KaTeX) and text-list (a prompt — the card\'s serif — or a word, larger in italics; a list joined by "; ", in a fold after its label), marked (an answer as a line or bullets, bold, line breaks and formulas drawn from parsed runs, never as HTML), figure (an allow-listed inline SVG coloured by the theme, smaller on the card than under the answer), image (any SVG as an <img> of a data URL: isolated, in its own colours — a flag), country-map (a country on a map of the world to drag and zoom, each country named under the pointer), key and number (never drawn on a card).',
  contributions: [
    Flashcards.FieldType({
      match: textType.id,
      type: textType,
      component: TextFace,
    }),
    Flashcards.FieldType({
      match: textListType.id,
      type: textListType,
      component: TextListFace,
    }),
    Flashcards.FieldType({
      match: markedType.id,
      type: markedType,
      component: MarkedFace,
    }),
    Flashcards.FieldType({
      match: figureType.id,
      type: figureType,
      component: FigureFace,
    }),
    Flashcards.FieldType({
      match: imageType.id,
      type: imageType,
      component: ImageFace,
    }),
    Flashcards.FieldType({
      match: countryMapType.id,
      type: countryMapType,
      component: CountryMapFace,
    }),
    Flashcards.FieldType({
      match: keyType.id,
      type: keyType,
      component: KeyFace,
    }),
    Flashcards.FieldType({
      match: numberType.id,
      type: numberType,
      component: NumberFace,
    }),
  ],
} satisfies PluginDefinition;
