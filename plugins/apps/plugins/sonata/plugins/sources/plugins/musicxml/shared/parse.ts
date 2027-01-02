/**
 * Parse a MusicXML document (`score-partwise`) into a Sonata `Score`.
 *
 * Pure TypeScript over `fast-xml-parser`, so the web compile, the web import
 * button and the server import path share one source of truth.
 *
 * Mapping:
 *  - Each `<part>` is a track; a part with several staves (a piano's grand
 *    staff) is one track per staff (`RH` / `LH` for two). A note is on the track
 *    of the staff its voice belongs to, not of the one it is printed on: a hand
 *    that crosses to the other staff stays that hand ({@link voiceStaff}).
 *  - Time is quarter-note beats: a `<duration>` is `divisions` per quarter.
 *    `<chord/>`, `<backup>` and `<forward>` move the measure cursor. The
 *    `<duration>` is trusted, except that a tuplet note's is a whole number of
 *    divisions an exporter may have rounded: within one division of its
 *    written length, the written length is used ({@link writtenBeats}).
 *  - Tied notes (`<tie>` / `<tied>`) merge into one note.
 *  - Repeats and voltas are unrolled into the played order.
 *  - `<sound tempo>` (or a `<metronome>` mark when no sound tempo is given) →
 *    `tempoMap`; `<time>` → `timeSigMap`; `<key>` → `meta.key` and authored
 *    `key` annotations; `<harmony>` → authored `chord` annotations, spelled as a
 *    symbol the theory chord parser reads; `<sound><swing>` (or an unambiguous
 *    "Swing" / "Swung 16ths" direction) → `meta.swing`.
 *  - Loudness: dynamic marks, accents on one beat (`sf`), hairpins and
 *    `cresc.` / `dim.` (`perform/dynamics.ts`); mf before any.
 *  - A fermata or a caesura slows the tempo under the held note, for all parts.
 *  - How a note is played beyond its beat and length is its `strikes`
 *    (`perform/`): ornaments, tremolos, glissandos, grace notes, rolled chords,
 *    staccato, breath marks, `attack` / `release`.
 *  - A note printed with no head (`<notehead>none</notehead>`) or not printed at
 *    all sounds, as an exporter writes out an ornament that way, unless it only
 *    repeats a key a printed note is holding (`perform/engraving.ts`), or a
 *    printed trill sign stands for it.
 *  - `<pedal>` and `<sound damper-pedal>` → `pedalEvents`, on every staff of the part.
 *  - The printed signs, for display only (see `marks.ts`): slurs, articulations,
 *    ornaments, grace notes, rolled chords, fermatas and the second voice →
 *    `Note.signs`; dynamics, hairpins and words → `dynamic`, `hairpin` and
 *    `direction` annotations. A slur, hairpin or grace note that is missing its
 *    other half is skipped and listed in `skipped`, never guessed.
 *
 * Ignored: what changes nothing on a piano (cue notes, fingerings,
 * clefs, beams, stems, lyrics, layout), and the tempo words whose amount is the
 * player's (`rall.`, `accel.`). Anything that would change the timing and that
 * this reader cannot represent throws a {@link MusicXmlParseError} naming the
 * element and the measure.
 */

import {
  beatToSeconds,
  scoreEndBeat,
  type Annotation,
  type Articulation,
  type ChordAnnotation,
  type ChordData,
  type DirectionAnnotation,
  type DirectionData,
  type DynamicAnnotation,
  type DynamicMark,
  type HairpinAnnotation,
  type HairpinData,
  type KeySignature,
  type Note,
  type NoteSigns,
  type PedalEvent,
  type PitchSpelling,
  type CompiledSource,
  type Score,
  type SourceNotation,
  type Swing,
  type TempoEvent,
  type TimeSigEvent,
  type TrackMeta,
} from "@plugins/apps/plugins/sonata/plugins/score/core";
import { parseChordSymbol } from "@plugins/apps/plugins/sonata/plugins/theory/core";
import {
  pairEnds,
  pedalMarkType,
  playPedal,
  readNotations,
  readWords,
  setsLevel,
  statesTempo,
  type Notations,
  type PedalMark,
  type SlurEnd,
} from "./marks";
import {
  dynamicMark,
  dynamicsOf,
  dynamicWords,
  isAccentMark,
  isDynamicMark,
  type DynamicEvent,
} from "./perform/dynamics";
import {
  endOf,
  EPS,
  type PlayingSigns,
  type PlayedNote,
} from "./perform/model";
import { holdsOf, holdTempo, type Hold, type Pause } from "./perform/pauses";
import { performNotes } from "./perform/perform-notes";
import {
  chordSigns,
  readPassesOnly,
  readPause,
  readSigns,
} from "./perform/read-signs";
import {
  child,
  childText,
  childrenNamed,
  parseXml,
  type XmlElement,
} from "./xml";

/** A MusicXML document this reader cannot turn into a Score. */
export class MusicXmlParseError extends Error {
  /** The element at fault (`note`, `harmony`, `score-partwise`, …). */
  readonly element: string;
  /** What is wrong, without the place. */
  readonly reason: string;
  /** The `number` of the measure it sits in, when inside one. */
  readonly measure: string | null;
  /** The id of the part it sits in, when inside one. */
  readonly part: string | null;

  constructor(
    element: string,
    reason: string,
    where: { measure?: string | null; part?: string | null } = {},
  ) {
    const measure = where.measure ?? null;
    const part = where.part ?? null;
    const at = [
      measure === null ? null : `measure ${measure}`,
      part === null ? null : `part ${part}`,
    ]
      .filter((s) => s !== null)
      .join(", ");
    super(`[musicxml] <${element}>${at ? ` in ${at}` : ""}: ${reason}`);
    this.name = "MusicXmlParseError";
    this.element = element;
    this.reason = reason;
    this.measure = measure;
    this.part = part;
  }
}

// ---------------------------------------------------------------------------
// Constants
// ---------------------------------------------------------------------------

const DEFAULT_BPM = 120;
/** MusicXML's `dynamics` percentages are relative to forte at velocity 90. */
const FORTE_VELOCITY = 90;
/** Guard against a malformed repeat structure looping forever. */
const MAX_PLAYED_MEASURES = 100_000;

const STEP_PC: Record<PitchSpelling["step"], number> = {
  C: 0,
  D: 2,
  E: 4,
  F: 5,
  G: 7,
  A: 9,
  B: 11,
};

/**
 * The chord-symbol suffix (as the theory parser reads it) for each MusicXML
 * `<kind>` value. `none` (N.C.) is handled apart; the functional kinds
 * (Neapolitan, augmented sixths, Tristan, pedal, other) have no symbol and throw.
 */
const KIND_SUFFIX: Record<string, string> = {
  major: "",
  minor: "m",
  augmented: "aug",
  diminished: "dim",
  dominant: "7",
  "major-seventh": "maj7",
  "minor-seventh": "m7",
  "diminished-seventh": "dim7",
  "augmented-seventh": "aug7",
  "half-diminished": "m7b5",
  "major-minor": "mM7",
  "major-sixth": "6",
  "minor-sixth": "m6",
  "dominant-ninth": "9",
  "major-ninth": "maj9",
  "minor-ninth": "m9",
  "dominant-11th": "9add11",
  "major-11th": "maj9add11",
  "minor-11th": "m9add11",
  "dominant-13th": "13",
  "major-13th": "maj9add13",
  "minor-13th": "m9add13",
  "suspended-second": "sus2",
  "suspended-fourth": "sus4",
  power: "no3",
};

// ---------------------------------------------------------------------------
// Per-measure content (measure-relative beats, before unrolling)
// ---------------------------------------------------------------------------

interface RawNote {
  /** Measure-relative onset, beats. */
  pos: number;
  duration: number;
  pitch: number;
  spelling?: PitchSpelling;
  staff: number;
  voice?: number;
  tieStart: boolean;
  tieStop: boolean;
  /** Drawn without a head, or not at all. */
  hidden: boolean;
  /** As printed, before any transposition. */
  written: PitchSpelling;
  /** How it is played; its chord's, for what a chord shares. */
  playing: PlayingSigns;
  /** The passes of a repeat it is played on; null = all. */
  passes: readonly number[] | null;
  /** A grace note's place among those before its main note; else null. */
  graceIndex: number | null;
  /** The note's own `dynamics` velocity, overriding the running dynamic. */
  velocity: number | null;
  /** The signs written on it; its chord's, once the chord is read. */
  notations: Notations;
  /** The grace notes leading to it. */
  grace: { interval: number; slashed: boolean }[];
  /** Its voice is not the first of its hand in its bar ({@link markSecondVoices}). */
  secondVoice: boolean;
  /** Its chord, as written: counted over the part, one for a note alone. */
  chord: number;
}

