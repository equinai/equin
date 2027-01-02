/**
 * How loud a part is at each beat: its dynamic marks, the accents on one beat
 * (`sf`), and the gradual changes (hairpins, `cresc.`) between marks.
 */
import type { DynamicMark } from "@plugins/apps/plugins/sonata/plugins/score/core";
import { EPS } from "./model";

export type DynamicEvent =
  /** From here on. */
  | { kind: "level"; velocity: number }
  /**
   * This beat only: a velocity the document states, or so much louder than the
   * level (and never under `least`). Then the level, or `then` (`fp`).
   */
  | {
      kind: "accent";
      velocity: number | null;
      least: number;
      then: number | null;
    }
  | { kind: "hairpin"; louder: boolean; id: string }
  | { kind: "hairpin-end"; id: string }
  | { kind: "words"; louder: boolean }
  /** The dashes a `cresc.` prints over what it lasts. */
  | { kind: "dashes"; id: string }
  | { kind: "dashes-end"; id: string };

/** The marks of one beat; the others set the level from there on. */
type AccentMark =
  "sf" | "sfz" | "sffz" | "fz" | "rf" | "rfz" | "fp" | "sfp" | "sfzp" | "sfpp";

const LEVELS: Record<Exclude<DynamicMark, AccentMark>, number> = {
  pppppp: 8,
  ppppp: 12,
  pppp: 16,
  ppp: 23,
  pp: 36,
  p: 49,
  mp: 64,
  mf: 80,
  f: 96,
  ff: 112,
  fff: 120,
  ffff: 124,
  fffff: 126,
  ffffff: 127,
  pf: 64,
};

/** What an accent mark is never softer than, and the level it leaves. */
const ACCENTS: Record<AccentMark, { least: number; then: number | null }> = {
  sf: { least: 0, then: null },
  sfz: { least: 0, then: null },
  sffz: { least: 0, then: null },
  fz: { least: 0, then: null },
  rf: { least: 0, then: null },
  rfz: { least: 0, then: null },
  fp: { least: LEVELS.f, then: LEVELS.p },
  sfp: { least: LEVELS.f, then: LEVELS.p },
  sfzp: { least: LEVELS.f, then: LEVELS.p },
  sfpp: { least: LEVELS.f, then: LEVELS.pp },
};
/** How much louder than its surroundings an `sf` is. */
const ACCENT_STEP = 28;

const DEFAULT_LEVEL = LEVELS.mf;
/** What a gradual change adds when no mark says where it goes. */
const RAMP_STEP = 16;
/** A change with no mark to go to stays between these. */
const SOFTEST = LEVELS.ppp;
const LOUDEST = LEVELS.fff;
/** A mark this soon after a hairpin's end (beats) is where it goes. */
const ARRIVAL = 1;
/** Dashes this soon after their `cresc.` (beats) are its. */
const DASHES_NEAR = 2;
/** What a `cresc.` with no dashes lasts at most, in beats. */
const WORDS_MAX = 8;

export const isAccentMark = (mark: string): mark is AccentMark =>
  Object.hasOwn(ACCENTS, mark);
const isLevelMark = (mark: string): mark is keyof typeof LEVELS =>
  Object.hasOwn(LEVELS, mark);
export const isDynamicMark = (mark: string): mark is DynamicMark =>
  isAccentMark(mark) || isLevelMark(mark);

/** A `<dynamics>` mark; `stated` is the velocity its `<sound>` gives, if any. */
export function dynamicMark(
  mark: string,
  stated: number | null,
): DynamicEvent | null {
  if (isAccentMark(mark))
    return { kind: "accent", velocity: stated, ...ACCENTS[mark] };
  return isLevelMark(mark) ? { kind: "level", velocity: LEVELS[mark] } : null;
}

/** `cresc.`, `poco dim.`, …: a gradual change in words. */
export function dynamicWords(words: string): DynamicEvent | null {
  if (/\bcresc/i.test(words)) return { kind: "words", louder: true };
  if (/\b(dim|decresc|calando|smorz|morendo|perden)/i.test(words))
    return { kind: "words", louder: false };
  return null;
}

