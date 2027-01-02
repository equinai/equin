import type { Alter } from "@plugins/apps/plugins/sonata/plugins/primitives/plugins/sign-glossary/core";

/**
 * Each accidental in the music font, and its ink in ems: its width, and how far
 * it reaches over and under its line.
 */
export const ACCIDENTALS: Readonly<
  Record<Alter, { char: string; width: number; up: number; down: number }>
> = {
  [-2]: { char: "\uE264", width: 0.41, up: 0.44, down: 0.18 },
  [-1]: { char: "\uE260", width: 0.23, up: 0.44, down: 0.18 },
  0: { char: "\uE261", width: 0.17, up: 0.34, down: 0.34 },
  1: { char: "\uE262", width: 0.25, up: 0.35, down: 0.35 },
  2: { char: "\uE263", width: 0.25, up: 0.13, down: 0.13 },
};