/** A grace note waiting for the main note of its voice. */
interface RawGrace {
  pitch: number;
  slashed: boolean;
  slurs: SlurEnd[];
  measure: string;
  /** Where it is written: its bar's index, and its beat there. */
  bar: number;
  pos: number;
}

/** A slur's end and the note it is on. */
type RawSlurEnd = SlurEnd & { note: RawNote; measure: string };

/** A hairpin's end. */
interface RawWedgeEnd {
  type: "start" | "stop";
  number: string;
  pos: number;
  staff: number;
  /** A start's direction; a stop states none. */
  direction: HairpinData["direction"] | null;
  measure: string;
}

/** A sign the reader left out because its other half is missing. */
export interface SkippedSign {
  element: "slur" | "wedge" | "grace";
  measure: string;
  part: string;
}

/** A chord symbol at a position; `null` data = N.C. (ends the previous chord). */
interface RawHarmony {
  pos: number;
  data: ChordData | null;
}

interface MeasureContent {
  /** The measure's `number` attribute, for error messages. */
  number: string;
  /** `implicit="yes"`: an incomplete bar (a pickup) whose content is its length. */
  implicit: boolean;
  /** Length in beats: the content's extent, at least a full bar unless implicit. */
  length: number;
  notes: RawNote[];
  harmonies: RawHarmony[];
  tempos: { pos: number; bpm: number }[];
  dynamics: { pos: number; event: DynamicEvent }[];
  /** The printed dynamics (`dynamics` above is what they sound like). */
  marks: { pos: number; staff: number; mark: DynamicMark }[];
  words: { pos: number; staff: number; data: DirectionData }[];
  /** In document order, which is what their `number` is unique in. */
  slurs: RawSlurEnd[];
  wedges: RawWedgeEnd[];
  pedal: PedalMark[];
  pauses: Pause[];
  time: { numerator: number; denominator: number } | null;
  key: KeySignature | null;
  /** The key's sharps (flats when negative), in this part's own spelling. */
  fifths: number | null;
  swings: { pos: number; swing: Swing | "straight" }[];
  swingWords: Swing[];
  forwardRepeat: boolean;
  /** `times` of a backward repeat (2 = play twice), or null. */
  backwardRepeat: number | null;
  endingStart: number[] | null;
  endingStop: boolean;
}

interface PartContent {
  id: string;
  name: string | undefined;
  gmProgram: number | undefined;
  staves: number;
  measures: MeasureContent[];
  /** Grace notes with no main note to sit on. */
  skipped: SkippedSign[];
}

interface PartInfo {
  name?: string;
  gmProgram?: number;
}

// ---------------------------------------------------------------------------
// Small readers
// ---------------------------------------------------------------------------

type Where = { measure: string | null; part: string | null };

function int(text: string | undefined, element: string, where: Where): number {
  const n = Number(text);
  if (text === undefined || text === "" || !Number.isInteger(n)) {
    throw new MusicXmlParseError(
      element,
      `expected an integer, got "${text ?? ""}"`,
      where,
    );
  }
  return n;
}

function num(text: string | undefined, element: string, where: Where): number {
  const n = Number(text);
  if (text === undefined || text === "" || !Number.isFinite(n)) {
    throw new MusicXmlParseError(
      element,
      `expected a number, got "${text ?? ""}"`,
      where,
    );
  }
  return n;
}

function accidentals(alter: number): string {
  return alter > 0 ? "#".repeat(alter) : "b".repeat(-alter);
}

function isStep(s: string): s is PitchSpelling["step"] {
  return s in STEP_PC;
}

function keyFromFifths(fifths: number, mode: string | undefined): KeySignature {
  const MAJOR = [
    "Cb",
    "Gb",
    "Db",
    "Ab",
    "Eb",
    "Bb",
    "F",
    "C",
    "G",
    "D",
    "A",
    "E",
    "B",
    "F#",
    "C#",
  ];
  const MINOR = [
    "Ab",
    "Eb",
    "Bb",
    "F",
    "C",
    "G",
    "D",
    "A",
    "E",
    "B",
    "F#",
    "C#",
    "G#",
    "D#",
    "A#",
  ];
  const minor = mode === "minor";
  const tonic = (minor ? MINOR : MAJOR)[fifths + 7];
  if (tonic === undefined) throw new Error(`fifths out of range: ${fifths}`);
  return { tonic, mode: minor ? "minor" : "major" };
}

/** `<ending number="1, 2">` / `"1-3"` → [1, 2] / [1, 2, 3]. */
function endingNumbers(text: string | undefined, where: Where): number[] {
  if (!text) throw new MusicXmlParseError("ending", "missing number", where);
  const out: number[] = [];
  for (const part of text.split(/[,\s]+/).filter(Boolean)) {
    const range = /^(\d+)-(\d+)$/.exec(part);
    if (range) {
      for (let i = Number(range[1]); i <= Number(range[2]); i++) out.push(i);
    } else if (/^\d+$/.test(part)) {
      out.push(Number(part));
    } else {
      throw new MusicXmlParseError(
        "ending",
        `unreadable ending number "${text}"`,
        where,
      );
    }
  }
  return out;
}

/**
 * A strict reading of a swing direction's words: "Swing", "Swung", optionally
 * followed by the swung value ("8ths", "eighths", "16ths", "sixteenths"). Anything
 * else (e.g. "Medium swing", "Swing feel ♪♪ = ♪³♪") is not trusted.
 */
function swingFromWords(words: string): Swing | null {
  const m = /^(?:swing|swung)(?:\s+(8ths|eighths|16ths|sixteenths))?$/i.exec(
    words.trim(),
  );
  if (!m) return null;
  const value = m[1]?.toLowerCase();
  return {
    unit: value === "16ths" || value === "sixteenths" ? 16 : 8,
    ratio: 2,
  };
}

/** `<sound><swing>` → a swing feel or `"straight"`. */
function readSwing(el: XmlElement, where: Where): Swing | "straight" {
  if (child(el, "straight")) return "straight";
  const first = num(childText(el, "first"), "first", where);
  const second = num(childText(el, "second"), "second", where);
  if (!(first > 0 && second > 0)) {
    throw new MusicXmlParseError(
      "swing",
      `first/second must be positive, got ${first}/${second}`,
      where,
    );
  }
  const type = childText(el, "swing-type") ?? "eighth";
  if (type !== "eighth" && type !== "16th") {
    throw new MusicXmlParseError(
      "swing-type",
      `unsupported swing type "${type}" (eighth or 16th)`,
      where,
    );
  }
  return { unit: type === "16th" ? 16 : 8, ratio: first / second };
}

/** `<harmony>` → ChordData, or null for N.C. */
function readHarmony(el: XmlElement, where: Where): ChordData | null {
  const kindEl = child(el, "kind");
  if (!kindEl) throw new MusicXmlParseError("harmony", "missing <kind>", where);
  const kind = kindEl.text;
  if (kind === "none") return null;
  const root = child(el, "root");
  if (!root) {
    const what = child(el, "function")
      ? "<function>"
      : child(el, "numeral")
        ? "<numeral>"
        : "no <root>";
    throw new MusicXmlParseError(
      "harmony",
      `unsupported chord without a root (${what})`,
      where,
    );
  }
  const rootStep = childText(root, "root-step") ?? "";
  if (!isStep(rootStep)) {
    throw new MusicXmlParseError(
      "root-step",
      `invalid step "${rootStep}"`,
      where,
    );
  }
  const rootAlter = int(
    childText(root, "root-alter") ?? "0",
    "root-alter",
    where,
  );

  const suffix = KIND_SUFFIX[kind];
  if (suffix === undefined) {
    throw new MusicXmlParseError(
      "kind",
      `unsupported chord kind "${kind}"`,
      where,
    );
  }

  let degrees = "";
  for (const d of childrenNamed(el, "degree")) {
    const value = int(childText(d, "degree-value"), "degree-value", where);
    const alter = int(
      childText(d, "degree-alter") ?? "0",
      "degree-alter",
      where,
    );
    const type = childText(d, "degree-type");
    if (type === "add")
      degrees +=
        alter === 0 ? `add${value}` : `(${accidentals(alter)}${value})`;
    else if (type === "alter") degrees += `(${accidentals(alter)}${value})`;
    else if (type === "subtract") degrees += `no${value}`;
    else
      throw new MusicXmlParseError(
        "degree-type",
        `unsupported degree type "${type ?? ""}"`,
        where,
      );
  }

  let bass = "";
  const bassEl = child(el, "bass");
  if (bassEl) {
    const bassStep = childText(bassEl, "bass-step") ?? "";
    if (!isStep(bassStep)) {
      throw new MusicXmlParseError(
        "bass-step",
        `invalid step "${bassStep}"`,
        where,
      );
    }
    bass = `/${bassStep}${accidentals(int(childText(bassEl, "bass-alter") ?? "0", "bass-alter", where))}`;
  }

  const symbol = `${rootStep}${accidentals(rootAlter)}${suffix}${degrees}${bass}`;
  const data = parseChordSymbol(symbol);
  if (!data) {
    throw new MusicXmlParseError(
      "harmony",
      `chord "${symbol}" is not a recognised chord symbol`,
      where,
    );
  }
  return data;
}

