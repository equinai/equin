/** What an ornament's sign sounds: the strikes it makes of its note. */
import type {
  PitchSpelling,
  Strike,
} from "@plugins/apps/plugins/sonata/plugins/score/core";
import {
  endOf,
  EPS,
  type Ornament,
  type PlayedNote,
  type TempoAt,
} from "./model";

/** Seconds a trill's, a mordent's and a turn's notes last. */
const TRILL_SEC = 0.08;
const MORDENT_SEC = 0.08;
const TURN_SEC = 0.1;
/** Farther than this (semitones) is not a neighbour's. */
const NEIGHBOUR_MAX = 3;

const STEPS = ["C", "D", "E", "F", "G", "A", "B"] as const;
const SEMITONES = [0, 2, 4, 5, 7, 9, 11] as const;
const SHARPS = "FCGDAEB";

/** The alteration a key of `fifths` sharps (flats when negative) gives a step. */
export function keyAlter(step: PitchSpelling["step"], fifths: number): number {
  const i = SHARPS.indexOf(step);
  if (fifths > 0) return i < fifths ? 1 : 0;
  return 6 - i < -fifths ? -1 : 0;
}

const semitonesOf = (w: PitchSpelling): number =>
  w.octave * 12 + SEMITONES[STEPS.indexOf(w.step)]! + w.alter;

/**
 * Semitones from a note to the one `steps` above (or below) it on the staff.
 * Altered by, first found: the ornament's own accidental; a hidden note that
 * spells it while the ornament lasts; the accidental in force in the bar; the
 * key.
 */
export function neighbour(
  p: PlayedNote,
  steps: number,
  accidental: number | null,
  staff: readonly PlayedNote[],
  fifths: number,
): number {
  const at =
    p.written.octave * 7 + STEPS.indexOf(p.written.step) + Math.trunc(steps);
  const step = STEPS[((at % 7) + 7) % 7]!;
  const octave = Math.floor(at / 7);
  const same = staff.filter(
    (o) => o.written.step === step && o.written.octave === octave,
  );
  const spelled = same.find(
    (o) =>
      o.hidden &&
      o.note.start > p.note.start - EPS &&
      o.note.start < endOf(p.note) - EPS,
  );
  const inBar = same
    .filter(
      (o) => !o.hidden && o.bar === p.bar && o.note.start < p.note.start + EPS,
    )
    .at(-1);
  const alter =
    accidental ??
    spelled?.written.alter ??
    inBar?.written.alter ??
    keyAlter(step, fifths);
  return semitonesOf({ step, octave, alter }) - semitonesOf(p.written);
}

const near = (a: PlayedNote, b: PlayedNote): boolean =>
  Math.abs(a.note.pitch - b.note.pitch) <= NEIGHBOUR_MAX;

/** Whether `o` begins while `p` lasts (its own beat included). */
const during = (o: PlayedNote, p: PlayedNote): boolean =>
  o !== p &&
  o.note.start > p.note.start - EPS &&
  o.note.start < endOf(p.note) - EPS;

/** The hidden notes a trill's sign stands for: the sign is played instead. */
export function trilledOver(
  staff: readonly PlayedNote[],
): ReadonlySet<PlayedNote> {
  const out = new Set<PlayedNote>();
  for (const p of staff) {
    if (p.hidden || p.signs.ornament?.kind !== "trill") continue;
    for (const o of staff)
      if (o.hidden && during(o, p) && near(o, p)) out.add(o);
  }
  return out;
}

/** Whether hidden notes play `p`'s ornament already. */
export function isSpelledOut(
  p: PlayedNote,
  staff: readonly PlayedNote[],
): boolean {
  return staff.some(
    (o) =>
      o.hidden && during(o, p) && near(o, p) && o.note.pitch !== p.note.pitch,
  );
}

/**
 * Where a trill ends (beats into its note): at the closing notes another voice
 * prints under its last quarter, if it has any.
 */
