/** Px kept above and below the lines of a page. */
const PAGE_MARGIN = { top: 22, bottom: 26 };
/** Lines spread over the whole page once they fill this much of it. */
const SPREAD_FROM = 0.8;

/** A page: which lines it holds, and where each stands. */
export interface SheetPage {
  /** Index of its first line. */
  readonly first: number;
  /** One per line: the top of each, in px from the page's. */
  readonly tops: readonly number[];
}

export interface SheetPages {
  readonly pages: readonly SheetPage[];
  /** Every page's height: the stage's, or more when one line needs it. */
  readonly height: number;
}

/**
 * Lines `heights` px tall, on pages `height` px tall: as many as fit on each,
 * in order, the head of the sheet over the first.
 */
export function breakIntoPages(
  heights: readonly number[],
  { height, head }: { height: number; head: number },
): SheetPages {
  const margins = PAGE_MARGIN.top + PAGE_MARGIN.bottom;
  const room = Math.max(
    height - margins,
    ...heights.map((h, i) => h + (i === 0 ? head : 0)),
  );
  const pages: { first: number; lines: number[]; used: number }[] = [];
  heights.forEach((h, i) => {
    const page = pages.at(-1);
    if (page !== undefined && page.used + h <= room) {
      page.lines.push(h);
      page.used += h;
    } else pages.push({ first: i, lines: [h], used: h + (i === 0 ? head : 0) });
  });
  return {
    height: room + margins,
    pages: pages.map(({ first, lines, used }, p) => {
      const full = p < pages.length - 1 || used > room * SPREAD_FROM;
      const onTop = p === 0 && head > 0;
      const gaps = lines.length - 1 + (onTop ? 1 : 0);
      const gap = full && gaps > 0 ? (room - used) / gaps : 0;
      let y = PAGE_MARGIN.top + (onTop ? head + gap : 0);
      return {
        first,
        tops: lines.map((h) => {
          const top = y;
          y += h + gap;
          return top;
        }),
      };
    }),
  };
}

/** The page `line` is on. */
export function pageOf(pages: readonly SheetPage[], line: number): number {
  return Math.max(
    0,
    pages.findLastIndex((p) => p.first <= line),
  );
}