// ---------------------------------------------------------------------------
// Part reader (document order → per-measure content)
// ---------------------------------------------------------------------------

/** Quarter-note beats of each `<type>`. */
const TYPE_BEATS: Record<string, number> = {
  maxima: 32,
  long: 16,
  breve: 8,
  whole: 4,
  half: 2,
  quarter: 1,
  eighth: 1 / 2,
  "16th": 1 / 4,
  "32nd": 1 / 8,
  "64th": 1 / 16,
  "128th": 1 / 32,
  "256th": 1 / 64,
  "512th": 1 / 128,
  "1024th": 1 / 256,
};

/**
 * A tuplet note's exact length in beats, as it is written: its `<type>`, its
 * dots and its `<time-modification>`. Null for a note outside a tuplet, or one
 * that does not state its type.
 */
function writtenBeats(note: XmlElement, where: Where): number | null {
  const ratio = child(note, "time-modification");
  const type = TYPE_BEATS[childText(note, "type") ?? ""];
  if (!ratio || type === undefined) return null;
  const actual = int(childText(ratio, "actual-notes"), "actual-notes", where);
  const normal = int(childText(ratio, "normal-notes"), "normal-notes", where);
  if (actual < 1 || normal < 1)
    throw new MusicXmlParseError(
      "time-modification",
      `invalid ratio ${actual}:${normal}`,
      where,
    );
  const dots = childrenNamed(note, "dot").length;
  return (type * (2 - 1 / 2 ** dots) * normal) / actual;
}

/**
 * Share a chord's signs among its notes. Exporters write them once, on the
 * chord's first note (its lowest): an articulation is how the whole chord is
 * struck, an ornament or a fermata belongs to the note it is printed against.
 */
function shareChordSigns(chord: readonly RawNote[]): void {
  const lead = chord[0];
  if (lead === undefined || chord.length === 1) return;
  const articulations: Articulation[] = [
    ...new Set(chord.flatMap((n) => n.notations.articulations)),
  ];
  for (const n of chord) n.notations.articulations = articulations;
  const { ornament, fermata, below } = lead.notations;
  if (ornament === null && !fermata) return;
  lead.notations.ornament = null;
  lead.notations.fermata = false;
  const printedAt = chord.reduce((a, b) =>
    b.pitch > a.pitch !== below ? b : a,
  );
  printedAt.notations.ornament = ornament ?? printedAt.notations.ornament;
  printedAt.notations.fermata = fermata || printedAt.notations.fermata;
}

/** Two notes sound together when they share more than this, past any rounding. */
const TOGETHER = 1 / 16;

/**
 * Whether one voice number sounds in two hands at once, outside a chord. A voice
 * is one line, so the document numbers the voices of each staff anew.
 */
function numbersEachStaff(
  measures: readonly MeasureContent[],
  handOf: (note: RawNote) => number,
): boolean {
  return measures.some((m) => {
    const heard: { voice: number; chord: number; hand: number; end: number }[] =
      [];
    return m.notes
      .filter((n) => n.graceIndex === null)
      .sort((a, b) => a.pos - b.pos)
      .some((n) => {
        const voice = n.voice ?? 1;
        const hand = handOf(n);
        const clash = heard.some(
          (h) =>
            h.voice === voice &&
            h.chord !== n.chord &&
            h.hand !== hand &&
            h.end - n.pos > TOGETHER,
        );
        heard.push({ voice, chord: n.chord, hand, end: n.pos + n.duration });
        return clash;
      });
  });
}

/**
 * Mark the second melodies: in each bar, the notes of every voice but the
 * lowest-numbered one of its hand.
 *
 * A voice stays in the hand that has most of its notes (`handOf`,
 * {@link voiceStaff}), so one reaching onto the other staff is not a second
 * melody there. Only where each staff's voices are numbered anew
 * ({@link numbersEachStaff}) is a number a voice of each.
 *
 * Known limit: in a document that numbers the voices anew in each bar, over both
 * staves, a number changes hands between bars. That reads as a hand crossing
 * over for the bar, so the marks there can be wrong.
 */
function markSecondVoices(
  measures: readonly MeasureContent[],
  handOf: (note: RawNote) => number,
): void {
  const voiceOf = (n: RawNote): number => n.voice ?? 1;
  const counts = new Map<number, Map<number, number>>();
  for (const n of measures.flatMap((m) => m.notes)) {
    const hands = counts.get(voiceOf(n)) ?? new Map<number, number>();
    hands.set(handOf(n), (hands.get(handOf(n)) ?? 0) + 1);
    counts.set(voiceOf(n), hands);
  }
  const mainHand = new Map(
    [...counts].map(([voice, hands]) => [
      voice,
      [...hands].reduce((a, b) => (b[1] > a[1] ? b : a))[0],
    ]),
  );
  const anew = numbersEachStaff(measures, handOf);
  const melodyHand = (n: RawNote): number =>
    anew ? handOf(n) : mainHand.get(voiceOf(n))!;
  for (const m of measures) {
    const first = new Map<number, number>();
    for (const n of m.notes)
      first.set(
        melodyHand(n),
        Math.min(first.get(melodyHand(n)) ?? Infinity, voiceOf(n)),
      );
    for (const n of m.notes)
      n.secondVoice = voiceOf(n) > first.get(melodyHand(n))!;
  }
}

