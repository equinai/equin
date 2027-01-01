import {
  markBounds,
  markDistance,
  type SheetMark,
  type SheetMarkKind,
  type SheetSystem,
} from "@plugins/apps/plugins/sonata/plugins/notation/plugins/engraver/core";

/** How far from its ink a mark still answers, in px on the screen. */
const REACH = {
  /** A sign or a word. */
  box: 3,
  /** A line, too thin to be met exactly. */
  line: 5,
  /** A line the pointer crosses all the time on its way along the notes. */
  crossed: 2,
};
const CROSSED: ReadonlySet<SheetMarkKind> = new Set([
  "barline",
  "double-barline",
  "beam",
]);
/** Open shapes: between their lines is on them, unless something else is there. */
const OPEN: ReadonlySet<SheetMarkKind> = new Set(["crescendo", "diminuendo"]);
/** Half the height of a notehead, in sheet units. */
const HEAD = 90;

const extents = new WeakMap<SheetMark, ReturnType<typeof markBounds>>();
function boundsOf(mark: SheetMark) {
  let bounds = extents.get(mark);
  if (bounds === undefined) extents.set(mark, (bounds = markBounds(mark)));
  return bounds;
}

/**
 * The sign, word or line at a point of a system: the nearest, then the smallest.
 * None on a notehead, which speaks for itself. `scale` is px to a sheet unit.
 */
export function markAt(
  system: SheetSystem,
  x: number,
  y: number,
  scale: number,
): SheetMark | null {
  if (
    system.notes.some(
      (n) => x >= n.x && x <= n.x + n.w && Math.abs(y - n.y) <= HEAD,
    )
  )
    return null;
  const most = REACH.line / scale;
  let best: { mark: SheetMark; off: number; size: number } | null = null;
  for (const mark of system.marks) {
    const b = boundsOf(mark);
    if (
      x < b.x0 - most ||
      x > b.x1 + most ||
      y < b.y0 - most ||
      y > b.y1 + most
    )
      continue;
    const { box, line } = markDistance(mark, x, y);
    const reach = (CROSSED.has(mark.kind) ? REACH.crossed : REACH.line) / scale;
    const within =
      OPEN.has(mark.kind) && x >= b.x0 && x <= b.x1 && y >= b.y0 && y <= b.y1;
    const off = Math.min(
      box <= REACH.box / scale ? box : Infinity,
      line <= reach ? line : Infinity,
      within ? reach : Infinity,
    );
    if (off === Infinity) continue;
    const size = (b.x1 - b.x0) * (b.y1 - b.y0);
    if (
      best === null ||
      off < best.off ||
      (off === best.off && size < best.size)
    )
      best = { mark, off, size };
  }
  return best?.mark ?? null;
}
