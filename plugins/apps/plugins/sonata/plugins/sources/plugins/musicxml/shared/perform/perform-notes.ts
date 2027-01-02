/**
 * From the notes as written to the notes as played: each keeps its written
 * start, length and pitch, and carries the `strikes` its signs make of it when
 * they are not one strike on its beat for its length.
 */
import type { Strike } from "@plugins/apps/plugins/sonata/plugins/score/core";
import { withoutEngravingCopies } from "./engraving";
import { playGraces, rollChords } from "./lead-ins";
import { endOf, EPS, type PlayedNote, type TempoAt } from "./model";
import { isSpelledOut, ornamentStrikes, trilledOver } from "./ornaments";

/** The silence a breath leaves: of the note before it, and at most (beats). */
const BREATH_SHARE = 0.25;
const BREATH_MAX = 0.25;
/** Seconds between two notes of a glissando, and the most it may take. */
const SLIDE_SEC = 0.05;
const SLIDE_MAX_SHARE = 0.5;
/** The least a strike sounds for, in beats. */
const LEAST = 1 / 64;
const WHITE_KEYS = new Set([0, 2, 4, 5, 7, 9, 11]);

/** One note struck again and again, or two (or two chords) in turn. */
function tremoloStrikes(
  p: PlayedNote,
  begin: number,
  end: number,
  staff: readonly PlayedNote[],
): Strike[] | null {
  const { role, unit } = p.signs.tremolo!;
  const every = (from: number, to: number, step: number): Strike[] => {
    const count = Math.max(1, Math.round((to - from) / step));
    return Array.from({ length: count }, (_, i) => ({
      after: from + i * step,
      duration: Math.min(unit, to - from),
      semitones: 0,
    }));
  };
  if (role === "single") return every(begin, end, unit);
  // Each is written for half the time the two share.
  const other = staff.find(
    (o) =>
      o.note.voice === p.note.voice &&
      o.signs.tremolo !== null &&
      o.signs.tremolo.role === (role === "start" ? "stop" : "start") &&
      Math.abs(
        role === "start"
          ? o.note.start - endOf(p.note)
          : endOf(o.note) - p.note.start,
      ) < EPS,
  );
  if (!other) return null;
  return role === "start"
    ? every(0, p.note.duration + other.note.duration, 2 * unit)
    : every(unit - other.note.duration, p.note.duration + unit, 2 * unit);
}

/** The note, then the keys on the way to the one its line ends on. */
function slideStrikes(
  p: PlayedNote,
  begin: number,
  end: number,
  played: readonly PlayedNote[],
  bpmAt: TempoAt,
): Strike[] | null {
  const line = p.signs.slides.find((s) => s.end === "start");
  if (!line) return null;
  const target = played.find(
    (o) =>
      o.note.start > endOf(p.note) - EPS &&
      o.signs.slides.some(
        (s) =>
          s.end === "stop" && s.kind === line.kind && s.number === line.number,
      ),
  );
  if (!target) return null;
  const way = target.note.pitch - p.note.pitch;
  const keys: number[] = [];
  for (let i = 1; i < Math.abs(way); i++) {
    const semitones = i * Math.sign(way);
    if (
      line.kind === "slide" ||
      WHITE_KEYS.has((p.note.pitch + semitones) % 12)
    )
      keys.push(semitones);
  }
  if (keys.length === 0) return null;
  const slot = Math.min(
    (SLIDE_SEC * bpmAt(p.note.start)) / 60,
    ((end - begin) * SLIDE_MAX_SHARE) / keys.length,
  );
  const from = end - keys.length * slot;
  return [
    { after: begin, duration: from - begin, semitones: 0 },
    ...keys.map((semitones, i) => ({
      after: from + i * slot,
      duration: slot,
      semitones,
    })),
  ];
}

export interface PerformContext {
  bpmAt: TempoAt;
  /** The key at a beat, as sharps (flats when negative). */
  fifthsAt: (beat: number) => number;
}

/** The notes that play, out of a part's merged ones, each with its strikes. */
export function performNotes(
  merged: readonly PlayedNote[],
  { bpmAt, fifthsAt }: PerformContext,
): PlayedNote[] {
  const staves = new Map<number, PlayedNote[]>();
  for (const p of merged) {
    const staff = staves.get(p.staff);
    if (staff) staff.push(p);
    else staves.set(p.staff, [p]);
  }
  const trilled = new Set(
    [...staves.values()].flatMap((staff) => [...trilledOver(staff)]),
  );
  const played = playGraces(
    withoutEngravingCopies(merged.filter((p) => !trilled.has(p))),
    bpmAt,
  );
  rollChords(played, bpmAt);

  const struck = new Set(played);
  for (const p of played) {
    const { note, signs, delay } = p;
    const staff = staves.get(p.staff)!;
    const begin = delay + signs.attack;
    const close =
      (p.graceLength === null ? note.duration : delay + p.graceLength) +
      signs.release;
    const full = Math.max(close - begin, LEAST);
    const sounding =
      full * signs.share -
      (signs.breath ? Math.min(full * BREATH_SHARE, BREATH_MAX) : 0);
    const end = begin + Math.max(sounding, Math.min(full, LEAST));

    const ornament =
      signs.ornament !== null &&
      p.grace === null &&
      !p.hidden &&
      !isSpelledOut(
        p,
        staff.filter((o) => struck.has(o)),
      )
        ? ornamentStrikes(
            p,
            signs.ornament,
            begin,
            end,
            staff,
            fifthsAt(note.start),
            bpmAt,
          )
        : null;
    const strikes = ornament ??
      (signs.tremolo ? tremoloStrikes(p, begin, end, staff) : null) ??
      slideStrikes(p, begin, end, played, bpmAt) ?? [
        { after: begin, duration: end - begin, semitones: 0 },
      ];
    const [only] = strikes;
    const asWritten =
      strikes.length === 1 &&
      only!.semitones === 0 &&
      Math.abs(only!.after) < EPS &&
      Math.abs(only!.duration - note.duration) < EPS;
    if (!asWritten) note.strikes = strikes;
  }
  return played;
}