function readPart(partEl: XmlElement, info: PartInfo | undefined): PartContent {
  const partId = partEl.attrs.id ?? "";
  if (!partId) throw new MusicXmlParseError("part", "missing id");

  // Written-order state carried across measures.
  let divisions: number | null = null;
  let barLength: number | null = null;
  let staves = 1;
  let transposeSemis = 0;
  const measures: MeasureContent[] = [];
  const skipped: SkippedSign[] = [];
  // Grace notes by voice, waiting for that voice's next note.
  const graces = new Map<string, RawGrace[]>();
  let chordCount = 0;
  const dropGraces = (voice: string): void => {
    for (const g of graces.get(voice) ?? [])
      skipped.push({ element: "grace", measure: g.measure, part: partId });
    graces.delete(voice);
  };

  for (const m of childrenNamed(partEl, "measure")) {
    const where: Where = {
      measure: m.attrs.number ?? String(measures.length + 1),
      part: partId,
    };
    const implicit = m.attrs.implicit === "yes";
    const content: MeasureContent = {
      number: where.measure ?? "",
      implicit,
      length: 0,
      notes: [],
      harmonies: [],
      tempos: [],
      dynamics: [],
      marks: [],
      words: [],
      slurs: [],
      wedges: [],
      pedal: [],
      pauses: [],
      time: null,
      key: null,
      fifths: null,
      swings: [],
      swingWords: [],
      forwardRepeat: false,
      backwardRepeat: null,
      endingStart: null,
      endingStop: false,
    };

    let cursor = 0;
    let extent = 0;
    let lastStart = 0;
    let chord: RawNote[] = [];
    // How far this bar's tuplet notes are, in all, from the whole divisions
    // the file gives them: what a `<backup>` or `<forward>` written against
    // those rounded lengths may be off by. Zero in a bar with none rounded.
    let slack = 0;
    // The grace notes read since the last main note of each voice.
    const graceCounts = new Map<string, number>();

    /** A sum of exact tuplet lengths, without its float residue. */
    const onGrid = (pos: number): number => {
      if (divisions === null) return pos;
      const near = Math.round(pos * divisions) / divisions;
      return Math.abs(pos - near) < 1e-9 ? near : pos;
    };

    /** A move's landing: on the bar's start or end when only rounding is between. */
    const landing = (pos: number): number => {
      if (Math.abs(pos) <= slack + EPS) return 0;
      if (barLength !== null && Math.abs(pos - barLength) <= slack + EPS)
        return barLength;
      return pos;
    };

    const beats = (el: XmlElement, name: string): number => {
      if (divisions === null) {
        throw new MusicXmlParseError(
          name,
          "a duration before any <divisions>",
          where,
        );
      }
      return num(childText(el, name), name, where) / divisions;
    };
    const offsetOf = (el: XmlElement): number =>
      child(el, "offset") ? beats(el, "offset") : 0;

    /**
     * Read a `<sound>`; true when it sets the tempo. One told beside an accent
     * mark (`ofAccent`) gives that accent's loudness, not a new level.
     */
    const readSound = (
      sound: XmlElement,
      pos: number,
      { ofAccent = false } = {},
    ): boolean => {
      for (const jump of ["dacapo", "dalsegno", "tocoda"]) {
        if (sound.attrs[jump] !== undefined) {
          throw new MusicXmlParseError(
            "sound",
            `unsupported playback jump (${jump})`,
            where,
          );
        }
      }
      let hasTempo = false;
      if (sound.attrs.tempo !== undefined) {
        const bpm = num(sound.attrs.tempo, "sound", where);
        if (bpm > 0) {
          content.tempos.push({ pos, bpm });
          hasTempo = true;
        }
      }
      if (sound.attrs.dynamics !== undefined && !ofAccent) {
        const pct = num(sound.attrs.dynamics, "sound", where);
        const velocity = velocityFromPercent(pct);
        content.dynamics.push({ pos, event: { kind: "level", velocity } });
      }
      if (sound.attrs["damper-pedal"] !== undefined) {
        // Yes, no, or how far down in percent.
        const pressed = sound.attrs["damper-pedal"];
        const down = pressed === "yes" || Number(pressed) >= 50;
        content.pedal.push({ pos, type: down ? "press" : "lift" });
      }
      const swing = child(sound, "swing");
      if (swing) content.swings.push({ pos, swing: readSwing(swing, where) });
      return hasTempo;
    };

    const pushDynamic = (pos: number, event: DynamicEvent | null): void => {
      if (event) content.dynamics.push({ pos, event });
    };

    for (const el of m.children) {
      switch (el.name) {
        case "attributes": {
          const div = childText(el, "divisions");
          if (div !== undefined) {
            divisions = num(div, "divisions", where);
            if (!(divisions > 0))
              throw new MusicXmlParseError(
                "divisions",
                "must be positive",
                where,
              );
          }
          const st = childText(el, "staves");
          if (st !== undefined)
            staves = Math.max(staves, int(st, "staves", where));
          const key = child(el, "key");
          if (key) {
            const fifths = childText(key, "fifths");
            if (fifths === undefined) {
              throw new MusicXmlParseError(
                "key",
                "non-traditional key signatures are unsupported",
                where,
              );
            }
            const f = int(fifths, "fifths", where);
            if (f < -7 || f > 7)
              throw new MusicXmlParseError(
                "fifths",
                `out of range: ${f}`,
                where,
              );
            content.fifths = f;
            content.key = keyFromFifths(f, childText(key, "mode"));
          }
          const time = child(el, "time");
          if (time) {
            if (child(time, "senza-misura")) {
              throw new MusicXmlParseError(
                "time",
                "unmetered music (senza-misura) is unsupported",
                where,
              );
            }
            const beatsEls = childrenNamed(time, "beats");
            const typeEls = childrenNamed(time, "beat-type");
            if (beatsEls.length !== 1 || typeEls.length !== 1) {
              throw new MusicXmlParseError(
                "time",
                "composite time signatures are unsupported",
                where,
              );
            }
            // "3+2" additive numerators sum to the bar's beat count.
            const numerator = beatsEls[0]!.text
              .split("+")
              .reduce((s, p) => s + int(p.trim(), "beats", where), 0);
            const denominator = int(typeEls[0]!.text, "beat-type", where);
            content.time = { numerator, denominator };
            barLength = numerator * (4 / denominator);
          }
          const transpose = child(el, "transpose");
          if (transpose) {
            transposeSemis =
              int(childText(transpose, "chromatic"), "chromatic", where) +
              12 *
                int(
                  childText(transpose, "octave-change") ?? "0",
                  "octave-change",
                  where,
                );
          }
          break;
        }
        case "note": {
          const isChord = child(el, "chord") !== undefined;
          if (!isChord) {
            shareChordSigns(chord);
            chord = [];
            chordCount++;
          }
          const voiceText = childText(el, "voice");
          const voiceKey = voiceText ?? "1";
          const graceEl = child(el, "grace");
          const isGrace = graceEl !== undefined;
          const gracesBefore = graceCounts.get(voiceKey) ?? 0;
          const graceIndex = !isGrace
            ? null
            : isChord
              ? Math.max(gracesBefore - 1, 0)
              : gracesBefore;
          graceCounts.set(voiceKey, graceIndex === null ? 0 : graceIndex + 1);
          // A grace note takes no written time: it has no <duration>.
          const given = isGrace ? 0 : beats(el, "duration");
          const written = isGrace ? null : writtenBeats(el, where);
          const rounded =
            written !== null &&
            divisions !== null &&
            Math.abs(written - given) * divisions < 1;
          const duration = rounded ? written : given;
          if (rounded && !isChord) slack += Math.abs(written - given);
          if (duration < 0)
            throw new MusicXmlParseError(
              "duration",
              "negative duration",
              where,
            );
          const start = isChord && !isGrace ? lastStart : cursor;
          if (!isChord && !isGrace) {
            lastStart = cursor;
            cursor = onGrid(cursor + duration);
          }
          extent = Math.max(extent, onGrid(start + duration));
          if (!isGrace && (child(el, "rest") || child(el, "cue")))
            dropGraces(voiceKey);
          if (child(el, "cue")) break;
          const pause = readPause(el);
          if (pause !== null && !isGrace)
            content.pauses.push({
              kind: pause,
              start,
              end: onGrid(start + duration),
            });
          if (child(el, "rest")) break;
          for (const n of childrenNamed(el, "notations"))
            for (const d of childrenNamed(n, "dynamics"))
              pushDynamic(start, dynamicMark(d.children[0]?.name ?? "", null));
          if (child(el, "unpitched")) {
            throw new MusicXmlParseError(
              "note",
              "unpitched (percussion) notes are unsupported",
              where,
            );
          }
          const pitchEl = child(el, "pitch");
          if (!pitchEl)
            throw new MusicXmlParseError(
              "note",
              "a note with neither <pitch> nor <rest>",
              where,
            );
          if (!isGrace && !(duration > 0))
            throw new MusicXmlParseError(
              "duration",
              "a sounding note needs a positive duration",
              where,
            );
          const step = childText(pitchEl, "step") ?? "";
          if (!isStep(step))
            throw new MusicXmlParseError(
              "step",
              `invalid step "${step}"`,
              where,
            );
          const alterText = childText(pitchEl, "alter") ?? "0";
          const alter = num(alterText, "alter", where);
          if (!Number.isInteger(alter)) {
            throw new MusicXmlParseError(
              "alter",
              `microtonal alteration ${alter} is unsupported`,
              where,
            );
          }
          const octave = int(childText(pitchEl, "octave"), "octave", where);
          const pitch =
            (octave + 1) * 12 + STEP_PC[step] + alter + transposeSemis;
          if (pitch < 0 || pitch > 127) {
            throw new MusicXmlParseError(
              "pitch",
              `${step}${octave} is outside the MIDI range`,
              where,
            );
          }
          const staff = int(childText(el, "staff") ?? "1", "staff", where);
          if (staff < 1)
            throw new MusicXmlParseError(
              "staff",
              `invalid staff ${staff}`,
              where,
            );
          staves = Math.max(staves, staff);
          const ties = [
            ...childrenNamed(el, "tie"),
            ...childrenNamed(el, "notations").flatMap((n) =>
              childrenNamed(n, "tied"),
            ),
          ].map((t) => t.attrs.type);
          const dyn = el.attrs.dynamics;
          // Only what is written right before this note leads to it.
          const before = measures.at(-1);
          const leads = (g: RawGrace): boolean =>
            g.bar === measures.length
              ? Math.abs(g.pos - start) < EPS
              : g.bar === measures.length - 1 &&
                start < EPS &&
                before !== undefined &&
                g.pos > before.length - EPS &&
                before.backwardRepeat === null &&
                !before.endingStop;
          const notations = readNotations(el);
          const waiting = graces.get(voiceKey) ?? [];
          let leading: RawGrace[] = [];
          if (graceEl) {
            // Drawn with the main note it leads to, which its slurs are on too.
            waiting.push({
              pitch,
              slashed: graceEl.attrs.slash === "yes",
              slurs: notations.slurs,
              measure: content.number,
              bar: measures.length,
              pos: start,
            });
            graces.set(voiceKey, waiting);
          } else {
            leading = waiting.filter(leads);
            graces.set(
              voiceKey,
              waiting.filter((g) => !leads(g)),
            );
            dropGraces(voiceKey);
          }
          const raw: RawNote = {
            pos: start,
            duration,
            pitch,
            // A transposing part's written spelling is not the sounding pitch's.
            ...(transposeSemis === 0
              ? { spelling: { step, alter, octave } }
              : {}),
            staff,
            ...(voiceText !== undefined
              ? { voice: int(voiceText, "voice", where) }
              : {}),
            tieStart: ties.includes("start") || ties.includes("continue"),
            tieStop: ties.includes("stop") || ties.includes("continue"),
            hidden:
              el.attrs["print-object"] === "no" ||
              childText(el, "notehead") === "none",
            written: { step, alter, octave },
            playing: readSigns(
              el,
              divisions,
              TYPE_BEATS[childText(el, "type") ?? ""],
            ),
            passes: readPassesOnly(el),
            graceIndex,
            velocity:
              dyn === undefined
                ? null
                : velocityFromPercent(num(dyn, "note", where)),
            notations,
            grace: leading.map((g) => ({
              interval: g.pitch - pitch,
              slashed: g.slashed,
            })),
            secondVoice: false,
            chord: chordCount,
          };
          content.notes.push(raw);
          chord.push(raw);
          const shared = chordSigns(chord.map((n) => n.playing));
          for (const n of chord) n.playing = { ...n.playing, ...shared };
          if (isGrace) break;
          for (const from of [...leading, notations])
            for (const end of from.slurs)
              content.slurs.push({
                ...end,
                note: raw,
                measure: content.number,
              });
          break;
        }
        case "backup": {
          cursor = landing(cursor - beats(el, "duration"));
          if (cursor < -EPS)
            throw new MusicXmlParseError(
              "backup",
              "moves before the start of the measure",
              where,
            );
          cursor = Math.max(cursor, 0);
          break;
        }
        case "forward": {
          cursor = landing(cursor + beats(el, "duration"));
          extent = Math.max(extent, cursor);
          break;
        }
        case "direction": {
          const pos = cursor + offsetOf(el);
          const sound = child(el, "sound");
          const types = childrenNamed(el, "direction-type").flatMap(
            (t) => t.children,
          );
          const ofAccent = types.some(
            (d) =>
              d.name === "dynamics" && isAccentMark(d.children[0]?.name ?? ""),
          );
          const hasSoundTempo = sound
            ? readSound(sound, pos, { ofAccent })
            : false;
          const staff = Number(childText(el, "staff") ?? "1");
          const said = readWords(el, statesTempo(el));
          if (said) content.words.push({ pos, staff, data: said });
          const stated =
            sound?.attrs.dynamics === undefined
              ? null
              : velocityFromPercent(num(sound.attrs.dynamics, "sound", where));
          for (const d of types) {
            const id = d.attrs.number ?? "1";
            const { type } = d.attrs;
            if (d.name === "dynamics") {
              const mark = d.children[0]?.name ?? "";
              pushDynamic(pos, dynamicMark(mark, stated));
              if (isDynamicMark(mark)) content.marks.push({ pos, staff, mark });
            } else if (d.name === "wedge") {
              const opens = type === "crescendo" || type === "diminuendo";
              if (!opens && type !== "stop") continue;
              pushDynamic(
                pos,
                opens
                  ? { kind: "hairpin", louder: type === "crescendo", id }
                  : { kind: "hairpin-end", id },
              );
              content.wedges.push({
                type: opens ? "start" : "stop",
                number: id,
                pos,
                staff,
                direction: opens ? type : null,
                measure: content.number,
              });
            } else if (d.name === "dashes") {
              if (type === "start") pushDynamic(pos, { kind: "dashes", id });
              else if (type === "stop")
                pushDynamic(pos, { kind: "dashes-end", id });
            } else if (d.name === "pedal") {
              const mark = pedalMarkType(d);
              if (mark !== null) content.pedal.push({ pos, type: mark });
            } else if (d.name === "metronome" && !hasSoundTempo) {
              const bpm = metronomeBpm(d, where);
              if (bpm !== null) content.tempos.push({ pos, bpm });
            } else if (d.name === "words") {
              const swing = swingFromWords(d.text);
              if (swing) content.swingWords.push(swing);
              pushDynamic(pos, dynamicWords(d.text));
            }
          }
          break;
        }
        case "sound": {
          readSound(el, cursor);
          break;
        }
        case "harmony": {
          content.harmonies.push({
            pos: cursor + offsetOf(el),
            data: readHarmony(el, where),
          });
          break;
        }
        case "barline": {
          const repeat = child(el, "repeat");
          if (repeat) {
            const dir = repeat.attrs.direction;
            if (dir === "forward") content.forwardRepeat = true;
            else if (dir === "backward") {
              content.backwardRepeat =
                repeat.attrs.times === undefined
                  ? 2
                  : int(repeat.attrs.times, "repeat", where);
            } else {
              throw new MusicXmlParseError(
                "repeat",
                `invalid direction "${dir ?? ""}"`,
                where,
              );
            }
          }
          const ending = child(el, "ending");
          if (ending) {
            const type = ending.attrs.type;
            if (type === "start")
              content.endingStart = endingNumbers(ending.attrs.number, where);
            else if (type === "stop" || type === "discontinue")
              content.endingStop = true;
            else
              throw new MusicXmlParseError(
                "ending",
                `invalid type "${type ?? ""}"`,
                where,
              );
          }
          break;
        }
        default:
          // print, figured-bass, bookmark, link, grouping, … — no timing.
          break;
      }
    }

    shareChordSigns(chord);
    content.length =
      implicit || barLength === null ? extent : Math.max(extent, barLength);
    measures.push(content);
  }
  for (const voice of [...graces.keys()]) dropGraces(voice);

  return {
    id: partId,
    name: info?.name,
    gmProgram: info?.gmProgram,
    staves,
    measures,
    skipped,
  };
}

