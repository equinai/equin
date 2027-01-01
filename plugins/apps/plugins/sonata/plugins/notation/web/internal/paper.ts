import { STAFF_SPACE } from "@plugins/apps/plugins/sonata/plugins/notation/plugins/engraver/core";

// The sheet of paper: its measures in px, read off proto-1798804415-u92s0x.

const PAPER_WIDTH = { min: 320, max: 1280 };
/** Kept beside the paper, both sides together. */
const BESIDE = 24;
/** From the end of the lines to the paper's edge. */
export const RIGHT_MARGIN = 44;
/** Before the lines, in sheet units. */
const GUTTER = { wide: 1750, narrow: 700 };
/** A paper wider than this has the wide gutter whatever it holds. */
const WIDE_PAPER = 760;
/** Under this width the notes are printed smaller. */
const PHONE = { width: 560, scale: 0.8 };
/** Px between two staff lines at 100%. */
const STAFF_SPACE_PX = 9;

/** The paper, and the music's place on it. */
export interface Paper {
  /** Its width. */
  readonly width: number;
  /** Px to a sheet unit. */
  readonly scale: number;
  /** From the paper's edge to the lines. */
  readonly gutter: number;
  /** The lines' width, in sheet units. */
  readonly lineWidth: number;
}

/** The paper for a stage `stageWidth` px wide. */
export function paperFor(
  stageWidth: number,
  { noteSize, wideGutter }: { noteSize: number; wideGutter: boolean },
): Paper {
  const width = Math.round(
    Math.min(PAPER_WIDTH.max, Math.max(PAPER_WIDTH.min, stageWidth - BESIDE)),
  );
  const scale =
    ((STAFF_SPACE_PX * noteSize) / 100 / STAFF_SPACE) *
    (width < PHONE.width ? PHONE.scale : 1);
  const gutter =
    (wideGutter || width > WIDE_PAPER ? GUTTER.wide : GUTTER.narrow) * scale;
  return {
    width,
    scale,
    gutter,
    lineWidth: (width - RIGHT_MARGIN - gutter) / scale,
  };
}
