/**
 * The performance of a Score: what the audio plays and the falling-note views
 * draw, as opposed to the written beats the staff, the analyzers and the cursor
 * read. Two transforms, both identities when the score does not ask for them:
 * swing (`swing.ts`) and the notes' own `strikes`.
 */
import { swingScore } from "./swing";
import type { Note, NoteSigns, Score } from "./types";

/**
 * A note as the strikes it is played with. The first keeps the note's id, and the
 * signs written on it: they are printed once. A fermata is on the longest, the
 * last of a trill's equal ones. Which voice it is in is true of all.
 */
function strikesOf({ strikes, ...note }: Note): Note[] {
  if (strikes === undefined) return [note];
  const { spelling, signs, ...bare } = note;
  const asWritten = strikes.findIndex((s) => s.semitones === 0);
  const longest = Math.max(...strikes.map((s) => s.duration));
  const held = strikes.findLastIndex((s) => s.duration > longest - 1e-6);
  return strikes.map(({ after, duration, semitones }, i) => ({
    ...bare,
    ...(semitones === 0 && spelling ? { spelling } : {}),
    ...strikeSigns(signs, after, i === 0, i === held),
    id: i === 0 ? note.id : `${note.id}~${i}`,
    pitch: note.pitch + semitones,
    start: note.start + after,
    duration,
    ...(after !== 0 ? { offBeat: after } : {}),
    ...(semitones === 0 && i > asWritten ? { restrike: true } : {}),
  }));
}

/** A note's signs on a strike `after` beats into it: a slur's end keeps its beat. */
function strikeSigns(
  signs: NoteSigns | undefined,
  after: number,
  first: boolean,
  held: boolean,
): Pick<Note, "signs"> {
  if (signs === undefined) return {};
  const { fermata, secondVoice, slurs, ...written } = signs;
  const here: NoteSigns = {
    ...(first ? written : {}),
    ...(first && slurs
      ? {
          slurs: slurs.map((s) =>
            s.at === undefined ? s : { ...s, at: s.at - after },
          ),
        }
      : {}),
    ...(held && fermata ? { fermata } : {}),
    ...(secondVoice ? { secondVoice } : {}),
  };
  return Object.keys(here).length === 0 ? {} : { signs: here };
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
