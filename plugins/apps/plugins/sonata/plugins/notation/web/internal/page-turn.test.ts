import { describe, expect, test } from "bun:test";
import type { SheetMoment } from "./moments";
import { openPage, sameTurn, turnTo, type PageTurn } from "./page-turn";
import { breakIntoPages } from "./pages";

// Three pages of two lines, one moment to a beat on each line.
const pages = breakIntoPages([100, 100, 100, 100, 100, 100], {
  height: 248,
  head: 0,
});
const played = (...lines: number[]) =>
  lines.map((line, beat) => ({ line, beat }) as SheetMoment);
const straight = played(0, 1, 2, 3, 4, 5);

const at = (
  was: PageTurn | null,
  current: number,
  over: Partial<Parameters<typeof turnTo>[1]> = {},
) =>
  turnTo(was, {
    pages,
    firstBars: [0, 4, 8, 12, 16, 20],
    moments: straight,
    current,
    loop: null,
    follow: true,
    ...over,
  });
const look = ({ page, peek, leaving }: PageTurn) => ({ page, peek, leaving });

describe("turning pages", () => {
  test("the next page comes down over the last line, then the turn finishes", () => {
    const first = at(null, 0);
    expect(look(first)).toEqual({ page: 0, peek: false, leaving: null });
    const last = at(first, 1);
    expect(look(last)).toEqual({ page: 0, peek: true, leaving: null });
    const turned = at(last, 2);
    expect(look(turned)).toEqual({ page: 1, peek: false, leaving: 0 });
    // Nothing new: the same turn, so a render that sets it settles.
    expect(sameTurn(at(turned, 2), turned)).toBe(true);
  });

  test("the page after stays up until the turn under way is over", () => {
    const turned = at(at(at(null, 1), 2), 3);
    expect(look(turned)).toEqual({ page: 1, peek: false, leaving: 0 });
    expect(look(at({ ...turned, leaving: null }, 3)).peek).toBe(true);
  });

  test("no page comes down when the music goes elsewhere", () => {
    // The end of the song, a repeat back to the first line, a loop.
    expect(at(null, 5).peek).toBe(false);
    expect(at(null, 1, { moments: played(0, 1, 0, 1, 2) }).peek).toBe(false);
    expect(at(null, 3, { moments: played(0, 1, 0, 1, 2) }).peek).toBe(true);
    const loop = { start: 0, end: 2, rest: 0 };
    expect(at(null, 1, { loop }).peek).toBe(false);
  });

  test("a repeat or a seek jumps, without a turn", () => {
    const back = at(at(null, 4), 0);
    expect(look(back)).toEqual({ page: 0, peek: false, leaving: null });
    expect(look(at(at(null, 0), 4))).toMatchObject({ page: 2, leaving: null });
  });

  test("a page the reader opens stays until the music changes line", () => {
    const opened = openPage(at(null, 1), 2);
    expect(look(at(opened, 1))).toEqual({
      page: 2,
      peek: false,
      leaving: null,
    });
    expect(at(opened, 2).page).toBe(1);
    expect(openPage(opened, 9).page).toBe(2);
    expect(openPage(opened, -1).page).toBe(0);
  });

  test("not following, the page is the reader's, on a new layout too", () => {
    const follow = false;
    const still = at(at(null, 1, { follow }), 2, { follow });
    expect(look(still)).toEqual({ page: 0, peek: false, leaving: null });
    const wider = breakIntoPages([100, 100, 100, 100, 100, 100], {
      height: 348,
      head: 0,
    });
    expect(at(still, 4, { follow, pages: wider }).page).toBe(0);
    // Following again catches up at once.
    expect(at(still, 2).page).toBe(1);
  });

  test("laid out anew, the page holds what was on it: the music, or where the reader went", () => {
    // Twice as many lines, each of half the bars, two to a page still.
    const narrow = {
      pages: breakIntoPages(Array<number>(12).fill(100), {
        height: 248,
        head: 0,
      }),
      firstBars: Array.from({ length: 12 }, (_, i) => i * 2),
      moments: played(0, 2, 4, 6, 8, 10),
    };
    expect(at(at(null, 2), 2, narrow).page).toBe(2);
    // The reader was ahead, on the page that begins with bar 16.
    const ahead = openPage(at(null, 2), 2);
    expect(at(ahead, 2, narrow).page).toBe(4);
    // Wider, its bar is in the middle of a page; back again, it is the one read.
    const wide = {
      pages: breakIntoPages([100, 100, 100], { height: 248, head: 0 }),
      firstBars: [0, 10, 20],
      moments: played(0, 0, 0, 1, 1, 2),
    };
    const follow = false;
    const still = openPage(at(null, 2, { follow }), 2);
    const widened = at(still, 2, { ...wide, follow });
    expect(widened.page).toBe(0);
    expect(at(widened, 2, { follow }).page).toBe(2);
  });
});
