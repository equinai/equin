import { ONE_SERIES } from "./layout";

/** The fill of an empty heatmap cell (heatmap token group's `heatEmpty`). */
export const HEAT_EMPTY = "var(--heat-empty)";

/** The fill the fewest counted start from (the group's `heatLow`). */
export const HEAT_LOW = "var(--heat-low)";

/**
 * A heatmap count's shade: from the fewest's fill (`--heat-low`, a step off
 * the empty one) to the one-series chart colour (`--chart-1`, as every
 * single-series chart), in proportion to the count. A zero (or a map with
 * nothing in it) is the empty fill, so one of many still differs from none.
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
  const pct = Math.round((100 * count) / max);
  return `color-mix(in srgb, ${ONE_SERIES} ${pct}%, ${HEAT_LOW})`;
}

/** The counts a heatmap's legend shows, fewest to most (each at least 1). */
export function heatLegendSteps(max: number): number[] {
  return [1, max / 8, max / 3, max].map((v) => Math.max(1, v));
}
