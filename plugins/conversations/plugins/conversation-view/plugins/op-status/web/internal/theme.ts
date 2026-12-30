import { both, defineSubTheme } from "@plugins/ui/plugins/theme-engine/core";
import { colorPaletteGroup } from "@plugins/ui/plugins/tokens/plugins/color-palette/core";
import { dataViewGroup } from "@plugins/ui/plugins/tokens/plugins/data-view/core";
import { densityGroup } from "@plugins/ui/plugins/tokens/plugins/density/core";
import { surfacePartsGroup } from "@plugins/ui/plugins/tokens/plugins/surface-parts/core";

/** `pct`% of the surrounding theme's text colour, laid over what is under it. */
const ink = (pct: number) =>
  `color-mix(in oklab, var(--foreground) ${pct}%, transparent)`;

/**
 * The activity panel's look (prototype proto-1798020343-95lt6f, `hourglass`):
 * dense 28px rows whose hover and own tints are rounded, their groups told by a
 * mark in the margin of the first row and the room above it, no band, no rule.
 * Colour is kept for what runs (`info`) and what is late (`warning`);
 * everything else is an ink.
 *
 * It states the layout and how far each tone stands off the card, never a
 * colour: every tone is a share of the surrounding theme's own text, card or
 * status colour, so the panel follows whichever theme the app wears.
 *
 * Worn by the panel alone; its tooltips and the list's menus leave it.
 */

/** A text ink: opaque, so it reads the same on a tint as on the card. */
const textInk = (pct: number) =>
  `color-mix(in oklab, var(--foreground) ${pct}%, var(--card))`;

// The two steps under a title: a time, then what waits. Both are shares of
// one ink: a theme's own faint one is for hints, too light for words that must
// be read.
const INKS = {
  mutedForeground: textInk(76),
  faintForeground: textInk(66),
};

const LIST = {
  softRowHoverFill: ink(5),
  // The conversation's own row.
  softRowSelectedFill: ink(8),
  // The line of a folded group, and of the background: as quiet as a row.
  groupHeaderFill: "transparent",
  groupHeaderStyle: "caption",
  groupChevronReveal: "always",
  groupCount: "shown",
  groupHeaderRadius: "7px",
  groupHeaderPadX: "0.5rem",
  groupHeaderPadTop: "0.3125rem",
  groupHeaderPadBottom: "0.3125rem",
  groupHeaderGap: "6px",
  groupHeaderSpaceBelow: "0px",
  groupGap: "9px",
  groupLabelRole: "caption",
  groupLabelEmphasis: "normal",
  groupLabelInk: "var(--faint-foreground)",
  groupCountRole: "caption",
  groupCountEmphasis: "normal",
  groupCountInk: "var(--faint-foreground)",
  // The rows: titles a step above their times.
  cellRole: "label",
  cellEmphasis: "normal",
  cellNumericRole: "caption",
  cellNumericEmphasis: "normal",
  softRowH: "1.75rem",
  softRowPad: "0.25rem 0.5rem",
  softRowPadEnd: "0.5rem",
  softRowRadius: "7px",
  softGroupMargin: "2rem",
  softColGap: "0.75rem",
  softRuleOpacity: "0",
  // No frame of its own: the room around the rows, clear of the card's edge.
  softFrameBorderWidth: "0px",
  softFramePad: "7px 6px",
} as const;

export const opStatusTheme = defineSubTheme({
  id: "op-status",
  label: "Activity panel",
  fragments: [
    colorPaletteGroup.fragment(both(INKS)),
    // The groups' marks: 16px, whatever the app's small controls draw.
    densityGroup.fragment(both({ controlIconSm: "1rem" })),
    surfacePartsGroup.fragment(
      both({
        // The list pays its own inset (`softFramePad`).
        partCardPadX: "0px",
        // The corners of the prompt box it stands on.
        partCardRadius: "var(--radius-card)",
      }),
    ),
    dataViewGroup.fragment(both(LIST)),
  ],
});
