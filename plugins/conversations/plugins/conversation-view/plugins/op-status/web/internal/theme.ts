import { defineSubTheme } from "@plugins/ui/plugins/theme-engine/core";
import { colorPaletteGroup } from "@plugins/ui/plugins/tokens/plugins/color-palette/core";
import { dataViewGroup } from "@plugins/ui/plugins/tokens/plugins/data-view/core";
import { surfacePartsGroup } from "@plugins/ui/plugins/tokens/plugins/surface-parts/core";

/**
 * The activity panel's look (prototype proto-1797892842-vh43nt, direction
 * `board`): a neutral card whose rows run edge to edge under full-width heading
 * bands, so its three groups read apart at a glance. Colour is kept for what
 * runs (`info`) and what is late (`warning`); everything else is an ink.
 *
 * Worn by the panel alone; its tooltips and the list's menus leave it.
 */
const DARK = {
  panel: "oklch(0.2004 0.0062 271.1)",
  edge: "oklch(0.2891 0.0095 268.3)",
  hover: "oklch(0.2256 0.0066 258.4)",
  band: "oklch(0.2594 0.0104 260.7)",
  ink: "oklch(0.9554 0.0013 286.4)",
  ink2: "oklch(0.7184 0.0107 267.3)",
  ink3: "oklch(0.5825 0.0145 266.6)",
  /** A segment not reached. */
  off: "oklch(0.2962 0.01 260.7)",
  /** A segment behind it. */
  done: "oklch(0.5099 0.0151 266.6)",
  /** The outline of a segment that waits. */
  hold: "oklch(0.795 0.0104 267.3)",
  go: "oklch(0.6952 0.1608 258.6)",
  slow: "oklch(0.7861 0.1373 71.1)",
  /** The conversation's own row. */
  own: "oklch(0.6952 0.1608 258.6 / 0.09)",
};

const LIGHT: typeof DARK = {
  panel: "oklch(1 0 0)",
  edge: "oklch(0.9155 0.0013 106.4)",
  hover: "oklch(0.9791 0 0)",
  band: "oklch(0.9577 0.0017 247.8)",
  ink: "oklch(0.2088 0.0042 264.5)",
  ink2: "oklch(0.4883 0.0137 264.4)",
  ink3: "oklch(0.5716 0.0118 261.8)",
  off: "oklch(0.9278 0.0029 264.5)",
  done: "oklch(0.7466 0.011 261.8)",
  hold: "oklch(0.4883 0.0137 264.4)",
  go: "oklch(0.5689 0.1962 260.8)",
  slow: "oklch(0.6061 0.1357 65.3)",
  own: "oklch(0.5689 0.1962 260.8 / 0.07)",
};

// The segments' three greys sit on the palette's quiet slots, which nothing
// else in the panel draws with: `secondary` not reached, `subtleForeground`
// done, `secondaryForeground` waiting.
const palette = (c: typeof DARK) => ({
  card: c.panel,
  cardForeground: c.ink,
  foreground: c.ink,
  mutedForeground: c.ink2,
  faintForeground: c.ink3,
  border: c.edge,
  ring: c.go,
  info: c.go,
  warning: c.slow,
  secondary: c.off,
  secondaryForeground: c.hold,
  subtleForeground: c.done,
});

const list = (c: typeof DARK) =>
  ({
    groupHeaderFill: c.band,
    softRowHoverFill: c.hover,
    softRowSelectedFill: c.own,
    // The heading bands: 32px tall, square, edge to edge, the label in the
    // main ink and its count in the second.
    groupHeaderRadius: "0px",
    groupHeaderPadX: "1rem",
    groupHeaderPadY: "0.43125rem",
    groupHeaderGap: "7px",
    groupHeaderSpaceBelow: "0.375rem",
    groupGap: "0.375rem",
    groupLabelRole: "label",
    groupLabelEmphasis: "semibold",
    groupLabelInk: "var(--foreground)",
    groupCountRole: "body",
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
    colorPaletteGroup.fragment({ light: palette(LIGHT), dark: palette(DARK) }),
    surfacePartsGroup.fragment({
      light: {
        partCardFill: "var(--card)",
        partCardBorder: "var(--border)",
        partCardPadX: "0px",
        partCardRadius: "0.75rem",
        partCardShadow:
          "0 1px 2px oklch(0.2088 0.0042 264.5 / 0.04), 0 10px 28px oklch(0.2088 0.0042 264.5 / 0.05)",
      },
      dark: {
        partCardFill: "var(--card)",
        partCardBorder: "var(--border)",
        partCardPadX: "0px",
        partCardRadius: "0.75rem",
        partCardShadow:
          "inset 0 1px 0 oklch(1 0 0 / 0.03), 0 16px 40px oklch(0 0 0 / 0.4)",
      },
    }),
    dataViewGroup.fragment({ light: list(LIGHT), dark: list(DARK) }),
  ],
});