function velocityFromPercent(pct: number): number {
  return Math.max(1, Math.min(127, Math.round((pct / 100) * FORTE_VELOCITY)));
}

/** `<metronome>` → quarter-note bpm, or null when it states no number. */
function metronomeBpm(el: XmlElement, where: Where): number | null {
  const unit = childText(el, "beat-unit");
  const perMinute = childText(el, "per-minute");
  if (unit === undefined || perMinute === undefined) return null; // a metric modulation
  const n = /\d+(?:\.\d+)?/.exec(perMinute);
  if (!n) return null;
  const UNIT_QUARTERS: Record<string, number> = {
    whole: 4,
    half: 2,
    quarter: 1,
    eighth: 0.5,
    "16th": 0.25,
    "32nd": 0.125,
  };
  const quarters = UNIT_QUARTERS[unit];
  if (quarters === undefined) {
    throw new MusicXmlParseError(
      "beat-unit",
      `unsupported metronome unit "${unit}"`,
      where,
    );
  }
  const dots = childrenNamed(el, "beat-unit-dot").length;
  const dotted = quarters * (2 - 1 / 2 ** dots);
  return Number(n[0]) * dotted;
}

// ---------------------------------------------------------------------------
// Repeat unrolling
// ---------------------------------------------------------------------------

/** Whether the next ending mark closes an ending, rather than begins one. */
const endsNext = (next: MeasureContent | undefined): boolean =>
  next !== undefined && !next.endingStart;

/**
 * The played order of measure indices: repeats taken `times` times, each volta
 * played on the passes its `number` names. `pass` is the time through.
 */
function playOrder(
  measures: readonly MeasureContent[],
  partId: string,
): { measure: number; pass: number }[] {
  // Each measure's ending numbers (the whole span of a volta), and whether it is
  // the last measure of its span.
  const ending: (number[] | null)[] = measures.map(() => null);
  const endingLast: boolean[] = measures.map(() => false);
  let open: number[] | null = null;
  measures.forEach((m, i) => {
    // MuseScore writes no end for an ending its bracket leaves open (a last
    // ending). A new repeated section starting is where it stops applying.
    // One whose stop is still to come does span the repeat.
    const next = measures.slice(i).find((l) => l.endingStart || l.endingStop);
    if (open && m.forwardRepeat && !m.endingStart && !endsNext(next)) {
      endingLast[i - 1] = true;
      open = null;
    }
    if (m.endingStart) {
      if (open) {
        throw new MusicXmlParseError("ending", "starts inside another ending", {
          measure: m.number,
          part: partId,
        });
      }
      open = m.endingStart;
    }
    ending[i] = open;
    if (m.endingStop) {
      if (!open) {
        throw new MusicXmlParseError("ending", "stops without a start", {
          measure: m.number,
          part: partId,
        });
      }
      endingLast[i] = true;
      open = null;
    }
  });
  if (open) {
    throw new MusicXmlParseError("ending", "never stops", {
      measure: measures.at(-1)?.number ?? null,
      part: partId,
    });
  }

  const order: { measure: number; pass: number }[] = [];
  const jumps = new Map<number, number>(); // backward-repeat index → jumps taken
  let repeatStart = 0;
  let pass = 1;
  let i = 0;
  let arrivedByJump = false;
  while (i < measures.length) {
    if (order.length > MAX_PLAYED_MEASURES) {
      throw new MusicXmlParseError(
        "repeat",
        "the repeat structure never ends",
        { part: partId },
      );
    }
    const m = measures[i]!;
    if (m.forwardRepeat && !arrivedByJump) {
      repeatStart = i;
      pass = 1;
    }
    arrivedByJump = false;
    const numbers = ending[i];
    if (numbers && !numbers.includes(pass)) {
      // Skip this volta's whole span.
      while (i < measures.length && !endingLast[i]) i++;
      i++;
      continue;
    }
    order.push({ measure: i, pass });
    if (m.backwardRepeat !== null) {
      const taken = jumps.get(i) ?? 0;
      if (taken < m.backwardRepeat - 1) {
        jumps.set(i, taken + 1);
        pass++;
        i = repeatStart;
        arrivedByJump = true;
        continue;
      }
      // Leaving the repeat: an un-marked later repeat starts after it.
      repeatStart = i + 1;
      pass = 1;
    } else if (numbers && endingLast[i]) {
      // The final volta, played through: the repeated section is over.
      repeatStart = i + 1;
      pass = 1;
    }
    i++;
  }
  return order;
}