/** The level from `beat` on; changing until `ramp.end` when it has one. */
interface Piece {
  beat: number;
  velocity: number;
  ramp: { end: number; to: number } | null;
}

export interface Dynamics {
  /** The velocity of a note struck at a beat, accents of the beat included. */
  velocityAt(beat: number): number;
}

/** `events` by beat, in the order they are played. */
export function dynamicsOf(
  events: readonly { beat: number; event: DynamicEvent }[],
): Dynamics {
  const sorted = [...events].sort((a, b) => a.beat - b.beat);
  const marks = sorted.flatMap(({ beat, event }) => {
    if (event.kind === "level") return [{ beat, velocity: event.velocity }];
    return event.kind === "accent" && event.then !== null
      ? [{ beat: beat + 2 * EPS, velocity: event.then }]
      : [];
  });
  const ramps = sorted.flatMap(({ beat, event }, i) => {
    const later = sorted.slice(i + 1);
    if (event.kind === "hairpin") {
      const stop = later.find(
        (l) => l.event.kind === "hairpin-end" && l.event.id === event.id,
      );
      return stop ? [{ beat, end: stop.beat, louder: event.louder }] : [];
    }
    if (event.kind !== "words") return [];
    const dashes = sorted.find(
      (l) =>
        l.event.kind === "dashes" &&
        l.beat > beat - EPS &&
        l.beat < beat + DASHES_NEAR,
    );
    const over = dashes
      ? later.find(
          (l) =>
            l.event.kind === "dashes-end" &&
            l.beat > dashes.beat &&
            l.event.id === (dashes.event as { id: string }).id,
        )
      : undefined;
    return [
      { beat, end: over?.beat ?? beat + WORDS_MAX, louder: event.louder },
    ];
  });

  const pieces: Piece[] = [
    { beat: -Infinity, velocity: DEFAULT_LEVEL, ramp: null },
  ];
  const levelAt = (beat: number): number => {
    let lo = 0;
    let hi = pieces.length - 1;
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1;
      if (pieces[mid]!.beat <= beat + EPS) lo = mid;
      else hi = mid - 1;
    }
    const { beat: from, velocity, ramp } = pieces[lo]!;
    if (ramp === null) return velocity;
    const way = Math.min((beat - from) / (ramp.end - from), 1);
    return velocity + (ramp.to - velocity) * Math.max(way, 0);
  };
  // Marks first at a beat: a hairpin under one leaves from it.
  const timeline = [
    ...marks.map((m) => ({ ...m, mark: true as const })),
    ...ramps.map((r) => ({ ...r, mark: false as const })),
  ].sort((a, b) => a.beat - b.beat || Number(b.mark) - Number(a.mark));
  for (const t of timeline) {
    if (t.mark) {
      pieces.push({ beat: t.beat, velocity: t.velocity, ramp: null });
      continue;
    }
    const from = levelAt(t.beat);
    const next = marks.find((m) => m.beat > t.beat + 3 * EPS);
    const end = Math.min(t.end, next?.beat ?? Infinity);
    if (end <= t.beat + EPS) continue;
    const sign = t.louder ? 1 : -1;
    const arrives =
      next !== undefined &&
      next.beat <= end + ARRIVAL &&
      (next.velocity - from) * sign > 0;
    const step = Math.min(
      Math.max(from + sign * RAMP_STEP, Math.min(from, SOFTEST)),
      Math.max(from, LOUDEST),
    );
    pieces.push({
      beat: t.beat,
      velocity: from,
      ramp: { end, to: arrives ? next.velocity : step },
    });
  }

  const accents = new Map<number, number>();
  for (const { beat, event } of sorted) {
    if (event.kind !== "accent") continue;
    accents.set(
      Math.round(beat / (10 * EPS)),
      event.velocity ??
        Math.min(
          Math.max(levelAt(beat - 3 * EPS) + ACCENT_STEP, event.least),
          124,
        ),
    );
  }
  return {
    velocityAt: (beat) => {
      const level = levelAt(beat);
      const accent = accents.get(Math.round(beat / (10 * EPS)));
      return Math.round(accent === undefined ? level : Math.max(accent, level));
    },
  };
}
