import { mergedId } from "./helpers";
import type { Score } from "./types";

/** One pass over a printed bar: the bar's index, and the Score beat it starts at. */
export interface PrintedPass {
  /** Index of the printed bar in document order (0 = the first bar printed). */
  measure: number;
  startBeat: number;
}

/**
 * The written notation a source's document holds, beside the Score compiled
 * from it. `passes` is the only link between what plays (Score beats) and what
 * is printed: a repeat is two passes over the same bar.
 */
export interface SourceNotation {
  /** The document: uncompressed MusicXML. */
  xml: string;
  /** What the document calls itself, for the head of the sheet. */
  title: string | null;
  composer: string | null;
  /** The played order, by ascending `startBeat`. */
  passes: readonly PrintedPass[];
  /**
   * The Score track each printed staff is for, top to bottom (`staffTracks[0]`
   * is staff 1). A staff with no note names a track the Score does not list. A
   * note printed on it may be another track's: `Note.staff` says where one is.
   */
  staffTracks: readonly string[];
}

/** What a sheet is engraved from: a document's notation and the song's transpose. */
export interface PrintedScore extends SourceNotation {
  /** Semitones the Score was shifted by, and the engraving must be. */
  transpose: number;
}

/** What a source's raw input compiles to. */
export interface CompiledSource {
  score: Score;
  /** `null`: this source holds no written notation (MIDI, chords, tabs). */
  notation: SourceNotation | null;
}

/**
 * The notation of a song merged from `compiled` (in `mergeScores` order), or
 * `null` when no document prints it all: only the one source giving notes can.
 */
export function songNotation(
  compiled: readonly CompiledSource[],
): SourceNotation | null {
  const layer = compiled.findIndex((c) => c.score.notes.length > 0);
  const notation = compiled[layer]?.notation ?? null;
  if (notation === null) return null;
  if (compiled.some((c, i) => i !== layer && c.score.notes.length > 0))
    return null;
  return {
    ...notation,
    staffTracks: notation.staffTracks.map((id) =>
      mergedId(id, layer, compiled.length),
    ),
  };
}
