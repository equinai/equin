import type { Projection } from "@plugins/apps/plugins/sonata/plugins/score/core";
import type { RollSpace } from "../roll-sign";

/** The loudness column's width, and the lanes wide enough to have one. */
const COLUMN = 76;
const COLUMN_FROM = 560;

/** The loudness column of a lane `width` wide, `null` when it has no room for one. */
export function rollColumn(width: number): RollSpace["column"] {
  return width >= COLUMN_FROM ? { x: width - COLUMN, width: COLUMN } : null;
}

/** The space the signs are laid in, of a roll's projection and its look. */
export function rollSpace(
  projection: Projection,
  { ink, ground }: Pick<RollSpace, "ink" | "ground">,
): RollSpace {
  const { beatToY, pitchToX, noteToRect, viewport } = projection;
  if (!beatToY || !pitchToX || !noteToRect)
    throw new Error("Sheet marks need a display with time and pitch");
  const [c, d] = [pitchToX(60), pitchToX(62)];
  if (c === null || d === null)
    throw new Error("Sheet marks need a keyboard with middle C");
  const { width } = viewport;
  return {
    width,
    keyWidth: d - c,
    beatToY,
    pitchToX,
    noteToRect,
    column: rollColumn(width),
    ink,
    ground,
  };
}
