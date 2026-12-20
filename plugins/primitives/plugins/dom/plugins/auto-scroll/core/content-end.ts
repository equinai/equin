/**
 * How close to the content's end (px below the viewport's bottom) a scroller
 * counts as AT its end: offsets step by device pixels while `scrollHeight`
 * and `clientHeight` are whole CSS px, so at 2x the end reads 0–1 px off.
 */
export const AT_END_SLACK_PX = 1;

/**
 * The content's edges win — the one statement of the scroll owner's rule
 * that what the reader pressed may move only where the scroller cannot keep
 * it: AT its end, the pressed element comes DOWN by what the content no longer
 * covers (a fold at the end shrinking below it, a panel growing to show
 * all of its content), sliding with the content, never back up. Keeping it
 * would need an offset past the end, room the owner never makes
 * (task-1797588478-d196ox).
 *
 * Read by everything that judges a press: the live detector (PressedWatch)
 * and `e2e/anchor-invariant.ts`, so the two cannot disagree on what is a
 * bug. Feed it each frame's move (from where the press found the element,
 * positive = down) in order; it answers whether the content's end explains
 * that frame's move. `slid` is how far the element has slid with the end.
 */
export function contentEndSlide(tolerance: number): {
  explains(by: number, toEnd: number): boolean;
  slid(): number;
} {
  let slid = 0;
  return {
    explains(by, toEnd) {
      if (toEnd > AT_END_SLACK_PX || by <= 0 || by < slid - tolerance)
        return false;
      // A ratchet: a frame within the tolerance below the furthest slide is
      // explained, but never lowers it — or a creep back up in sub-tolerance
      // steps would pass frame after frame.
      slid = Math.max(slid, by);
      return true;
    },
    slid: () => slid,
  };
}