// ---------------------------------------------------------------------------
// Signs on a placed note
// ---------------------------------------------------------------------------

/** What is written on one printed note; `rolled` is its rolled chord's id. */
function signsOf(n: RawNote, rolledPrefix: string): NoteSigns {
  const { articulations, ornament, fermata, rolled } = n.notations;
  // A roll is its chord's; chords at one moment share one when numbered alike.
  const group =
    rolled === null
      ? null
      : rolled.number !== null
        ? `${n.pos}:n${rolled.number}`
        : `${n.chord}`;
  return {
    ...(articulations.length > 0 ? { articulations } : {}),
    ...(ornament !== null ? { ornament } : {}),
    ...(n.grace.length > 0 ? { grace: n.grace } : {}),
    ...(group !== null ? { rolled: `${rolledPrefix}:${group}` } : {}),
    ...(fermata ? { fermata } : {}),
    ...(n.secondVoice ? { secondVoice: true } : {}),
  };
}

/**
 * A note's signs with those of a note tied to it: the signs of both, except the
 * voice, which is the one it was struck in.
 */
function tiedSigns(held: NoteSigns, next: NoteSigns): NoteSigns {
  const articulations = [
    ...new Set([...(held.articulations ?? []), ...(next.articulations ?? [])]),
  ];
  const grace = [...(held.grace ?? []), ...(next.grace ?? [])];
  const { secondVoice: _struckIn, ...rest } = next;
  return {
    ...rest,
    ...held,
    ...(articulations.length > 0 ? { articulations } : {}),
    ...(grace.length > 0 ? { grace } : {}),
  };
}

// ---------------------------------------------------------------------------
// Document
// ---------------------------------------------------------------------------

/** The Score track a part's staff is read into (staves count from 1). */
function trackIdOf(part: PartContent, staff: number): string {
  return part.staves > 1 ? `${part.id}-s${staff}` : part.id;
}

/** The usual numbering of voices: 1–4 on the first staff, 5–8 on the next, … */
const VOICES_PER_STAFF = 4;

/**
 * The staff a note's voice belongs to, which is the hand that plays it.
 *
 * Only the usual numbering tells ({@link VOICES_PER_STAFF}): there a voice keeps
 * its number, and its staff, wherever it is printed. Other documents number the
 * voices anew on each staff or in each bar, so a number says nothing of a hand,
 * and the staff a note is printed on is all there is to go by. The usual
 * numbering is known by the busiest voice of every staff being its first.
 */
function voiceStaff(part: PartContent): (note: RawNote) => number {
  const counts = new Map<number, Map<number | undefined, number>>();
  for (const { staff, voice } of part.measures.flatMap((m) => m.notes)) {
    const voices = counts.get(staff) ?? new Map<number | undefined, number>();
    counts.set(staff, voices);
    voices.set(voice, (voices.get(voice) ?? 0) + 1);
  }
  const home = (voice: number): number =>
    Math.floor((voice - 1) / VOICES_PER_STAFF) + 1;
  const usual = [...counts].every(([staff, voices]) => {
    const [busiest] = [...voices].reduce((a, b) => (b[1] > a[1] ? b : a));
    return busiest === (staff - 1) * VOICES_PER_STAFF + 1;
  });
  return ({ staff, voice }) => {
    if (!usual || voice === undefined) return staff;
    const own = home(voice);
    return own >= 1 && own <= part.staves ? own : staff;
  };
}

/** The Score plus what the document holds beside it. */
export interface ParsedMusicXml {
  score: Score;
  composer: string | null;
  /** The document as printed, and the order its bars are played in. */
  notation: SourceNotation;
  /** The signs left out because their other half is missing. */
  skipped: SkippedSign[];
}

