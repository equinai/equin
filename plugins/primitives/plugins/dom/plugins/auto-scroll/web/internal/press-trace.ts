import { avoidableMoves } from "../../core";

/**
 * One frame of a watched press: where the pressed element is in its
 * scroller, where the scroller's box is on screen, and the scroller's own
 * state that explains them.
 *
 * The element's place is read twice, and each reading is wrong in its own
 * way. `top` is its LAYOUT top in the scroller's viewport (offsetTop sums,
 * less `scrollTop`): no transform counts (a pressed card's `:active` scale,
 * a tween drawn as a translate), but every `offsetTop` is rounded to a
 * whole px, so a sub-pixel change anywhere above it reads as a whole-px
 * step. `visualTop` is the DRAWN top (`getBoundingClientRect`, relative to
 * the scroller's box): exact, but a transform moves it. A move is what both
 * agree on ({@link agreedMove}). Constant offsets (borders, the offset
 * parents' edges) are left in, since only the CHANGE across frames is read.
 *
 * The scroller's box is read the same two ways (`viewLayoutTop`, `viewTop`),
 * and only the sums are judged: where the element is ON SCREEN. A header
 * growing above the scroller pushes the box down, and the scroll owner
 * scrolls by as much to keep the element under the pointer: in the scroller
 * that is a move, on screen it is none.
 */
export interface PressFrame {
  /** ms since the press. */
  t: number;
  top: number;
  visualTop: number;
  /** The scroller's box: its layout top (offsetTops, less what its own
   *  ancestors are scrolled by) in the page or its `position: fixed` layer;
   *  no transform counts, nor the layer's own place. */
  viewLayoutTop: number;
  /** The scroller's box: its drawn top on screen. */
  viewTop: number;
  scrollTop: number;
  scrollHeight: number;
  clientHeight: number;
  /** The scroller's drawn height (`getBoundingClientRect().height`): it is
   *  fractional where `clientHeight` is rounded. */
  height: number;
  /** The scroller's INLINE `overflow-anchor` ("" when not set). */
  overflowAnchor: string;
}

/**
 * How far the pressed element may move, in CSS px, before it counts: one
 * CSS px is at least one device pixel at every ratio, and the moves this
 * catches are tens to hundreds of px. A scroller whose offset steps by
 * device pixels (0.5 px at 2x) while content grows above the element by
 * fractions holds it only to within half a device pixel: that residue stays
 * under the threshold.
 */
export const PRESS_MOVE_THRESHOLD_PX = 1;

/** The smaller of two readings of one move when they go the same way, else 0. */
function agreed(layout: number, drawn: number): number {
  if (Math.sign(layout) !== Math.sign(drawn)) return 0;
  return Math.sign(layout) * Math.min(Math.abs(layout), Math.abs(drawn));
}

type Placed = Pick<
  PressFrame,
  "top" | "visualTop" | "viewLayoutTop" | "viewTop"
>;

/**
 * How far the element moved on screen from `from` to `to`, as far as both
 * readings agree: the smaller of the layout and the drawn move when they go the same
 * way, else 0. A rounding step in the layout top moves nothing drawn, and a
 * transform moves nothing laid out, so neither alone is a move; a scroller
 * moving its content moves both by the same amount. Measured on Mail's
 * Inbox at 2x (report-1797534888-70r005): the layout top read 119 → 117.5
 * → 118.5 while the drawn top stayed within 118.4–118.85. A popover
 * base-ui repositions as a whole is a transform too (a translate): the panel
 * moved, not what is laid out in it.
 */
export function agreedMove(from: Placed, to: Placed): number {
  return agreed(
    to.viewLayoutTop + to.top - (from.viewLayoutTop + from.top),
    to.viewTop + to.visualTop - (from.viewTop + from.visualTop),
  );
}

/**
 * Whether the scroller moved in any recorded frame: its offset, or its box
 * in the layout. A press is judged only then: the class watched is the
 * scroller (a scroll writer, a clamp, the browser's anchoring, a box pushed
 * down the screen that nothing scrolled back) moving what was pressed. Content reflowing
 * above the element with the offset still (a "More" disclosure that grows
 * its items above its own toggle, measured: Mail's sidebar, 96 px at
 * scrollTop 0) is the disclosure's own layout, which no scroll owner holds
 * today; filing it would file every such disclosure.
 */
