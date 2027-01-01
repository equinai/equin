import type { LoopCycle } from "@plugins/apps/plugins/sonata/plugins/score/core";
import type { SheetMoment } from "./moments";
import { lineOfBar } from "./anchor";
import { pageOf, type SheetPages } from "./pages";

/** Which page is open, and how far its turning is. */
export interface PageTurn {
  /** What it was worked out from. */
  readonly pages: SheetPages;
  /** The first bar of each line: what tells a line on a sheet laid out anew. */
  readonly firstBars: readonly number[];
  readonly line: number;
  readonly follow: boolean;
  /** The open page. */
  readonly page: number;
  /** The bar it was opened for: its first then, kept when laid out anew. */
  readonly read: number;
  /** The next page is down over the lines already played. */
  readonly peek: boolean;
  /** The page before, still under this one while its turn finishes. */
  readonly leaving: number | null;
}

/**
 * The page of the line played after this one, or `null` when the music ends on
 * it. A repeat may go back to a line of the same page, a loop to its start.
 */
function pageAfter(
  pages: SheetPages,
  moments: readonly SheetMoment[],
  current: number,
  loop: LoopCycle | null,
): number | null {
  const line = moments[current]?.line;
  for (let i = current + 1; i < moments.length; i++) {
    const m = moments[i]!;
    if (loop !== null && m.beat >= loop.end) break;
    if (m.line !== line) return pageOf(pages.pages, m.line);
  }
  return null;
}

/**
 * The turn once the playhead is in moment `current`. Following, the page is the
 * one being played; over its last line the next one already comes down. Else it
 * stays where the reader left it, also when the pages are laid out anew.
 */
export function turnTo(
  was: PageTurn | null,
  now: {
    pages: SheetPages;
    firstBars: readonly number[];
    moments: readonly SheetMoment[];
    current: number;
    loop: LoopCycle | null;
    follow: boolean;
  },
): PageTurn {
  const { pages, firstBars, moments, current, follow } = now;
  const line = moments[current]?.line ?? 0;
  const playing = pageOf(pages.pages, line);
  const laidOut = was === null || was.pages !== pages;
  let page = playing;
  let read: number | null = null;
  if (was !== null && laidOut) {
    const wasPlaying = pageOf(was.pages.pages, was.line) === was.page;
    if (!follow || !wasPlaying) {
      read = was.read;
      page = pageOf(pages.pages, lineOfBar(firstBars, read));
    }
  } else if (was !== null) {
    const moved = was.line !== line || was.follow !== follow;
    if (!follow || !moved) page = was.page;
    if (page === was.page) read = was.read;
  }

  let leaving: number | null = null;
  if (!laidOut && page === was.page) leaving = was.leaving;
  else if (!laidOut && was.peek && page === was.page + 1) leaving = was.page;

  const open = pages.pages[page];
  const peek =
    leaving === null &&
    follow &&
    open !== undefined &&
    open.tops.length > 1 &&
    line === open.first + open.tops.length - 1 &&
    pageAfter(pages, moments, current, now.loop) === page + 1;
  read ??= firstBarOf(pages, firstBars, page);
  return { pages, firstBars, line, follow, page, read, peek, leaving };
}

function firstBarOf(
  pages: SheetPages,
  firstBars: readonly number[],
  page: number,
): number {
  return firstBars[pages.pages[page]?.first ?? 0] ?? 0;
}

/** Whether two turns draw the same and were worked out from the same. */
export function sameTurn(a: PageTurn, b: PageTurn): boolean {
  return (
    a.pages === b.pages &&
    a.line === b.line &&
    a.follow === b.follow &&
    a.page === b.page &&
    a.peek === b.peek &&
    a.leaving === b.leaving
  );
}

/** Open `page` at the reader's wish, without a turn. */
export function openPage(was: PageTurn, page: number): PageTurn {
  const last = was.pages.pages.length - 1;
  const opened = Math.min(last, Math.max(0, page));
  return {
    ...was,
    page: opened,
    read: firstBarOf(was.pages, was.firstBars, opened),
    peek: false,
    leaving: null,
  };
}
