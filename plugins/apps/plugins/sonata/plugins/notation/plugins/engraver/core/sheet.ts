/**
 * An engraved score, as typed data: what is printed (bars and notes, whatever
 * the width) and where it stands once broken into systems of a given width.
 *
 * Lengths are SHEET UNITS: {@link STAFF_SPACE} between two staff lines,
 * {@link STAFF_STEP} from a line to the next space. y grows downwards and is
 * the system's own.
 */

import type { SheetMark } from "./marks";

/** Sheet units between two lines of a staff. */
export const STAFF_SPACE = 180;
/** Sheet units of one diatonic step on a staff (a line to the next space). */
export const STAFF_STEP = STAFF_SPACE / 2;

/** One printed bar. */
export interface SheetBar {
  /**
   * The bar's index in the document: what a `PrintedPass.measure` names. A
   * multi-measure rest prints several document bars as one, so indices may skip.
   */
  readonly index: number;
  /** How many document bars it stands for: 1, or a multi-measure rest's count. */
  readonly span: number;
  /** The number written for it ("12"), empty when it has none. */
  readonly label: string;
}

/** One printed notehead. A tied note is several, one per notehead. */
export interface SheetNote {
  /** Its id, also the id of its element in the system's markup. */
  readonly id: string;
  /** Index into `SheetContent.bars`. */
  readonly bar: number;
  /**
   * Onset from the start of its bar, in quarter notes as the Score's beats. A
   * grace note has its main note's.
   */
  readonly beat: number;
  /** Written length; 0 for a grace note. */
  readonly beats: number;
  /** The sounding pitch. */
  readonly midi: number;
  /**
   * The letter and octave it is spelled with: `octave * 7 + letter` (C = 0),
   * octave signs applied. For a transposing instrument, the written spelling.
   */
  readonly diatonic: number;
  /** Semitones its accidental, or the key, moves it from the natural. */
  readonly alter: number;
  /** The staff it is printed on, counting from 1 at the top. */
  readonly staff: number;
  /** The staff its voice belongs to; differs when a voice crosses staves. */
  readonly homeStaff: number;
  /** Its chord's element id, or `null` for a single note. */
  readonly chord: string | null;
  /**
   * An ornament. The Score plays it on its main note's beat, too briefly to
   * light: `linkScore` leaves it out.
   */
  readonly grace: boolean;
  /**
   * Printed small. It plays when the document only asks for the size, and does
   * not when it is a cue from another instrument: `linkScore` tells which.
   */
  readonly cue: boolean;
  /**
   * In the document without a head to see. Either it plays an ornament the
   * page only marks, or it copies a printed note to draw its dot or its tie and
   * does not play: `linkScore` tells which.
   */
  readonly headless: boolean;
  /** The second or later notehead of a tie: it holds, it is not struck. */
  readonly tied: boolean;
}

/** What is printed, whatever the width of the page. */
export interface SheetContent {
  readonly bars: readonly SheetBar[];
  /** Every notehead, by bar then onset. */
  readonly notes: readonly SheetNote[];
}

/** A clef on a staff, in force from `x`. */
export interface StaffClef {
  readonly x: number;
  /** The diatonic number (see `SheetNote.diatonic`) of the staff's top line. */
  readonly topLine: number;
}

/** A key signature on a staff, in force from `x`. */
export interface StaffKey {
  readonly x: number;
  /** Right edge of its accidentals. */
  readonly x1: number;
  /** Sharps when positive, flats when negative; 0 for a cancelled key. */
  readonly fifths: number;
}

export interface SystemStaff {
  /** Counting from 1 at the top: `SheetNote.staff`. */
  readonly staff: number;
  /** y of its top and bottom lines. */
  readonly top: number;
  readonly bottom: number;
  readonly x0: number;
  readonly x1: number;
  readonly clefs: readonly StaffClef[];
  readonly keys: readonly StaffKey[];
}

/** A notehead's place in its system. */
export interface PlacedNote {
  readonly note: SheetNote;
  /** Left edge and width of the notehead. */
  readonly x: number;
  readonly w: number;
  /** Its centre line. */
  readonly y: number;
  /**
   * The letter and octave its place on the staff reads as. Differs from
   * `note.diatonic` by whole octaves under an 8va or 15ma.
   */
  readonly written: number;
  /** The key signature (as `StaffKey.fifths`) that alters it, 0 when none does. */
  readonly keyed: number;
}

export interface PlacedBar {
  /** Index into `SheetContent.bars`. */
  readonly bar: number;
  readonly x0: number;
  readonly x1: number;
}

/** One line of music. */
export interface SheetSystem {
  /**
   * Its SVG markup, glyphs drawn by reference to `Sheet.glyphs`. A note, chord,
   * rest or bar keeps its id. A note's group carries `staff-<n>`, and `keyed`
   * or `black-key` where they apply.
   */
  readonly markup: string;
  /** The vertical extent of its ink, text included. */
  readonly top: number;
  readonly height: number;
  /** Right edge of the staves. */
  readonly width: number;
  /** Where the music starts, after the clef, the key and the meter. */
  readonly musicX: number;
  readonly staves: readonly SystemStaff[];
  readonly bars: readonly PlacedBar[];
  /** Left to right. */
  readonly notes: readonly PlacedNote[];
  /** Its signs, words and lines. */
  readonly marks: readonly SheetMark[];
}

export interface Sheet {
  readonly content: SheetContent;
  /** SVG definitions every system's markup refers to: put them once on the page. */
  readonly glyphs: string;
  readonly systems: readonly SheetSystem[];
  /** The line width it was broken to. */
  readonly width: number;
}