function trillEnd(p: PlayedNote, staff: readonly PlayedNote[]): number {
  const end = endOf(p.note);
  const last = end - Math.min(1, p.note.duration / 4);
  const closing = staff.filter(
    (o) =>
      !o.hidden &&
      o.grace === null &&
      o.note.voice !== p.note.voice &&
      near(o, p) &&
      o.note.start > last - EPS &&
      o.note.start < end - EPS &&
      endOf(o.note) < end + EPS,
  );
  return closing.length === 0
    ? p.note.duration
    : Math.min(...closing.map((o) => o.note.start)) - p.note.start;
}

/** `semitones` struck one after the other, `slot` beats each, the last to `end`. */
function run(
  semitones: readonly number[],
  from: number,
  slot: number,
  end: number,
): Strike[] {
  return semitones.map((s, i) => {
    const after = from + i * slot;
    const last = i === semitones.length - 1;
    return { after, duration: last ? end - after : slot, semitones: s };
  });
}

function trill(
  { note }: PlayedNote,
  { fromUpper }: Ornament,
  up: number,
  from: number,
  until: number,
  bpmAt: TempoAt,
): Strike[] {
  // The trill's strikes at their own speed, one more than fit.
  const times = [from];
  while (times.at(-2) === undefined || times.at(-2)! < until) {
    const t = times.at(-1)!;
    times.push(t + (TRILL_SEC * bpmAt(note.start + t)) / 60);
  }
  const inside = times.filter((t) => t <= until).length - 1;
  const fit =
    inside + (until - times[inside]!) / (times[inside + 1]! - times[inside]!);
  // It ends on its own note (an odd count, or an even one begun above): the
  // nearest such count, its strikes stretched or squeezed to fill the time.
  const count = fromUpper
    ? Math.max(2, 2 * Math.round(fit / 2))
    : Math.max(3, 2 * Math.round((fit - 1) / 2) + 1);
  const scale =
    count < times.length ? (until - from) / (times[count]! - from) : null;
  const starts = Array.from({ length: count }, (_, i) =>
    scale === null
      ? from + ((until - from) * i) / count
      : from + (times[i]! - from) * scale,
  );
  return starts.map((after, i) => ({
    after,
    duration: (starts[i + 1] ?? until) - after,
    semitones: (i % 2 === 0) === fromUpper ? up : 0,
  }));
}

/** The strikes of a note's ornament, sounding from `begin` to `end`. */
export function ornamentStrikes(
  p: PlayedNote,
  ornament: Ornament,
  begin: number,
  end: number,
  staff: readonly PlayedNote[],
  fifths: number,
  bpmAt: TempoAt,
): Strike[] {
  const up = neighbour(p, 1, ornament.above, staff, fifths);
  const down = neighbour(p, -1, ornament.below, staff, fifths);
  const length = end - begin;
  const bpm = bpmAt(p.note.start);
  const mordent = Math.min((MORDENT_SEC * bpm) / 60, length / 4);
  const slot = Math.min((TURN_SEC * bpm) / 60, length / 5);
  const turn = (inverted: boolean) =>
    inverted ? [down, 0, up, 0] : [up, 0, down, 0];
  switch (ornament.kind) {
    case "trill": {
      const from = Math.max(begin, ornament.from);
      const until = Math.min(end, trillEnd(p, staff));
      if (until - from < EPS) return run([0], begin, length, end);
      const held =
        from > begin + EPS ? run([0], begin, from - begin, from) : [];
      return [...held, ...trill(p, ornament, up, from, until, bpmAt)];
    }
    case "upper-mordent":
      return run([0, up, 0], begin, mordent, end);
    case "lower-mordent":
      return run([0, down, 0], begin, mordent, end);
    case "slide-up":
      return run(
        [neighbour(p, -2, null, staff, fifths), down, 0],
        begin,
        mordent,
        end,
      );
    case "turn":
      return run(turn(false), begin, slot, end);
    case "inverted-turn":
      return run(turn(true), begin, slot, end);
    case "delayed-turn":
    case "delayed-inverted-turn": {
      const from = end - 4 * slot;
      return [
        ...run([0], begin, from - begin, from),
        ...run(turn(ornament.kind !== "delayed-turn"), from, slot, end),
      ];
    }
  }
}
