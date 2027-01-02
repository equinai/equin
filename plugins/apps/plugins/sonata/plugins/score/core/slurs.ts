/**
 * Slurs as spans over the display axis, paired from the ends the notes carry
 * (`NoteSigns.slurs`).
 *
 * It takes an {@link AxisScore}, not a bare `Score`, because an unrolled A–B loop
 * cuts slurs: a copy may hold one end of a slur, or none when the slur runs
 * through the whole loop. So slurs are paired once, on the song's own pass up to
 * B, and each copy repeats the part of them between A and B. For a song as
 * written, pass `songAxis(score)`.
 *
 * Give it every track: a slur may end on another staff, and with that staff's
 * notes left out its end would read as cut off by the loop. Leave tracks out of
 * the result instead.
 */
import { copyId, type AxisScore } from "./loop-timeline";
import type { Note } from "./types";

const EPS = 1e-6;

export interface SlurSpan {
  /** The slur's id on its notes. Each loop copy has its own span of it. */
  id: string;
  /** Its first note, or `null` when the loop cut it off. */
  from: Note | null;
  /** Its last note, or `null` when the loop cut it off. */
  to: Note | null;
  /** The beat it starts on, or the loop edge it was cut at. */
  start: number;
  /** The beat it stops on, or the loop edge it was cut at. */
  end: number;
}

/** Every slur of the axis, by start. */
export function slurSpans({
  score,
  timeline,
}: Pick<AxisScore, "score" | "timeline">): SlurSpan[] {
  const loop = timeline.loop;
  const b = loop ? loop.cycle.end : Infinity;

  // The song's own pass.
  const starts = new Map<string, { from: Note; start: number }>();
  const stops = new Map<string, { to: Note; end: number }>();
  for (const note of score.notes) {
    // A copy starting right at B may round to a hair before it.
    if (note.start >= b - EPS) continue;
    for (const s of note.signs?.slurs ?? []) {
      const beat = note.start + (s.at ?? 0);
      if (s.end === "start") starts.set(s.id, { from: note, start: beat });
      else stops.set(s.id, { to: note, end: beat });
    }
  }
  const song: SlurSpan[] = [];
  for (const [id, { from, start }] of starts) {
    const stop = stops.get(id);
    // Only the loop takes an end away.
    if (!stop && !loop) continue;
    const end = Math.min(stop?.end ?? b, b);
    if (end > start + EPS)
      song.push({ id, from, to: stop?.to ?? null, start, end });
  }
  const byStart = (x: SlurSpan, y: SlurSpan): number => x.start - y.start;
  if (!loop) return song.sort(byStart);

  const a = loop.cycle.start;
  const inBody = song.filter((s) => s.end > a + EPS);
  const byId = new Map(score.notes.map((n) => [n.id, n]));
  const copies = loop.shifts.flatMap((shift, k) => {
    const copied = (note: Note | null): Note | null =>
      note === null ? null : (byId.get(copyId(note.id, k)) ?? null);
    return inBody.map((s) => ({
      id: s.id,
      from: copied(s.from),
      to: copied(s.to),
      start: Math.max(s.start, a) + shift,
      end: s.end + shift,
    }));
  });
  return [...song, ...copies].sort(byStart);
}
