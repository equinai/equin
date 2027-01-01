// What the reader was looking at, found again on a sheet laid out anew. A bar is
// the same on every sheet of a score (`PlacedBar.bar`), a line is not.

/** The line that `bar` is on, `firstBars` being the first bar of each. */
export function lineOfBar(firstBars: readonly number[], bar: number): number {
  return Math.max(
    0,
    firstBars.findLastIndex((b) => b <= bar),
  );
}

/**
 * The line to hold in place among lines standing at `tops`, of which `view` is
 * on screen: the one being played when it is there, else the topmost.
 */
export function heldLine(
  { tops, heights }: { tops: readonly number[]; heights: readonly number[] },
  view: { top: number; bottom: number },
  played: number,
): number {
  const ends = (i: number) => tops[i]! + heights[i]!;
  if (
    played < tops.length &&
    tops[played]! < view.bottom &&
    ends(played) > view.top
  )
    return played;
  const top = tops.findIndex((_, i) => ends(i) > view.top);
  return top === -1 ? tops.length - 1 : top;
}
