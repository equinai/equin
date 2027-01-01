import type {
  PlacedBar,
  PlacedNote,
  PrintedStrike,
  ScoreLink,
  Sheet,
} from "@plugins/apps/plugins/sonata/plugins/notation/plugins/engraver/core";
import type { PrintedPass } from "@plugins/apps/plugins/sonata/plugins/score/core";

/**
 * One place to be on the sheet: notes struck together, or a bar entered where
 * the staves shown only rest (no `strikes`).
 */
export interface SheetMoment {
  /** The Score beat they are struck at. */
  readonly beat: number;
  /** The line they are printed on: index into `Sheet.systems`. */
  readonly line: number;
  /** What their noteheads span, or the bar, in the line's sheet units. */
  readonly x0: number;
  readonly x1: number;
  readonly top: number;
  readonly bottom: number;
  readonly strikes: readonly PrintedStrike[];
}

/** Beats are told apart to this fraction of a quarter note. */
const BEAT_GRID = 960;
/** Seeks land a hair off: a moment begins this much before its beat. */
const EARLY = 1e-3;

/**
 * What is played, in played order, as places on the sheet: a repeated bar's
 * moments come once per pass. Notes of a hidden staff are in no line, so they
 * make no moment; a bar with no moment of its own, or a line whose music begins
 * with a rest, has one without strikes, so that every line played is reached.
 */
export function sheetMoments(
  sheet: Sheet,
  link: ScoreLink,
  passes: readonly PrintedPass[],
): SheetMoment[] {
  const places = new Map<string, { line: number; placed: PlacedNote }>();
  sheet.systems.forEach((s, line) => {
    for (const placed of s.notes) places.set(placed.note.id, { line, placed });
  });

  type Open = { -readonly [K in keyof SheetMoment]: SheetMoment[K] } & {
    strikes: PrintedStrike[];
  };
  const moments = new Map<string, Open>();
  /** The first beat struck on each pass. */
  const struckAt = new Map<number, number>();
  for (const strike of [...link.strikes.values()].flat()) {
    const place = places.get(strike.note.id);
    if (place === undefined) continue;
    const { line, placed } = place;
    struckAt.set(
      strike.pass,
      Math.min(strike.start, struckAt.get(strike.pass) ?? Infinity),
    );
    const key = `${Math.round(strike.start * BEAT_GRID)} ${line}`;
    const m = moments.get(key);
    if (m === undefined) {
      moments.set(key, {
        beat: strike.start,
        line,
        x0: placed.x,
        x1: placed.x + placed.w,
        top: placed.y,
        bottom: placed.y,
        strikes: [strike],
      });
      continue;
    }
    m.beat = Math.min(m.beat, strike.start);
    m.x0 = Math.min(m.x0, placed.x);
    m.x1 = Math.max(m.x1, placed.x + placed.w);
    m.top = Math.min(m.top, placed.y);
    m.bottom = Math.max(m.bottom, placed.y);
    m.strikes.push(strike);
  }
  return [...moments.values(), ...rests(sheet, passes, struckAt)].sort(
    (a, b) => a.beat - b.beat,
  );
}

/** The moments without strikes: see {@link sheetMoments}. */
function rests(
  sheet: Sheet,
  passes: readonly PrintedPass[],
  struckAt: ReadonlyMap<number, number>,
): SheetMoment[] {
  const bars = new Map<number, { line: number; placed: PlacedBar }>();
  sheet.systems.forEach((s, line) => {
    for (const placed of s.bars)
      bars.set(sheet.content.bars[placed.bar]!.index, { line, placed });
  });
  const out: SheetMoment[] = [];
  let lineBefore: number | null = null;
  passes.forEach(({ measure, startBeat }, p) => {
    // A later bar of a multi-measure rest is printed by its first.
    const bar = bars.get(measure);
    if (bar === undefined) return;
    const { line, placed } = bar;
    const first = struckAt.get(p);
    const entered = lineBefore !== null && lineBefore !== line;
    lineBefore = line;
    const leads = first !== undefined && first > startBeat + 1 / BEAT_GRID;
    if (first !== undefined && !(entered && leads)) return;
    const { musicX, staves } = sheet.systems[line]!;
    const x0 = Math.max(placed.x0, musicX);
    out.push({
      beat: startBeat,
      line,
      x0,
      x1: first === undefined ? placed.x1 : x0,
      top: staves[0]?.top ?? 0,
      bottom: staves.at(-1)?.bottom ?? 0,
      strikes: [],
    });
  });
  return out;
}

/**
 * The moment the playhead is in: the last one begun, or the first before any
 * has. -1 only when there is none.
 */
export function momentAt(
  moments: readonly SheetMoment[],
  beat: number,
): number {
  let lo = 0;
  let hi = moments.length - 1;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (moments[mid]!.beat <= beat + EARLY) lo = mid;
    else hi = mid - 1;
  }
  return hi;
}

/**
 * The moment of `line` printed nearest `x`. A repeated bar is played several
 * times from the same place: the time nearest `beat`, the playhead, wins.
 */
export function momentNear(
  moments: readonly SheetMoment[],
  line: number,
  x: number,
  beat: number,
): SheetMoment | null {
  let best: { moment: SheetMoment; off: number } | null = null;
  for (const moment of moments) {
    if (moment.line !== line) continue;
    const off = Math.abs((moment.x0 + moment.x1) / 2 - x);
    if (
      best === null ||
      off < best.off - 1 ||
      (off < best.off + 1 &&
        Math.abs(moment.beat - beat) < Math.abs(best.moment.beat - beat))
    )
      best = { moment, off };
  }
  return best?.moment ?? null;
}

/** Whether a strike sounds at `beat`. */
export function sounds(strike: PrintedStrike, beat: number): boolean {
  return strike.start <= beat + EARLY && strike.end > beat + EARLY;
}
