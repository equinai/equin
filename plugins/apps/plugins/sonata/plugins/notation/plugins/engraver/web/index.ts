import type { PluginDefinition } from "@plugins/framework/plugins/web-sdk/core";

export { SheetGlyphs, SheetInk } from "./components/sheet-ink";
export type { SheetRequest } from "./internal/sheet-engraver";
export { useSheet, type SheetState } from "./internal/use-sheet";

export default {
  description:
    "Sheet music engraving for Sonata: useSheet(printed, request) engraves a song's PrintedScore (MusicXML) with Verovio in a web worker, at the request's line width and without its hidden staves, and answers a typed Sheet — systems with their staves, clefs, keys, bars and placed notes, and the SVG markup SheetInk draws. core holds the model, reading a staff at a point (staffSpot) and linkScore, which joins every printed note to the Score note it is on each pass.",
  contributions: [],
} satisfies PluginDefinition;