/** Parse a MusicXML document; throws {@link MusicXmlParseError}. */
export function parseMusicXmlDocument(xml: string): ParsedMusicXml {
  const doc = parseXml(xml);
  if (!doc.ok)
    throw new MusicXmlParseError(
      "document",
      `not well-formed XML: ${doc.message}`,
    );
  const root = doc.elements.find((e) => e.name.startsWith("score-"));
  if (!root || root.name !== "score-partwise") {
    throw new MusicXmlParseError(
      root?.name ?? "document",
      root
        ? "only score-partwise documents are supported"
        : "no <score-partwise> root element",
    );
  }

  // --- Header ----------------------------------------------------------
  const work = child(root, "work");
  const title =
    (work && childText(work, "work-title")) ||
    childText(root, "movement-title") ||
    undefined;
  const ident = child(root, "identification");
  const composer =
    (ident &&
      childrenNamed(ident, "creator").find((c) => c.attrs.type === "composer")
        ?.text) ||
    null;

  // --- Part list -------------------------------------------------------
  const infos = new Map<string, PartInfo>();
  const partList = child(root, "part-list");
  for (const sp of partList ? childrenNamed(partList, "score-part") : []) {
    const id = sp.attrs.id;
    if (!id) continue;
    const info: PartInfo = {};
    const name = childText(sp, "part-name");
    if (name) info.name = name;
    const program = childText(
      child(sp, "midi-instrument") ?? sp,
      "midi-program",
    );
    if (program !== undefined) {
      info.gmProgram =
        int(program, "midi-program", { measure: null, part: id }) - 1;
    }
    infos.set(id, info);
  }

  const parts = childrenNamed(root, "part").map((p) =>
    readPart(p, infos.get(p.attrs.id ?? "")),
  );
  if (parts.length === 0)
    throw new MusicXmlParseError("score-partwise", "no <part>");
  const measureCount = parts[0]!.measures.length;
  for (const p of parts) {
    if (p.measures.length !== measureCount) {
      throw new MusicXmlParseError(
        "part",
        `has ${p.measures.length} measures, the first part has ${measureCount}`,
        { part: p.id },
      );
    }
  }

  // --- Timeline: shared measure lengths, unrolled order ----------------
  const lengths = Array.from({ length: measureCount }, (_, i) =>
    Math.max(...parts.map((p) => p.measures[i]!.length)),
  );
  // Repeats are a score-wide structure; the first part's barlines carry it.
  const played = playOrder(parts[0]!.measures, parts[0]!.id);
  const order = played.map((o) => o.measure);
  const instanceStart: number[] = [];
  let total = 0;
  for (const idx of order) {
    instanceStart.push(total);
    total += lengths[idx]!;
  }

  // An implicit opening bar is a pickup (anacrusis).
  const pickupBeats =
    parts[0]!.measures[0]?.implicit && order[0] === 0 ? lengths[0]! : 0;

  // --- Score-wide events (deduped across parts) ------------------------
  const tempoAt = new Map<number, number>();
  const timeSigs: TimeSigEvent[] = [];
  const keys: { beat: number; key: KeySignature }[] = [];
  const swings: Swing[] = [];
  let sawSwingElement = false;
  let sawStraight = false;
  const swingWords: Swing[] = [];
  const harmonies: RawHarmony[] = [];

  order.forEach((idx, k) => {
    const at = instanceStart[k]!;
    for (const p of parts) {
      const m = p.measures[idx]!;
      for (const t of m.tempos)
        if (!tempoAt.has(at + t.pos)) tempoAt.set(at + t.pos, t.bpm);
      if (m.time && !timeSigs.some((s) => Math.abs(s.beat - at) < EPS)) {
        timeSigs.push({ beat: at, ...m.time });
      }
      if (m.key && !keys.some((e) => Math.abs(e.beat - at) < EPS))
        keys.push({ beat: at, key: m.key });
      for (const s of m.swings) {
        sawSwingElement = true;
        // The Score has one swing feel for the whole piece: straight bars and
        // swung bars in one document cannot both be played as written.
        if (s.swing === "straight") sawStraight = true;
        else swings.push(s.swing);
        if (sawStraight && swings.length > 0) {
          throw new MusicXmlParseError(
            "swing",
            "a change between straight and swing mid-piece is unsupported",
            {
              measure: m.number,
              part: p.id,
            },
          );
        }
      }
      swingWords.push(...m.swingWords);
      for (const h of m.harmonies)
        harmonies.push({ pos: at + h.pos, data: h.data });
    }
  });

  // The `<swing>` element is authoritative; the words are a fallback only when
  // the document carries none.
  const allSwings = sawSwingElement ? swings : swingWords;
  const swing = allSwings[0];
  if (
    swing &&
    allSwings.some((s) => s.unit !== swing.unit || s.ratio !== swing.ratio)
  ) {
    throw new MusicXmlParseError(
      "swing",
      "a swing change mid-piece is unsupported",
    );
  }

  let tempoMap: TempoEvent[] = [...tempoAt.entries()]
    .map(([beat, bpm]) => ({ beat, bpm }))
    .sort((a, b) => a.beat - b.beat)
    // Collapse repeats of the same tempo (each repeated measure restates it).
    .filter((t, i, all) => i === 0 || all[i - 1]!.bpm !== t.bpm);
  if (tempoMap.length === 0) tempoMap = [{ beat: 0, bpm: DEFAULT_BPM }];
  const barHolds = Array.from({ length: measureCount }, (_, i): Hold[] =>
    holdsOf(
      parts.flatMap((p) => p.measures[i]!.pauses),
      parts.flatMap((p) => p.measures[i]!.notes.map((n) => n.pos)),
    ),
  );
  order.forEach((idx, k) => {
    const at = instanceStart[k]!;
    for (const h of barHolds[idx]!)
      tempoMap = holdTempo(
        tempoMap,
        { ...h, start: at + h.start, end: at + h.end },
        total,
      );
  });
  // Two held notes in a row are one slower stretch.
  tempoMap = tempoMap.filter((t, i) => tempoMap[i - 1]?.bpm !== t.bpm);
  const bpmAt = (beat: number): number =>
    (tempoMap.filter((t) => t.beat <= beat + EPS).at(-1) ?? tempoMap[0]!).bpm;

  let timeSigMap = timeSigs
    .sort((a, b) => a.beat - b.beat)
    .filter(
      (t, i, all) =>
        i === 0 ||
        all[i - 1]!.numerator !== t.numerator ||
        all[i - 1]!.denominator !== t.denominator,
    );
  if (timeSigMap.length === 0)
    timeSigMap = [{ beat: 0, numerator: 4, denominator: 4 }];

  keys.sort((a, b) => a.beat - b.beat);
  const keyEvents = keys.filter(
    (e, i) =>
      i === 0 ||
      e.key.tonic !== keys[i - 1]!.key.tonic ||
      e.key.mode !== keys[i - 1]!.key.mode,
  );

  // --- Tracks and notes ------------------------------------------------
  const tracks: TrackMeta[] = [];
  const notes: Note[] = [];
  // Staves are printed in the part list's order, not the parts'.
  const printedParts = [...infos.keys()].flatMap((id) =>
    parts.filter((p) => p.id === id),
  );
  /** How many staves are printed above each part's. */
  const stavesAbove = new Map<PartContent, number>();
  printedParts.reduce((above, p) => {
    stavesAbove.set(p, above);
    return above + p.staves;
  }, 0);
  const pedalEvents: PedalEvent[] = [];
  const signAnnotations: Annotation[] = [];
  const skipped: SkippedSign[] = parts.flatMap((p) => p.skipped);
  for (const p of parts) {
    const handOf = voiceStaff(p);
    markSecondVoices(p.measures, handOf);
    const above = stavesAbove.get(p);
    const trackId = (staff: number): string => trackIdOf(p, staff);
    const trackName = (staff: number): string | undefined => {
      if (p.staves === 1) return p.name;
      const label =
        p.staves === 2 ? (staff === 1 ? "RH" : "LH") : `staff ${staff}`;
      return p.name ? `${p.name} ${label}` : label;
    };

    // Lay the part's notes, and what is written around them, out on the
    // unrolled timeline.
    const placed: { raw: RawNote; start: number; bar: number }[] = [];
    const dynamicEvents: { beat: number; event: DynamicEvent }[] = [];
    const fifths: { beat: number; fifths: number }[] = [];
    played.forEach(({ measure, pass }, k) => {
      const at = instanceStart[k]!;
      const m = p.measures[measure]!;
      for (const d of m.dynamics)
        dynamicEvents.push({ beat: at + d.pos, event: d.event });
      if (m.fifths !== null) fifths.push({ beat: at, fifths: m.fifths });
      for (const n of [...m.notes].sort((a, b) => a.pos - b.pos))
        if (n.passes === null || n.passes.includes(pass))
          placed.push({ raw: n, start: at + n.pos, bar: k });
    });
    const dynamics = dynamicsOf(dynamicEvents);

    // Merge ties: a tie-stop continues the open note of the same pitch on the
    // same staff that ends where it starts — its own voice's first, as two
    // voices may hold the same key.
    const open = new Map<string, Note[]>();
    const merged: PlayedNote[] = [];
    // The Score note each printed note of each played bar became part of.
    const became = order.map(() => new Map<RawNote, Note>());
    for (const { raw: n, start, bar } of placed) {
      const key = `${n.staff}:${n.pitch}`;
      const held = (open.get(key) ?? []).filter((o) => endOf(o) > start - EPS);
      const ending = n.tieStop
        ? held.filter((o) => Math.abs(endOf(o) - start) < EPS)
        : [];
      const prev = ending.find((o) => o.voice === n.voice) ?? ending[0];
      const signs = signsOf(n, `${p.id}:${bar}`);
      let note: Note;
      if (prev) {
        // A sign on a later notehead begins there.
        const whole = merged.find((m) => m.note === prev)!;
        const { ornament, slides, release } = n.playing;
        whole.signs = {
          ...whole.signs,
          ornament:
            whole.signs.ornament ??
            (ornament && { ...ornament, from: prev.duration }),
          slides: [...whole.signs.slides, ...slides],
          release,
        };
        prev.duration += n.duration;
        prev.signs = tiedSigns(prev.signs ?? {}, signs);
        note = prev;
      } else {
        note = {
          id: "",
          pitch: n.pitch,
          ...(n.spelling ? { spelling: n.spelling } : {}),
          start,
          duration: n.duration,
          velocity:
            n.velocity ??
            Math.min(
              Math.max(dynamics.velocityAt(start) + n.playing.accent, 1),
              127,
            ),
          track: trackId(handOf(n)),
          ...(n.voice !== undefined ? { voice: n.voice } : {}),
          ...(above !== undefined ? { staff: above + n.staff } : {}),
          signs,
        };
        merged.push({
          note,
          written: n.written,
          staff: n.staff,
          bar,
          hidden: n.hidden,
          signs: n.playing,
          grace: n.graceIndex,
          delay: 0,
          graceLength: null,
        });
      }
      became[bar]!.set(n, note);
      const rest = held.filter((o) => o !== prev);
      open.set(key, n.tieStart ? [...rest, note] : rest);
    }
    const partNotes = performNotes(merged, {
      bpmAt,
      fifthsAt: (beat) =>
        fifths.filter((f) => f.beat <= beat + EPS).at(-1)?.fifths ?? 0,
    }).map((m) => m.note);

    const sounding = new Set(partNotes);
    /** An engraving copy is the note that holds its key. */
    const soundingAs = (note: Note | undefined): Note | undefined =>
      note === undefined || sounding.has(note)
        ? note
        : partNotes.find(
            (n) =>
              n.pitch === note.pitch &&
              n.staff === note.staff &&
              n.start < note.start + EPS &&
              endOf(n) > note.start - EPS,
          );
    const beatOf = (pass: number, pos: number): number =>
      Math.max(0, instanceStart[pass]! + pos);

    const slurs = pairEnds(
      p.measures.map((m) => m.slurs),
      order,
      (e) => e.note.pos,
    );
    slurs.pairs.forEach(({ start, stop }, i) => {
      const from = beatOf(start.pass, start.end.note.pos);
      const to = beatOf(stop.pass, stop.end.note.pos);
      // Nothing to join on one beat: a grace note's slur to its own main note.
      if (to - from < EPS) return;
      const first = soundingAs(became[start.pass]!.get(start.end.note));
      const last = soundingAs(became[stop.pass]!.get(stop.end.note));
      // On a note of another pass, or on one drawn for a trill.
      if (!first || !last) return;
      const id = `${p.id}:${i}`;
      const add = (note: Note, end: "start" | "stop", beat: number): void => {
        const at = beat - note.start;
        note.signs = {
          ...note.signs,
          slurs: [
            ...(note.signs?.slurs ?? []),
            { id, end, ...(at > EPS ? { at } : {}) },
          ],
        };
      };
      add(first, "start", from);
      // Onto a note held by a tie, it lasts as long as that piece of it.
      const held = to - last.start > EPS;
      add(last, "stop", held ? to + stop.end.note.duration : to);
    });
    for (const n of partNotes)
      if (Object.keys(n.signs ?? {}).length === 0) delete n.signs;

    const used = new Set(partNotes.map((n) => n.track));
    for (let staff = 1; staff <= p.staves; staff++) {
      const id = trackId(staff);
      if (!used.has(id)) continue;
      const name = trackName(staff);
      tracks.push({
        id,
        ...(name ? { name } : {}),
        ...(p.gmProgram !== undefined ? { gmProgram: p.gmProgram } : {}),
      });
    }
    notes.push(...partNotes);

    const partTracks = tracks.filter((t) => used.has(t.id)).map((t) => t.id);
    // A part's pedal is one pedal, whichever staff it is printed under.
    const pedal = playPedal(
      order.map((idx, k) => ({
        marks: p.measures[idx]!.pedal,
        start: instanceStart[k]!,
        end: instanceStart[k]! + lengths[idx]!,
        jumps: k + 1 < order.length && order[k + 1] !== idx + 1,
      })),
    );
    for (const e of pedal)
      for (const track of partTracks)
        pedalEvents.push({ track, beat: Math.max(0, e.beat), down: e.down });

    // What belongs to a moment: on the staff it is printed by, when that one has
    // notes.
    const target = (staff: number): { track: string } | undefined => {
      const track = used.has(trackId(staff)) ? trackId(staff) : partTracks[0];
      return track === undefined ? undefined : { track };
    };
    const at = (k: number, pos: number): number =>
      Math.min(total, Math.max(0, instanceStart[k]! + pos));
    const marks = order
      .flatMap((idx, k) =>
        p.measures[idx]!.marks.map((m) => ({ ...m, beat: at(k, m.pos) })),
      )
      .sort((a, b) => a.beat - b.beat);
    const levels = marks.filter((m) => setsLevel(m.mark));
    for (const m of marks) {
      const until = setsLevel(m.mark)
        ? (levels.find((l) => l.beat > m.beat + EPS)?.beat ?? total)
        : m.beat;
      signAnnotations.push({
        type: "dynamic",
        start: m.beat,
        end: until,
        target: target(m.staff),
        data: { mark: m.mark },
        source: "authored",
      } satisfies DynamicAnnotation);
    }

    const wedges = pairEnds(
      p.measures.map((m) => m.wedges),
      order,
      (e) => e.pos,
    );
    for (const { start, stop } of wedges.pairs) {
      const from = at(start.pass, start.end.pos);
      const to = at(stop.pass, stop.end.pos);
      if (to - from < EPS) continue;
      signAnnotations.push({
        type: "hairpin",
        start: from,
        end: to,
        target: target(start.end.staff),
        data: { direction: start.end.direction! },
        source: "authored",
      } satisfies HairpinAnnotation);
    }

    order.forEach((idx, k) => {
      for (const w of p.measures[idx]!.words) {
        const beat = at(k, w.pos);
        // The tempo is the whole score's: said by two parts, it is said once.
        const whole = w.data.about === "tempo";
        if (
          whole &&
          signAnnotations.some(
            (a) =>
              a.type === "direction" &&
              Math.abs(a.start - beat) < EPS &&
              (a.data as DirectionData).text === w.data.text,
          )
        )
          continue;
        signAnnotations.push({
          type: "direction",
          start: beat,
          end: beat,
          ...(whole ? {} : { target: target(w.staff) }),
          data: w.data,
          source: "authored",
        } satisfies DirectionAnnotation);
      }
    });

    for (const e of slurs.unpaired)
      skipped.push({ element: "slur", measure: e.measure, part: p.id });
    for (const e of wedges.unpaired)
      skipped.push({ element: "wedge", measure: e.measure, part: p.id });
  }
  pedalEvents.sort((a, b) => a.beat - b.beat);
  signAnnotations.sort((a, b) => a.start - b.start);

  const counters = new Map<string, number>();
  notes.sort((a, b) => a.start - b.start || a.pitch - b.pitch);
  for (const n of notes) {
    const i = counters.get(n.track) ?? 0;
    counters.set(n.track, i + 1);
    n.id = `${n.track}-n${i}`;
  }

  // --- Annotations -----------------------------------------------------
  const end = Math.max(total, ...notes.map((n) => n.start + n.duration));
  harmonies.sort((a, b) => a.pos - b.pos);
  const chordAnnotations: ChordAnnotation[] = [];
  harmonies.forEach((h, i) => {
    // The same chord stated by two parts at one beat is one chord.
    if (i > 0 && Math.abs(harmonies[i - 1]!.pos - h.pos) < EPS) return;
    if (!h.data) return;
    const next = harmonies.slice(i + 1).find((x) => x.pos > h.pos + EPS);
    chordAnnotations.push({
      type: "chord",
      start: h.pos,
      end: next ? next.pos : end,
      data: h.data,
      source: "authored",
    });
  });
  const keyAnnotations: Annotation[] = keyEvents.map((e, i) => ({
    type: "key",
    start: e.beat,
    end: i + 1 < keyEvents.length ? keyEvents[i + 1]!.beat : end,
    data: e.key,
    source: "authored",
  }));

  // A sign does not make the song longer than its notes, keys and chords do.
  const contentEnd =
    keyAnnotations.length + chordAnnotations.length > 0
      ? end
      : Math.max(0, ...notes.map((n) => n.start + n.duration));
  for (const a of signAnnotations) {
    a.start = Math.min(a.start, contentEnd);
    a.end = Math.min(a.end, contentEnd);
  }

  const score: Score = {
    meta: {
      ...(title ? { title } : {}),
      ...(keyEvents[0] ? { key: keyEvents[0].key } : {}),
      ...(pickupBeats > 0 ? { pickupBeats } : {}),
      ...(swing && swing.ratio !== 1 ? { swing } : {}),
    },
    tracks,
    tempoMap,
    timeSigMap,
    notes,
    annotations: [...keyAnnotations, ...chordAnnotations, ...signAnnotations],
    pedalEvents,
  };
  return {
    score,
    composer,
    skipped,
    notation: {
      xml,
      title: title || null,
      composer,
      passes: order.map((measure, k) => ({
        measure,
        startBeat: instanceStart[k]!,
      })),
      staffTracks: printedParts.flatMap((p) =>
        Array.from({ length: p.staves }, (_, i) => trackIdOf(p, i + 1)),
      ),
    },
  };
}

