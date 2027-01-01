import type { SheetSystem } from "@plugins/apps/plugins/sonata/plugins/notation/plugins/engraver/core";
import type { SheetMoment } from "@plugins/apps/plugins/sonata/plugins/notation/web";

export interface CoverOptions {
  /** Notes hidden past the one being played. */
  readonly ahead: number;
  readonly by: "note" | "bar";
}

/** Where the hidden music ends: a line, and an x on it. */
export interface CoverEnd {
  readonly line: number;
  readonly x: number;
}

/**
 * The end of what is hidden while the moment `current` is played. It reaches
 * `ahead` notes further on, but never past the bar the music goes back from:
 * what a repeat plays again is not hidden before it is reached.
 */
export function coverEnd(
  moments: readonly SheetMoment[],
  systems: readonly Pick<SheetSystem, "width" | "bars">[],
  current: number,
  { ahead, by }: CoverOptions,
): CoverEnd | null {
  let at = moments[current];
  if (at === undefined) return null;
  const goesOn = (a: SheetMoment, b: SheetMoment | undefined) =>
    b !== undefined && (b.line > a.line || (b.line === a.line && b.x0 > a.x0));
  let i = current;
  for (let left = ahead; left > 0 && goesOn(at, moments[i + 1]);) {
    at = moments[++i]!;
    // A bar that only rests is no note to read.
    if (at.strikes.length > 0) left--;
  }
  const { line, x0, x1 } = at;
  const { width, bars } = systems[line]!;
  const next = moments[i + 1];
  const back = next !== undefined && !goesOn(at, next);
  if (by === "bar" || back)
    return { line, x: bars.find((b) => x0 < b.x1)?.x1 ?? width };
  return { line, x: next?.line === line ? (x1 + next.x0) / 2 : width };
}

/** How far into `line` the cover reaches: all of it before the end's line. */
export function coverOn(
  end: CoverEnd,
  line: number,
  { width, musicX }: Pick<SheetSystem, "width" | "musicX">,
): number {
  const to = line < end.line ? width : line > end.line ? 0 : end.x;
  return Math.max(0, to - musicX);
}
