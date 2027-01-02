import type { RollSpace } from "../roll-sign";

/**
 * The look's ink with a rim of its ground, for a sign or words: read over the
 * notes and the rules they cross, without a background.
 */
export const rimmedInk = ({ ink, ground }: Pick<RollSpace, "ink" | "ground">) =>
  ({
    fill: ink,
    stroke: ground,
    strokeWidth: 4,
    strokeLinejoin: "round",
    paintOrder: "stroke",
  }) as const;
