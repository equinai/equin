import type {
  Note,
  PrintedPass,
  PrintedScore,
  Score,
} from "@plugins/apps/plugins/sonata/plugins/score/core";
import type { SheetContent, SheetNote } from "./sheet";

/**
 * How far (beats) a printed onset may stand from the Score's and still be the
 * same one. Both add up the document's own `<duration>`s, but where a voice
 * overruns its bar by a rounded tuplet the next voice starts late, and the two
 * readers round that start differently (seen: 0.02). The nearest note wins, so
 * the margin can be as wide as the shortest note written, a 128th.
 */
const ONSET_TOLERANCE = 1 / 32;
/** Two onsets closer than this are one instant. */
const SAME = 1e-4;

/** One time a printed note is played: a repeated bar's notes have several. */
export interface PrintedStrike {
  readonly note: SheetNote;
  /** Index into `PrintedScore.passes`. */
  readonly pass: number;
  /** The Score beats it is lit for. */
  readonly start: number;
  readonly end: number;
}

export interface ScoreLink {
  /**
   * The strikes of each Score note, by its id, in order: one, or one per
   * notehead of a tie.
   */
  readonly strikes: ReadonlyMap<string, readonly PrintedStrike[]>;
  /**
   * Strikes the Score has no note for. Empty for a document read right: grace
   * notes and cues, which do not play, are not listed.
   */
  readonly unplayed: readonly PrintedStrike[];
  /**
   * Notes on a printed staff's track that no notehead stands for. Empty for a
   * document read right. Notes on other tracks (voiced chords) are not listed.
   */
  readonly unprinted: readonly Note[];
}

/** The index of the pass playing at `beat`: the last one begun. */
export function passAt(passes: readonly PrintedPass[], beat: number): number {
  let lo = 0;
  let hi = passes.length - 1;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (passes[mid]!.startBeat <= beat + 1e-6) lo = mid;
    else hi = mid - 1;
  }
  return lo;
}

/**
 * Join what plays to what is printed: every printed note, on every pass over
 * its bar, with the Score note it is. Grace and cue notes have none. `score`
 * is the song document's (its transpose applied), `printed` the notation the
 * sheet was engraved from.
 */
export function linkScore(
  content: SheetContent,
  printed: PrintedScore,
  score: Pick<Score, "notes">,
): ScoreLink {
  const key = (track: string, pitch: number): string => `${track}\n${pitch}`;
  const tracks = new Set(printed.staffTracks);
  const played = new Map<string, Note[]>();
  for (const n of score.notes) {
    if (!tracks.has(n.track)) continue;
    const k = key(n.track, n.pitch);
    const list = played.get(k);
    if (list) list.push(n);
    else played.set(k, [n]);
  }
  for (const list of played.values()) list.sort((a, b) => a.start - b.start);

  const byBar = new Map<number, SheetNote[]>();
  for (const n of content.notes) {
    if (n.grace) continue;
    const list = byBar.get(n.bar);
    if (list) list.push(n);
    else byBar.set(n.bar, [n]);
  }
  // A full-size note has the first pick of a Score note it shares with a cue.
  for (const list of byBar.values())
    list.sort((a, b) => Number(a.cue) - Number(b.cue));
  // A multi-measure rest's later bars are printed by its first.
  const barOf = new Map<number, number>();
  content.bars.forEach((b, i) => barOf.set(b.index, i));

  const strikes = new Map<string, PrintedStrike[]>();
  const unplayed: PrintedStrike[] = [];
  const struck = new Set<string>();
  printed.passes.forEach((pass, p) => {
    const bar = barOf.get(pass.measure);
    if (bar === undefined) return;
    for (const note of byBar.get(bar) ?? []) {
      const start = pass.startBeat + note.beat;
      const strike: PrintedStrike = {
        note,
        pass: p,
        start,
        end: start + note.beats,
      };
      const track = printed.staffTracks[note.staff - 1];
      const found =
        track === undefined
          ? undefined
          : noteAt(played.get(key(track, note.midi)) ?? [], strike, struck);
      if (found === undefined) {
        if (!note.cue) unplayed.push(strike);
        continue;
      }
      struck.add(found.id);
      const list = strikes.get(found.id);
      if (list) list.push(strike);
      else strikes.set(found.id, [strike]);
    }
  });

  return {
    strikes,
    unplayed,
    unprinted: [...played.values()].flat().filter((n) => !struck.has(n.id)),
  };
}

/**
 * The note of one pitch and track (`notes`, by start) a strike is. A tied
 * notehead is the note still held; one that holds nothing (tied over from the
 * bar before the other ending) is struck like any other. That is the nearest
 * note beginning with it: two voices in unison begin together, so each
 * notehead takes one not struck yet, the one of its own length first.
 */
function noteAt(
  notes: readonly Note[],
  strike: PrintedStrike,
  struck: ReadonlySet<string>,
): Note | undefined {
  const held = strike.note.tied
    ? notes.find(
        (n) =>
          n.start < strike.start - ONSET_TOLERANCE &&
          n.start + n.duration > strike.start + ONSET_TOLERANCE,
      )
    : undefined;
  if (held !== undefined) return held;
  const late = (n: Note) => Math.abs(n.start - strike.start);
  const off = (n: Note) => Math.abs(n.start + n.duration - strike.end);
  let best: Note | undefined;
  for (const n of notes) {
    if (late(n) > ONSET_TOLERANCE || struck.has(n.id)) continue;
    if (best !== undefined) {
      const nearer = late(n) - late(best);
      if (nearer > SAME) continue;
      if (nearer >= -SAME && off(n) >= off(best)) continue;
    }
    best = n;
  }
  return best;
}
