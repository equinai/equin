import { typeVar } from "@plugins/primitives/plugins/css/plugins/text/core";
import { both, defineSubTheme } from "@plugins/ui/plugins/theme-engine/core";
import { colorPaletteGroup } from "@plugins/ui/plugins/tokens/plugins/color-palette/core";
import { dataViewGroup } from "@plugins/ui/plugins/tokens/plugins/data-view/core";
import { surfacePartsGroup } from "@plugins/ui/plugins/tokens/plugins/surface-parts/core";

/** `pct`% of the surrounding theme's text colour, laid over what is under it. */
const ink = (pct: number) =>
  `color-mix(in oklab, var(--foreground) ${pct}%, transparent)`;

/**
 * The activity panel's look (prototype proto-1797892842-vh43nt, direction
 * `board`): a card whose rows run edge to edge under full-width heading bands,
 * so its three groups read apart at a glance. Colour is kept for what runs
 * (`info`) and what is late (`warning`); everything else is an ink.
 *
 * It states the board's layout and how far each tone stands off the card, never
 * a colour: every tone is a share of the surrounding theme's own text, card or
 * status colour, so the panel follows whichever theme the app wears. A share
 * rather than the theme's `muted` / `secondary` fills, which a theme may paint
 * in its card's own tone (the band would vanish) or in a full colour.
 *
 * Worn by the panel alone; its tooltips and the list's menus leave it.
 */
const TONES = {
  light: { muted: 68, faint: 58, band: 5, hover: 2.5, own: 8 },
  dark: { muted: 87, faint: 73, band: 9, hover: 4, own: 10 },
};

/** What a 32px band leaves above and under its label, whatever the theme's type. */
const BAND_PAD_Y = `calc((2rem - ${typeVar("line-height-label")}) / 2)`;

type Tones = (typeof TONES)["light"];

/** A text ink: opaque, so it reads the same on a band as on the card. */
const textInk = (pct: number) =>
  `color-mix(in oklab, var(--foreground) ${pct}%, var(--card))`;

// The two steps under the text: the titles and what runs, then the times and
// what waits. Both are shares of one ink, so a time never outranks its title: a
// theme's own muted and faint inks may stand close, and its faint one is for
// hints, too light for words that must be read.
const palette = (t: Tones) => ({
  mutedForeground: textInk(t.muted),
  faintForeground: textInk(t.faint),
});

const list = (t: Tones) =>
  ({
    groupHeaderFill: ink(t.band),
    softRowHoverFill: ink(t.hover),
    // The conversation's own row: a light tint, nothing more.
    softRowSelectedFill: `color-mix(in oklab, var(--info) ${t.own}%, transparent)`,
    // An app's own list headings may be ruled, or keep their chevrons on show.
    groupHeaderStyle: "caption",
    groupChevronReveal: "hover",
    groupCount: "shown",
    // The heading bands: 32px tall, square, edge to edge, the label in the
    // main ink and its count in the second.
    groupHeaderRadius: "0px",
    groupHeaderPadX: "1rem",
    groupHeaderPadTop: BAND_PAD_Y,
    groupHeaderPadBottom: BAND_PAD_Y,
    groupHeaderGap: "7px",
    groupHeaderSpaceBelow: "0.375rem",
    groupGap: "0.375rem",
    groupLabelRole: "label",
    groupLabelEmphasis: "semibold",
    groupLabelInk: "var(--foreground)",
    groupCountRole: "label",
    groupCountEmphasis: "normal",
    groupCountInk: "var(--muted-foreground)",
    // The rows: 32px, no rule between them, no corners.
    cellRole: "label",
    cellEmphasis: "normal",
    cellNumericRole: "label",
    cellNumericEmphasis: "normal",
    softRowH: "2rem",
    softRowPad: "0.375rem 1rem",
    softRowPadEnd: "1rem",
    softRowRadius: "0px",
    softColGap: "1rem",
    softRuleOpacity: "0",
    // No frame of its own; the room under the last group.
    softFrameBorderWidth: "0px",
    softFramePad: "0px 0px 0.375rem",
  }) as const;

export const opStatusTheme = defineSubTheme({
  id: "op-status",
  label: "Activity panel",
  fragments: [
    colorPaletteGroup.fragment({
      light: palette(TONES.light),
      dark: palette(TONES.dark),
    }),
    surfacePartsGroup.fragment(
      both({
        // The rows and bands run edge to edge.
        partCardPadX: "0px",
        // The corners of the prompt box it stands on.
        partCardRadius: "var(--radius-card)",
      }),
    ),
    dataViewGroup.fragment({
      light: list(TONES.light),
      dark: list(TONES.dark),
    }),
  ],
});
