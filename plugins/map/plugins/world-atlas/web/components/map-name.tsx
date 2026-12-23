import type { ReactElement, ReactNode } from "react";
import type { Anchor } from "../internal/labels";

/**
 * A country's name on the map, outlined as a map outlines its labels. What
 * stands beside or under it hangs off it, so the name is in one place with
 * and without them: a click adds them and moves nothing.
 */
export function MapName({
  name,
  x,
  y,
  anchor,
  beside,
  under,
}: {
  name: string;
  x: number;
  /** The name's middle line. */
  y: number;
  anchor: Anchor;
  beside?: ReactNode;
  under?: ReactNode;
}): ReactElement {
  return (
    <div className="wa-name" data-anchor={anchor} style={{ left: x, top: y }}>
      {name}
      {beside === undefined ? null : (
        <span className="wa-beside">{beside}</span>
      )}
      {under === undefined ? null : <span className="wa-under">{under}</span>}
    </div>
  );
}
