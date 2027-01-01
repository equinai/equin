import { defineTokenGroup } from "@plugins/ui/plugins/theme-engine/core";

/**
 * The look of a heatmap (chart-kit `Heatmap`): its cells' height, corners
 * and the gap between them, the fill of an empty cell and of the fewest
 * counted (a count is drawn between that one and the one-series chart colour,
 * `chart-1`, in proportion), the space above the legend and the width of the
 * row heads' column. The cells' colour stays the chart palette's: this group
 * holds no data colour.
 */
export const heatmapGroup = defineTokenGroup("heatmap", {
  heatCellH: {
    default: "var(--control-height-xs)",
    label: "Cell height",
  },
  heatCellRadius: { default: "var(--radius-sm)", label: "Cell radius" },
  // Between two cells, on both axes (the rows too).
  heatCellGap: { default: "var(--space-2xs)", label: "Cell gap" },
  // An empty cell.
  heatEmpty: { default: "var(--muted)", label: "Empty cell fill" },
  // The fewest counted: a step off the empty cell, so a count of one never
  // reads as none. The same step in both schemes (ΔE OK ≈ 0.065 in Jukebox's
  // amber): a tint shows less on a light fill, so light takes more of it.
  heatLow: {
    default: "color-mix(in srgb, var(--chart-1) 18%, var(--heat-empty))",
    darkDefault: "color-mix(in srgb, var(--chart-1) 10%, var(--heat-empty))",
    label: "Fewest fill",
  },
  // Between the last row and the legend.
  heatLegendGap: { default: "var(--space-sm)", label: "Legend gap" },
  heatLabelW: { default: "9rem", label: "Row head width" },
});

export type HeatmapTokenValues = {
  [K in keyof typeof heatmapGroup.schema]: string;
};
