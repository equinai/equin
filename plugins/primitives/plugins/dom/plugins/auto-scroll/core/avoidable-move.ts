/**
 * How close to the content's end (px below the viewport's bottom) a scroller
 * counts as AT its end: offsets step by device pixels while `scrollHeight`
 * and `clientHeight` are whole CSS px, so at 2x the end reads 0–1 px off.
 */
export const AT_END_SLACK_PX = 1;

/**
 * The content's edges win — the one statement of the scroll owner's rule
 * that what the reader pressed may move only where the scroller cannot keep
 * it. Of each frame's move, the part the scroller could still have undone
 * with the scroll it had left is avoidable; the rest is geometry:
 *
 * - moved UP (content above it shrank): undone by scrolling up, as far as
 *   offset 0. At 0 nothing holds it. The owner still wants it where it was
 *   pressed, so coming back towards there is no new move. (While its press
 *   claim lasts, 1 s: past it the owner keeps the first element on screen
 *   instead, and content arriving above then can still read as a move.)
 * - moved DOWN: undone by scrolling down, as far as the content's end. Past
 *   it the owner keeps the element from where it lands (never makes room
 *   past the end, task-1797588478-d196ox), so from then on that place is the
 *   one it must keep: going back up is a move again.
 *
 * Read by everything that judges a press: the live detector (PressedWatch)
 * and `e2e/anchor-invariant.ts`, so the two cannot disagree on what is a
 * bug. Feed it every frame in order: `by` is the element's move ON SCREEN (its
 * scroller's box moving included) from where
 * the press found it (positive = down). A move within `tolerance` is none.
 */
export function avoidableMoves(tolerance: number): {
  /** The avoidable part of this frame's move, signed as `by` (0: none). */
  see(by: number, scroll: { scrollTop: number; toEnd: number }): number;
  /** How far the element has slid down with the content's end. */
  slid(): number;
} {
  let slid = 0;
  return {
    see(by, { scrollTop, toEnd }) {
      const off = by - slid;
      if (Math.abs(by) <= tolerance || Math.abs(off) <= tolerance) return 0;
      // An overscroll bounce reads an offset below 0: nothing left either.
      // (`0 -`, not a unary minus: none left is 0, never -0.)
      if (off < 0) return Math.max(off, 0 - Math.max(0, scrollTop));
      const avoidable = Math.min(off, toEnd <= AT_END_SLACK_PX ? 0 : toEnd);
      slid += off - avoidable;
      return avoidable;
    },
    slid: () => slid,
  };
}
