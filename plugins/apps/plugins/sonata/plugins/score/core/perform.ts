/**
 * The performance of a Score: what the audio plays and the falling-note views
 * draw, as opposed to the written beats the staff, the analyzers and the cursor
 * read. Two transforms, both identities when the score does not ask for them:
 * swing (`swing.ts`) and the notes' own `strikes`.
 */
import { swingScore } from "./swing";
import type { Note, Score } from "./types";

/** A note as the strikes it is played with. The first keeps the note's id. */
function strikesOf({ strikes, ...note }: Note): Note[] {
  if (strikes === undefined) return [note];
  const { spelling, ...unspelled } = note;
  const asWritten = strikes.findIndex((s) => s.semitones === 0);
  return strikes.map(({ after, duration, semitones }, i) => ({
    ...(semitones === 0 ? note : unspelled),
    id: i === 0 ? note.id : `${note.id}~${i}`,
    pitch: note.pitch + semitones,
    start: note.start + after,
    duration,
    ...(after !== 0 ? { offBeat: after } : {}),
    ...(semitones === 0 && i > asWritten ? { restrike: true } : {}),
  }));
}

/**
 * The Score with every note replaced by its strikes, sorted by start. Returns
 * `score` itself when every note is struck as written.
 */
export function strikeScore(score: Score): Score {
  if (!score.notes.some((n) => n.strikes !== undefined)) return score;
  return {
    ...score,
    notes: score.notes.flatMap(strikesOf).sort((a, b) => a.start - b.start),
  };
}

/**
 * The Score as it sounds: swung, then struck. The strikes come last, so they
 * keep their speed on a swung beat.
 */
export function performScore(score: Score): Score {
  return strikeScore(swingScore(score));
}
