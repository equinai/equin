/**
 * What a sheet prints besides its noteheads, stems and staff lines: signs, words
 * and lines, each where it stands. What they mean is for the reader of this.
 */

/** What a mark is, as the engraving tells it apart. */
export type SheetMarkKind =
  // Opening a line, and bars.
  | "brace"
  | "clef"
  | "key"
  | "meter"
  | "bar-number"
  | "barline"
  | "double-barline"
  | "final-barline"
  | "repeat-start"
  | "repeat-end"
  | "repeat-both"
  | "ending"
  | "repeat-mark"
  // On a note, or in its place.
  | "accidental"
  | "articulation"
  | "ornament"
  | "arpeggio"
  | "fermata"
  | "fingering"
  | "tremolo"
  | "flag"
  | "beam"
  | "dot"
  | "rest"
  | "bar-rest"
  | "multi-rest"
  | "tuplet"
  // Over time.
  | "slur"
  | "tie"
  | "let-ring"
  | "glissando"
  | "crescendo"
  | "diminuendo"
  | "octave"
  | "pedal"
  | "bracket"
  | "breath"
  | "caesura"
  // Words.
  | "dynamic"
  | "tempo"
  | "words"
  | "rehearsal"
  | "chord-symbol"
  | "lyrics";

/** A rectangle, in sheet units. */
export interface MarkBox {
  readonly x0: number;
  readonly y0: number;
  readonly x1: number;
  readonly y1: number;
}

/** One printed sign, word or line, and where its ink is in its system. */
export interface SheetMark {
  readonly kind: SheetMarkKind;
  /** The SMuFL code of each of its signs ("E262"), in the order drawn. */
  readonly glyphs: readonly string[];
  /**
   * What it writes, "" when nothing. A music sign among the words keeps its
   * SMuFL character; a meter reads "3/4" or "3+2/8", a
   * tuplet "3" or "3:2". A line break is a space.
   */
  readonly text: string;
  /** The note it is printed for (`SheetNote.id`), a group's first, if any. */
  readonly note: string | null;
  /** Its signs and words. */
  readonly boxes: readonly MarkBox[];
  /** Its strokes, along their middle: x and y by turns. */
  readonly lines: readonly (readonly number[])[];
}

/** Where a mark's ink is: all that finding it by a point takes. */
export type MarkInk = Pick<SheetMark, "boxes" | "lines">;

/** Everything `mark` covers. */
export function markBounds(mark: MarkInk): MarkBox {
  const xs = mark.boxes.flatMap((b) => [b.x0, b.x1]);
  const ys = mark.boxes.flatMap((b) => [b.y0, b.y1]);
  for (const line of mark.lines)
    line.forEach((v, i) => (i % 2 === 0 ? xs : ys).push(v));
  return {
    x0: Math.min(...xs),
    y0: Math.min(...ys),
    x1: Math.max(...xs),
    y1: Math.max(...ys),
  };
}

/** How far a point is from the ink of `mark`, in its own units; 0 on it. */
export function markDistance(
  mark: MarkInk,
  x: number,
  y: number,
): { box: number; line: number } {
  let box = Infinity;
  for (const b of mark.boxes)
    box = Math.min(
      box,
      Math.hypot(
        Math.max(b.x0 - x, 0, x - b.x1),
        Math.max(b.y0 - y, 0, y - b.y1),
      ),
    );
  let line = Infinity;
  for (const p of mark.lines)
    for (let i = 0; i + 3 < p.length; i += 2)
      line = Math.min(
        line,
        toSegment(x, y, p[i]!, p[i + 1]!, p[i + 2]!, p[i + 3]!),
      );
  return { box, line };
}

function toSegment(
  x: number,
  y: number,
  x0: number,
  y0: number,
  x1: number,
  y1: number,
): number {
  const [dx, dy] = [x1 - x0, y1 - y0];
  const length = dx * dx + dy * dy;
  const t =
    length === 0
      ? 0
      : Math.max(0, Math.min(1, ((x - x0) * dx + (y - y0) * dy) / length));
  return Math.hypot(x - x0 - t * dx, y - y0 - t * dy);
}
