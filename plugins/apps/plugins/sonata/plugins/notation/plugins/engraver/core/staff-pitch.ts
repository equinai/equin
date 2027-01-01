import { accidentalGlyph } from "@plugins/apps/plugins/sonata/plugins/score/core";
import { STAFF_STEP, type SheetSystem, type SystemStaff } from "./sheet";

const SEMITONES = [0, 2, 4, 5, 7, 9, 11] as const;
/** The letters (C = 0) a key signature alters, in the order it adds them. */
const SHARPS = [3, 0, 4, 1, 5, 2, 6] as const;
const FLATS = [6, 2, 5, 1, 4, 0, 3] as const;

const mod = (a: number, n: number): number => ((a % n) + n) % n;

/** The natural pitch of a diatonic number (`SheetNote.diatonic`), as MIDI. */
export function naturalMidi(diatonic: number): number {
  return 12 * (Math.floor(diatonic / 7) + 1) + SEMITONES[mod(diatonic, 7) as 0];
}

/** What a key signature does to a diatonic number: 1, -1, or 0. */
export function keyAlter(fifths: number, diatonic: number): number {
  return alteredLetters(fifths).includes(mod(diatonic, 7))
    ? Math.sign(fifths)
    : 0;
}

/** The letters (C = 0) a key signature alters, in the order it writes them. */
export function alteredLetters(fifths: number): readonly number[] {
  return fifths > 0 ? SHARPS.slice(0, fifths) : FLATS.slice(0, -fifths);
}

/** A spelled pitch in words: "F♯", or "F♯4" with its octave. */
export function spelledName(
  { diatonic, alter }: { diatonic: number; alter: number },
  { octave }: { octave: boolean },
): string {
  const letter = "CDEFGAB"[mod(diatonic, 7)]!;
  return `${letter}${accidentalGlyph(alter)}${octave ? Math.floor(diatonic / 7) : ""}`;
}

/** The diatonic number of the staff's top line at `x`: the clef in force. */
export function clefAt(staff: SystemStaff, x: number): number | null {
  const inForce = staff.clefs.findLast((c) => c.x <= x) ?? staff.clefs[0];
  return inForce?.topLine ?? null;
}

/** The key signature in force at `x`, as `StaffKey.fifths`. */
export function keyAt(
  system: Pick<SheetSystem, "musicX">,
  staff: SystemStaff,
  x: number,
): number {
  // The signature opening the line rules from its very start.
  const at = Math.max(x, system.musicX);
  return staff.keys.findLast((k) => k.x <= at)?.fifths ?? 0;
}

/** What a line or a space of a staff sounds as, at one place. */
export interface StaffSpot {
  /** Steps below the top line: even on a line, odd in a space. */
  row: number;
  /** y of that line or space. */
  y: number;
  diatonic: number;
  alter: number;
  midi: number;
  /** What alters it: an accidental earlier in the bar, the key, or nothing. */
  reason: "accidental" | "key" | null;
  /** Diatonic steps an 8va or 15ma adds (±7, ±14), else 0. */
  octaveShift: number;
}

/**
 * Read a staff at a point, as a player would: the clef, an octave sign when
 * the note there is under it, or those on both sides, the bar's accidentals,
 * then the key.
 * `null` on a staff without a clef this engraver reads.
 */
export function staffSpot(
  system: SheetSystem,
  staff: SystemStaff,
  x: number,
  y: number,
): StaffSpot | null {
  const topLine = clefAt(staff, x);
  if (topLine === null) return null;
  const row = Math.round((y - staff.top) / STAFF_STEP);
  const written = topLine - row;

  const notes = system.notes.filter((n) => n.note.staff === staff.staff);
  const shiftOf = (n: (typeof notes)[number] | undefined): number | null =>
    n ? n.note.diatonic - n.written : null;
  const before = shiftOf(notes.findLast((n) => n.x <= x));
  const after = shiftOf(notes.find((n) => n.x > x));
  const there = shiftOf(notes.find((n) => n.x <= x && x <= n.x + n.w));
  const octaveShift =
    there ?? (before !== null && before === after ? before : 0);

  const diatonic = written + octaveShift;
  const fromKey = keyAlter(keyAt(system, staff, x), diatonic);
  const bar = system.bars.find((b) => x >= b.x0 && x < b.x1)?.bar;
  // A tie brings its accidental over the barline for its own notehead only.
  const earlier = notes.findLast(
    (n) =>
      n.note.bar === bar &&
      n.written === written &&
      n.x <= x &&
      (!n.note.tied || x <= n.x + n.w),
  );
  const alter = earlier?.note.alter ?? fromKey;
  return {
    row,
    y: staff.top + row * STAFF_STEP,
    diatonic,
    alter,
    midi: naturalMidi(diatonic) + alter,
    reason: alter !== fromKey ? "accidental" : alter !== 0 ? "key" : null,
    octaveShift,
  };
}
