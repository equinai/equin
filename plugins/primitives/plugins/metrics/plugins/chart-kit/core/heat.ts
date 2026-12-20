import { ONE_SERIES } from "./layout";

/** The fill of an empty heatmap cell (heatmap token group's `heatEmpty`). */
export const HEAT_EMPTY = "var(--heat-empty)";

/**
 * A heatmap count's shade: the one-series chart colour (`--chart-1`, as every
 * single-series chart) mixed into the empty cell's fill, more for more.
 * Square-root scaled, so a row's quiet columns still read against its one
 * busy one; a zero (or a map with nothing in it) is the empty fill.
 */
export function heatShade(count: number, max: number): string {
  if (count < 0 || max < 0) {
    throw new Error(
      `heatShade: a count is never negative (${count} of ${max})`,
    );
  }
  if (count === 0 || max === 0) return HEAT_EMPTY;
  if (count > max) {
    throw new Error(`heatShade: ${count} is over the map's max ${max}`);
  }
  const pct = Math.round(18 + 82 * Math.sqrt(count / max));
  return `color-mix(in oklab, ${ONE_SERIES} ${pct}%, ${HEAT_EMPTY})`;
}

/** The counts a heatmap's legend shows, fewest to most (each at least 1). */
export function heatLegendSteps(max: number): number[] {
  return [1, max / 8, max / 3, max].map((v) => Math.max(1, v));
}
