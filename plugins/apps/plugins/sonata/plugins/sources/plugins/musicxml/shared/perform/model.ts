import type {
  Note,
  PitchSpelling,
} from "@plugins/apps/plugins/sonata/plugins/score/core";

/** Two onsets closer than this (beats) are the same instant. */
export const EPS = 1e-6;

/** The tempo in force at a beat, in quarter notes a minute. */
export type TempoAt = (beat: number) => number;

/** A rolled chord's mark on one of its notes. */
export interface Arpeggio {
  /** Tells apart the rolls that start together (`<arpeggiate number>`). */
  number: string;
  down: boolean;
}

export type OrnamentKind =
  | "trill"
  | "upper-mordent"
  | "lower-mordent"
  | "turn"
  | "inverted-turn"
  | "delayed-turn"
  | "delayed-inverted-turn"
  | "slide-up";

export interface Ornament {
  kind: OrnamentKind;
  /** The alteration an `<accidental-mark>` gives the neighbour, when it does. */
  above: number | null;
  below: number | null;
  /** A trill that begins on its upper note (`start-note="upper"`). */
  fromUpper: boolean;
  /** Beats into the note its sign stands at: on a later notehead of a tie. */
  from: number;
}

export interface Tremolo {
  role: "single" | "start" | "stop";
  /** Beats between two strikes. */
  unit: number;
}

export interface Slide {
  /** A glissando sounds the white keys between, a slide every key. */
  kind: "glissando" | "slide";
  end: "start" | "stop";
  number: string;
}

/** What is written on a note about how to play it. */
export interface PlayingSigns {
  ornament: Ornament | null;
  arpeggio: Arpeggio | null;
  tremolo: Tremolo | null;
  slides: readonly Slide[];
  /** How much of its length it sounds for: 1, less when staccato. */
  share: number;
  /** Velocity its accent adds. */
  accent: number;
  /** A breath mark or caesura follows it. */
  breath: boolean;
  /** Beats it starts and ends off its written place (`attack`, `release`). */
  attack: number;
  release: number;
  /** A grace note's: percent of the note before, or after, it takes. */
  stealPrevious: number | null;
  stealFollowing: number | null;
}

/** A note once its ties are merged, with what decides how it is played. */
export interface PlayedNote {
  note: Note;
  /** As printed, before any transposition. */
  written: PitchSpelling;
  /** The staff of its part it is printed on, whichever hand plays it. */
  staff: number;
  /** Index of the played bar it starts in: a repeated bar has several. */
  bar: number;
  /** Drawn without a head, or not at all. */
  hidden: boolean;
  signs: PlayingSigns;
  /**
   * A grace note's place among those before its main note; else null. One tied
   * to its main note is that note too.
   */
  grace: number | null;
  /** Beats after its start it is struck: grace notes or a roll come first. */
  delay: number;
  /** Beats a grace note is given; null = the note's own length. */
  graceLength: number | null;
}

export const endOf = (n: Note): number => n.start + n.duration;
