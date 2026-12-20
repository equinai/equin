import { contentEndSlide } from "../../core";

/**
 * One frame of a watched press: where the pressed element is in its
 * scroller, and the scroller's own state that explains it.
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
 */
export interface PressFrame {
  /** ms since the press. */
  t: number;
  top: number;
  visualTop: number;
  scrollTop: number;
  scrollHeight: number;
  clientHeight: number;
  /** The scroller's drawn height (`getBoundingClientRect().height`): it is
   *  fractional where `clientHeight` is rounded. */
  height: number;
  /** The scroll owner's room marker (`[data-scroll-room]`) is in the scroller. */
  room: boolean;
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

/**
 * How far the element moved from `from` to `to`, as far as both readings
 * agree: the smaller of the layout and the drawn move when they go the same
 * way, else 0. A rounding step in the layout top moves nothing drawn, and a
 * transform moves nothing laid out, so neither alone is a move; a scroller
 * moving its content moves both by the same amount. Measured on Mail's
 * Inbox at 2x (report-1797534888-70r005): the layout top read 119 → 117.5
 * → 118.5 while the drawn top stayed within 118.4–118.85.
 */
export function agreedMove(
  from: Pick<PressFrame, "top" | "visualTop">,
  to: Pick<PressFrame, "top" | "visualTop">,
): number {
  const layout = to.top - from.top;
  const drawn = to.visualTop - from.visualTop;
  if (Math.sign(layout) !== Math.sign(drawn)) return 0;
  return Math.sign(layout) * Math.min(Math.abs(layout), Math.abs(drawn));
}

/** The frame furthest from where the press found the element, and by how
 *  much (signed: positive = moved down). */
export interface PressMove {
  by: number;
  at: number;
}

/** Fold one frame into the running peak. */
export function peakMove(
  first: PressFrame,
  peak: PressMove,
  frame: PressFrame,
): PressMove {
  const by = agreedMove(first, frame);
  return Math.abs(by) > Math.abs(peak.by) ? { by, at: frame.t } : peak;
}

export function movedPastThreshold(peak: PressMove): boolean {
  return Math.abs(peak.by) > PRESS_MOVE_THRESHOLD_PX;
}

/**
 * Whether the scroller's offset moved in any recorded frame. A press is
 * judged only then: the class watched is the scroller (a scroll writer, a
 * clamp, the browser's anchoring) moving what was pressed. Content reflowing
 * above the element with the offset still (a "More" disclosure that grows
 * its items above its own toggle, measured: Mail's sidebar, 96 px at
 * scrollTop 0) is the disclosure's own layout, which no scroll owner holds
 * today; filing it would file every such disclosure.
 */
export function scrollerMoved(frames: readonly PressFrame[]): boolean {
  const first = frames[0];
  if (first === undefined) return false;
  return frames.some(
    (f) => Math.abs(f.scrollTop - first.scrollTop) > PRESS_MOVE_THRESHOLD_PX,
  );
}

/**
 * Whether any frame moved the element in a way the scroller could have
 * prevented: past {@link PRESS_MOVE_THRESHOLD_PX} from `first`, and not the
 * content's end ({@link contentEndSlide}: at its end, the element slides
 * down with the content, never back up — keeping it would take an offset
 * past the end). A tool card collapsed 62 px from the transcript's end
 * (report-1797678793-b5q5ul: its header came down 298 px as 436 px left
 * below it) and a popover growing to show the row its Follow-up button
 * appended above it (report-1797766187-cgvpe3: 78 px as the panel grew from
 * 262 to 340 px) were filed as moves while the owner kept each one until
 * the end stopped it.
 */
export function movedPastContentEnd(
  first: PressFrame,
  frames: readonly PressFrame[],
): boolean {
  const judge = contentEndJudge(first);
  for (const f of frames) judge.see(f);
  return judge.moved();
}

/** {@link movedPastContentEnd}, frame by frame: every frame painted is
 *  seen, recorded in the trace or not (past its cap). */
export function contentEndJudge(first: PressFrame): {
  see(frame: PressFrame): void;
  moved(): boolean;
} {
  const end = contentEndSlide(PRESS_MOVE_THRESHOLD_PX);
  let moved = false;
  return {
    see(f) {
      if (moved) return;
      const by = agreedMove(first, f);
      if (Math.abs(by) <= PRESS_MOVE_THRESHOLD_PX) return;
      if (!end.explains(by, f.scrollHeight - f.scrollTop - f.clientHeight))
        moved = true;
    },
    moved: () => moved,
  };
}

/** Two frames that say the same thing: a quiet frame is not recorded. */
export function sameFrame(a: PressFrame, b: PressFrame): boolean {
  return (
    Math.abs(a.top - b.top) < 0.01 &&
    Math.abs(a.visualTop - b.visualTop) < 0.01 &&
    Math.abs(a.scrollTop - b.scrollTop) < 0.01 &&
    a.scrollHeight === b.scrollHeight &&
    a.clientHeight === b.clientHeight &&
    Math.abs(a.height - b.height) < 0.01 &&
    a.room === b.room &&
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
