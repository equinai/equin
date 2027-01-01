import { describe, expect, test } from "bun:test";
import { SONATA_LOOK_STYLES } from "@plugins/apps/plugins/sonata/plugins/look/core";
import { pitchGeometry } from "@plugins/apps/plugins/sonata/plugins/pitch-layout/core";
import { GRID_STYLES } from "../../../shared/config";
import { pitchBandSpans, strengthenGridInk } from "./grid-ink";

const STRENGTHS = GRID_STYLES.flatMap((g) =>
  g.style.kind === "lines" ? [g.style.strength] : [],
);

const RULES = [
  "barLineAlpha",
  "beatLineAlpha",
  "octaveLineAlpha",
  "pitchLineAlpha",
] as const;

describe("strengthenGridInk", () => {
  for (const [look, { grid }] of Object.entries(SONATA_LOOK_STYLES)) {
    test(`${look}: the first lines style is the look as designed`, () => {
      expect(strengthenGridInk(grid, STRENGTHS[0]!)).toEqual(grid);
    });

    test(`${look}: each next one draws every rule stronger, never opaque`, () => {
      const inks = STRENGTHS.map((k) => strengthenGridInk(grid, k));
      for (const rule of RULES) {
        for (let i = 1; i < inks.length; i++) {
          if (grid[rule] === 0) expect(inks[i]![rule]).toBe(0);
          else expect(inks[i]![rule]).toBeGreaterThan(inks[i - 1]![rule]);
          expect(inks[i]![rule]).toBeLessThan(1);
        }
        expect(inks.at(-1)!.octaveLineAlpha).toBeGreaterThan(
          inks.at(-1)!.pitchLineAlpha,
        );
      }
    });
  }
});

describe("pitchBandSpans", () => {
  for (const layout of ["piano", "janko"] as const) {
    test(`${layout}: one band per C, apart from each other, within the keys`, () => {
      const { guides } = pitchGeometry(layout, 21, 108);
      const spans = pitchBandSpans(guides);
      expect(spans.length).toBe(guides.filter((g) => g.strong).length);
      spans.forEach((s, i) => {
        expect(s.to).toBeGreaterThan(s.from);
        expect(s.to).toBeLessThan(spans[i + 1]?.from ?? 1.0001);
      });
    });
  }

  test("piano: a band covers C, D and E, and F to B stays bare", () => {
    const { columns, guides } = pitchGeometry("piano", 21, 108);
    const spans = pitchBandSpans(guides);
    for (const c of columns) {
      const inBand = spans.some((s) => s.from < c.center && c.center < s.to);
      expect(inBand).toBe(c.pitch % 12 < 5);
    }
  });
});