/**
 * Compile a MusicXML document's text into a Score and its notation. The
 * `SonataDocument.Source` compile: `raw` is the document text the source's
 * hydrate fetched.
 */
export function compileMusicXml(raw: unknown): CompiledSource {
  if (typeof raw !== "string") {
    throw new Error(
      `[musicxml source] compileMusicXml() expected the document text, got ${typeof raw}`,
    );
  }
  const { score, notation } = parseMusicXmlDocument(raw);
  return { score, notation };
}

/** A MusicXML document's Score alone. */
export function parseMusicXml(xml: string): Score {
  return parseMusicXmlDocument(xml).score;
}

/** The library song metadata a MusicXML document carries. */
export interface MusicXmlSongMeta {
  /** The document's work / movement title, or null when it names none. */
  title: string | null;
  composer: string | null;
  durationSec: number;
  endBeat: number;
  /** The signs the reader left out, for the import to log. */
  skipped: SkippedSign[];
}

/** Parse a MusicXML document for the metadata the library row stores. */
export function deriveMusicXmlSongMeta(xml: string): MusicXmlSongMeta {
  const { score, composer, skipped } = parseMusicXmlDocument(xml);
  const endBeat = scoreEndBeat(score);
  return {
    title: score.meta.title ?? null,
    composer,
    durationSec: beatToSeconds(score, endBeat),
    endBeat,
    skipped,
  };
}

/** A song title from a file name: the name without its MusicXML extension. */
export function titleFromFileName(fileName: string): string {
  return fileName.replace(/\.(musicxml|mxl|xml)$/i, "");
}
