import { describe, expect, test } from "bun:test";
import type {
  PrintedStrike,
  ScoreLink,
  Sheet,
  SheetNote,
} from "@plugins/apps/plugins/sonata/plugins/notation/plugins/engraver/core";
import { momentAt, momentNear, sheetMoments } from "./moments";
import { soundingIndex } from "./sounding";

const note = (id: string): SheetNote => ({ id }) as SheetNote;

/** Lines of notes, each `[id, x, y]` and 200 wide. */
const sheetOf = (...lines: [string, number, number][][]): Sheet =>
  ({
    systems: lines.map((notes) => ({
      notes: notes.map(([id, x, y]) => ({ note: note(id), x, y, w: 200 })),
      bars: [],
    })),
  }) as unknown as Sheet;

const strike = (
  id: string,
  start: number,
  end: number,
  pass = 0,
): PrintedStrike => ({
  note: note(id),
  pass,
  start,
  end,
});

const linkOf = (...strikes: PrintedStrike[]): ScoreLink => ({
  strikes: new Map(strikes.map((s, i) => [String(i), [s]])),
  unplayed: [],
  unprinted: [],
});

describe("the moments of a sheet", () => {
  test("notes struck together are one, spanning them all", () => {
    const moments = sheetMoments(
      sheetOf([
        ["a", 1000, 300],
        ["b", 1040, 900],
        ["c", 2000, 500],
      ]),
      linkOf(strike("a", 0, 1), strike("b", 0.0001, 2), strike("c", 1, 2)),
      [],
    );
    expect(moments).toHaveLength(2);
    expect(moments[0]).toMatchObject({
      beat: 0,
      line: 0,
      x0: 1000,
      x1: 1240,
      top: 300,
      bottom: 900,
    });
  });

  test("a repeated bar comes once per pass, in played order", () => {
    const moments = sheetMoments(
      sheetOf([["a", 1000, 0]], [["b", 1000, 0]]),
      linkOf(
        strike("a", 0, 1),
        strike("b", 1, 2),
        strike("a", 2, 3),
        strike("b", 3, 4),
      ),
      [],
    );
    expect(moments.map((m) => [m.beat, m.line])).toEqual([
      [0, 0],
      [1, 1],
      [2, 0],
      [3, 1],
    ]);
  });

  test("a note no line holds (its staff is hidden) makes none", () => {
    expect(
      sheetMoments(sheetOf([["a", 0, 0]]), linkOf(strike("gone", 0, 1)), []),
    ).toEqual([]);
  });
});

describe("where the staves shown rest", () => {
  // Two bars to a line: a note, a rest | a rest, a note after a rest.
  const line = (notes: [string, number][], first: number) => ({
    musicX: 500,
    staves: [{ top: 0, bottom: 720 }],
    notes: notes.map(([id, x]) => ({ note: note(id), x, y: 0, w: 200 })),
    bars: [
      { bar: first, x0: 0, x1: 2000 },
      { bar: first + 1, x0: 2000, x1: 4000 },
    ],
  });
  const sheet = {
    content: { bars: [0, 1, 2, 3].map((index) => ({ index, span: 1 })) },
    systems: [line([["a", 600]], 0), line([["b", 3000]], 2)],
  } as unknown as Sheet;
  const passes = [0, 1, 2, 3].map((measure) => ({
    measure,
    startBeat: measure * 4,
  }));
  const at = (moments: ReturnType<typeof sheetMoments>) =>
    moments.map((m) => [m.beat, m.line, m.strikes.length]);

  test("every bar is a place to be, and a line is entered with its first bar", () => {
    const link = linkOf(strike("a", 0, 4, 0), strike("b", 14, 16, 3));
    const moments = sheetMoments(sheet, link, passes);
    // The last bar begins with a rest on a line entered already.
    expect(at(moments)).toEqual([
      [0, 0, 1],
      [4, 0, 0],
      [8, 1, 0],
      [14, 1, 1],
    ]);
    expect(moments[2]).toMatchObject({ x0: 500, x1: 2000, bottom: 720 });
  });

  test("a line that begins with a rest before its first note is entered on time", () => {
    const link = linkOf(strike("a", 0, 4, 0), strike("b", 10, 12, 2));
    expect(at(sheetMoments(sheet, link, passes.slice(0, 3)))).toEqual([
      [0, 0, 1],
      [4, 0, 0],
      [8, 1, 0],
      [10, 1, 1],
    ]);
  });
});

describe("finding a moment", () => {
  const sheet = sheetOf(
    [
      ["a", 1000, 0],
      ["b", 2000, 0],
    ],
    [["c", 1000, 0]],
  );
  // The first line twice, then the second.
  const moments = sheetMoments(
    sheet,
    linkOf(
      strike("a", 0, 1),
      strike("b", 1, 2),
      strike("a", 2, 3),
      strike("b", 3, 4),
      strike("c", 4, 8),
    ),
    [],
  );

  test("the playhead is in the last one begun, and in the first before it", () => {
    expect(momentAt(moments, -1)).toBe(0);
    expect(momentAt(moments, 0.9)).toBe(0);
    expect(momentAt(moments, 3)).toBe(3);
    // A seek lands a hair early.
    expect(momentAt(moments, 3.9995)).toBe(4);
    expect(momentAt(moments, 99)).toBe(4);
    expect(momentAt([], 1)).toBe(-1);
  });

  test("a click takes the nearest on its line, on the pass nearest the playhead", () => {
    expect(momentNear(moments, 0, 1900, 0)?.beat).toBe(1);
    expect(momentNear(moments, 0, 1900, 3.5)?.beat).toBe(3);
    expect(momentNear(moments, 1, 9000, 0)?.beat).toBe(4);
    expect(momentNear(moments, 7, 1000, 0)).toBeNull();
  });

  const sounding = (...strikes: PrintedStrike[]) => {
    const at = soundingIndex(
      sheetMoments(
        sheetOf([
          ["a", 1000, 300],
          ["b", 2000, 300],
        ]),
        linkOf(...strikes),
        [],
      ),
    );
    return (beat: number) => at(beat).map((s) => s.note.id);
  };

  test("a strike sounds from its start to just before its end", () => {
    const at = sounding(strike("a", 0, 1), strike("b", 2, 3));
    expect([0, 0.9, 1, 1.9, 2, 2.9, 3].map(at)).toEqual([
      ["a"],
      ["a"],
      [],
      [],
      ["b"],
      ["b"],
      [],
    ]);
  });

  test("the lead-in already shows what the piece begins with", () => {
    const at = sounding(strike("a", 0, 1), strike("b", 2, 3));
    expect(at(-4)).toEqual(["a"]);
  });
});
