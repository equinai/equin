import { describe, expect, test } from "bun:test";
import { SONATA_LOOK_STYLES } from "@plugins/apps/plugins/sonata/plugins/look/core";
import { GRID_CONTRASTS } from "../../../shared/config";
import { strengthenGridInk } from "./grid-ink";

const RULES = [
  "barLineAlpha",
  "beatLineAlpha",
  "octaveLineAlpha",
  "pitchLineAlpha",
] as const;

describe("strengthenGridInk", () => {
  for (const [look, { grid }] of Object.entries(SONATA_LOOK_STYLES)) {
    test(`${look}: the first contrast is the look as designed`, () => {
      expect(strengthenGridInk(grid, GRID_CONTRASTS[0].strength)).toEqual(grid);
    });

    test(`${look}: each contrast draws every rule stronger, never opaque`, () => {
      const inks = GRID_CONTRASTS.map((c) =>
        strengthenGridInk(grid, c.strength),
      );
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
