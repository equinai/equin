import { describe, expect, test } from "bun:test";
import type { SheetSystem } from "@plugins/apps/plugins/sonata/plugins/notation/plugins/engraver/core";
import { tintedRows } from "./tint";

const staff = (over: object) =>
  ({
    musicX: 1200,
    staves: [
      {
        staff: 1,
        top: 0,
        bottom: 720,
        x0: 0,
        x1: 9000,
        clefs: [{ x: 90, topLine: 38 }],
        keys: [{ x: 700, x1: 900, fifths: 1 }],
        ...over,
      },
    ],
  }) as unknown as SheetSystem;

describe("the lines and spaces a key signature alters", () => {
  test("in G major, F's: the top line and the first space", () => {
    expect(tintedRows(staff({}))).toEqual([
      { x: 0, width: 9000, y: -45 },
      { x: 0, width: 9000, y: 585 },
    ]);
  });

  test("none without a signature", () => {
    expect(tintedRows(staff({ keys: [] }))).toEqual([]);
  });

  test("move where the clef changes, and stop where the key is cancelled", () => {
    const rows = tintedRows(
      staff({
        clefs: [
          { x: 90, topLine: 38 },
          { x: 4000, topLine: 26 },
        ],
        keys: [
          { x: 700, x1: 900, fifths: 1 },
          { x: 7000, x1: 7200, fifths: 0 },
        ],
      }),
    );
    expect(rows.map((r) => [r.x, r.width, r.y])).toEqual([
      [0, 4000, -45],
      [0, 4000, 585],
      // Bass clef: A, G, F: the second line.
      [4000, 3000, 135],
      [4000, 3000, 765],
    ]);
  });
});
