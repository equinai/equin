import { SIGNS } from "@plugins/apps/plugins/sonata/plugins/primitives/plugins/sign-glossary/core";
import type { RollSign } from "@plugins/apps/plugins/sonata/plugins/piano-roll/plugins/marks/web";
import type {
  Note,
  Score,
} from "@plugins/apps/plugins/sonata/plugins/score/core";

export const isSecondVoice = (note: Note): boolean =>
  note.signs?.secondVoice === true;

export const hasSecondVoice = (score: Score): boolean =>
  score.notes.some(isSecondVoice);

/** The roll colours its bars: here they only say what they are when pointed at. */
export const secondVoiceSigns = (score: Score): RollSign[] =>
  score.notes.filter(isSecondVoice).map((note) => ({
    id: note.id,
    from: note.start,
    to: note.start + note.duration,
    layer: "under",
    lay: (space) => {
      const bar = space.noteToRect(note);
      return (
        bar && {
          drawing: null,
          boxes: [
            { x0: bar.x, y0: bar.y, x1: bar.x + bar.w, y1: bar.y + bar.h },
          ],
          lines: [],
          says: SIGNS.secondVoice,
        }
      );
    },
  }));