export function scrollerMoved(frames: readonly PressFrame[]): boolean {
  const first = frames[0];
  if (first === undefined) return false;
  return frames.some(
    (f) =>
      Math.abs(f.scrollTop - first.scrollTop) > PRESS_MOVE_THRESHOLD_PX ||
      Math.abs(
        agreed(
          f.viewLayoutTop - first.viewLayoutTop,
          f.viewTop - first.viewTop,
        ),
      ) > PRESS_MOVE_THRESHOLD_PX,
  );
}

/** The frame with the largest avoidable move, and that move (signed:
 *  positive = moved down). */
export interface PressMove {
  by: number;
  at: number;
}

/** What {@link pressJudge} makes of a press's frames. */
export interface PressVerdict {
  /** The largest avoidable move of any frame ({ by: 0 }: none). */
  peak: PressMove;
  /** The avoidable move of the last frame seen. */
  finalBy: number;
}

/**
 * Judges a press frame by frame: of each frame's move on screen from `first`, only the
 * part the scroller could have prevented counts ({@link avoidableMoves}) —
 * what is left once `scrollTop` is at 0 one way, the content's end the other,
 * is no scroller's. A tool card collapsed 62 px from the transcript's end
 * (report-1797678793-b5q5ul) slides down with the end; a row pressed while a
 * taller one folds above it goes up once the list is at its top
 * (report-1798650532-4cozev: held while `scrollTop` went from 690 to 0, then
 * 177 px up).
 *
 * Every frame painted is seen, recorded in the trace or not (past its cap).
 */
export function pressJudge(first: PressFrame): {
  see(frame: PressFrame): void;
  verdict(): PressVerdict;
} {
  const moves = avoidableMoves(PRESS_MOVE_THRESHOLD_PX);
  let peak: PressMove = { by: 0, at: 0 };
  let finalBy = 0;
  return {
    see(f) {
      finalBy = moves.see(agreedMove(first, f), {
        scrollTop: f.scrollTop,
        toEnd: f.scrollHeight - f.scrollTop - f.clientHeight,
      });
      if (Math.abs(finalBy) > Math.abs(peak.by))
        peak = { by: finalBy, at: f.t };
    },
    verdict: () => ({ peak, finalBy }),
  };
}

export function movedPastThreshold(peak: PressMove): boolean {
  return Math.abs(peak.by) > PRESS_MOVE_THRESHOLD_PX;
}

/** Two frames that say the same thing: a quiet frame is not recorded. */
export function sameFrame(a: PressFrame, b: PressFrame): boolean {
  return (
    Math.abs(a.top - b.top) < 0.01 &&
    Math.abs(a.visualTop - b.visualTop) < 0.01 &&
    Math.abs(a.viewLayoutTop - b.viewLayoutTop) < 0.01 &&
    Math.abs(a.viewTop - b.viewTop) < 0.01 &&
    Math.abs(a.scrollTop - b.scrollTop) < 0.01 &&
    a.scrollHeight === b.scrollHeight &&
    a.clientHeight === b.clientHeight &&
    Math.abs(a.height - b.height) < 0.01 &&
    a.overflowAnchor === b.overflowAnchor
  );
}

/**
 * A press on an element the scroller clipped, that ended with it fully in
 * view, was a reveal the browser did for the press (focusing a half-hidden
 * field scrolls it in): the press asked for that move.
 */
export function wasReveal(
  clippedAtPress: boolean,
  last: { visualTop: number; elementHeight: number; viewHeight: number },
): boolean {
  if (!clippedAtPress) return false;
  const top = last.visualTop;
  const bottom = top + last.elementHeight;
  // Fully in view, or — taller than the view — filling it or aligned to its
  // top: as far into view as it can be.
  if (top >= -0.5 && bottom <= last.viewHeight + 0.5) return true;
  return (
    last.elementHeight > last.viewHeight &&
    ((top <= 0.5 && bottom >= last.viewHeight - 0.5) || Math.abs(top) <= 0.5)
  );
}
