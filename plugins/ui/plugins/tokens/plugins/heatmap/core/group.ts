import { defineTokenGroup } from "@plugins/ui/plugins/theme-engine/core";

/**
 * The look of a heatmap (chart-kit `Heatmap`): its cells' height, corners
 * and the gap between them, the fill of an empty cell (a cell holding a count
 * mixes the one-series chart colour, `chart-1`, into it — more for more) and
 * the width of the row heads' column. The cells' colour stays the chart
 * palette's: this group holds no data colour.
 *
 * **Every default is what a heatmap drew before it had a part of its own**
 * (Jukebox's Explore, whose cells were compact buttons): a compact control's
 * height, the small radius, the `2xs` gap, the muted fill and a 9rem head
 * column. A theme that leaves the group out changes nothing.
 */
export const heatmapGroup = defineTokenGroup("heatmap", {
  heatCellH: {
    default: "var(--control-height-xs)",
    label: "Cell height",
  },
  heatCellRadius: { default: "var(--radius-sm)", label: "Cell radius" },
  // Between two cells, on both axes (the rows too).
  heatCellGap: { default: "var(--space-2xs)", label: "Cell gap" },
  // An empty cell, and what a count's colour is mixed into.
  heatEmpty: { default: "var(--muted)", label: "Empty cell fill" },
  heatLabelW: { default: "9rem", label: "Row head width" },
});

export type HeatmapTokenValues = {
  [K in keyof typeof heatmapGroup.schema]: string;
};
