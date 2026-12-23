import { geoDistance } from "d3-geo";
import type { Capital } from "../../shared/capital";
import { projectionOf, type AtlasCamera, type BoxSize } from "./camera";

/** Which end of a label is at its x. */
export type Anchor = "start" | "middle" | "end";

export interface PlacedLabels {
  /** The name's middle line, by its anchor; null once its place left the view. */
  readonly name: { x: number; y: number; anchor: Anchor } | null;
  /** The capital's dot and where its name starts or ends; null out of view. */
  readonly capital: {
    x: number;
    y: number;
    textX: number;
    anchor: "start" | "end";
  } | null;
}

/** A name's middle line above the pointer, or the place clicked, px. */
const NAME_ABOVE = 18;
/** Nearer the top than this, it goes under the pointer. */
const NAME_ROOM = 30;
const NAME_BELOW = 26;
/** A name (its flag beside it) and a capital this far apart, up and down, are clear of each other. */
const CLEAR = 20;
/** Room from the view's top to a name's middle. */
const EDGE = 16;
/** From the dot's middle to its name. */
const DOT_GAP = 9;
/** Generous widths, so labels are placed without being measured. */
const FLAG_WIDTH = 64;
const LETTER_WIDTH = 9;

/** Where the name of a place at `y` goes: the same hovered and clicked. */
export const nameY = (y: number): number =>
  y < NAME_ROOM ? y + NAME_BELOW : y - NAME_ABOVE;

/** A label starts at its place near the left edge and ends at it near the right one. */
export function anchorAt(x: number, width: number): Anchor {
  const across = x / width;
  return across < 1 / 3 ? "start" : across > 2 / 3 ? "end" : "middle";
}

const span = (x: number, width: number, anchor: Anchor): [number, number] =>
  anchor === "start"
    ? [x, x + width]
    : anchor === "end"
      ? [x - width, x]
      : [x - width / 2, x + width / 2];

/** Where a clicked country's name and its capital go, clear of each other. */
export function placeLabels({
  name,
  at,
  capital,
  camera,
  size,
  covered,
}: {
  readonly name: string;
  readonly at: readonly [number, number];
  readonly capital: Capital | null;
  readonly camera: AtlasCamera;
  readonly size: BoxSize;
  /** The corner something else covers, px from the bottom left. */
  readonly covered: BoxSize;
}): PlacedLabels {
  const projection = projectionOf(camera, size);
  const inView = (place: readonly [number, number]) => {
    // The projection answers for the globe's far side too.
    if (geoDistance([...place], [...camera.centre]) > Math.PI / 2) return null;
    const p = projection([...place]);
    if (p === null) return null;
    const [x, y] = p;
    return x < 0 || y < 0 || x > size.width || y > size.height
      ? null
      : { x, y };
  };

  const dot = capital === null ? null : inView(capital.at);
  const hidden =
    dot === null ||
    (dot.x < covered.width && dot.y > size.height - covered.height);
  const clicked = inView(at);
  const nameAnchor = clicked === null ? null : anchorAt(clicked.x, size.width);
  const named =
    clicked === null || nameAnchor === null
      ? null
      : { x: clicked.x, y: nameY(clicked.y), anchor: nameAnchor };
  if (hidden || capital === null) return { name: named, capital: null };

  const besideDot = (anchor: "start" | "end") => ({
    ...dot,
    anchor,
    textX: dot.x + (anchor === "start" ? DOT_GAP : -DOT_GAP),
  });
  const right = besideDot("start");
  const left = besideDot("end");
  const [first, second] =
    dot.x > (size.width * 2) / 3 ? [left, right] : [right, left];
  if (named === null) return { name: null, capital: first };

  // The name keeps the place it was hovered at whenever the capital can be
  // written clear of it.
  const width = name.length * LETTER_WIDTH;
  const [n0, n1] = span(named.x, width, named.anchor);
  // The flag hangs off the name's outer side.
  const [a0, a1] =
    named.anchor === "start" ? [n0, n1 + FLAG_WIDTH] : [n0 - FLAG_WIDTH, n1];
  const clear = (c: typeof first) => {
    if (Math.abs(named.y - c.y) >= CLEAR) return true;
    const reach = DOT_GAP + capital.name.length * LETTER_WIDTH;
    const [b0, b1] =
      c.anchor === "start"
        ? [c.x - DOT_GAP, c.x + reach]
        : [c.x - reach, c.x + DOT_GAP];
    return b0 >= 0 && b1 <= size.width && (a1 < b0 || b1 < a0);
  };
  const free = [first, second].find(clear);
  if (free !== undefined) return { name: named, capital: free };
  const above = dot.y - CLEAR;
  return {
    name: { ...named, y: above >= EDGE ? above : dot.y + CLEAR },
    capital: first,
  };
}
