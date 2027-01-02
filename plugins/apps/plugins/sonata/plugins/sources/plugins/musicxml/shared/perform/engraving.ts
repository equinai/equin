import { endOf, EPS, type PlayedNote } from "./model";

/**
 * Whether a hidden note is a copy that only draws something (the dot or the tie
 * of a printed note, a beam) and must not strike its key again: a printed note
 * holds the same key as it starts. One its own hidden voice comes back to from
 * another pitch is a written-out ornament, and does strike.
 */
function isEngravingCopy(
  { note }: PlayedNote,
  staff: readonly PlayedNote[],
): boolean {
  const held = staff.filter(
    (p) =>
      !p.hidden &&
      p.note.pitch === note.pitch &&
      p.note.start <= note.start + EPS &&
      endOf(p.note) > note.start + EPS,
  );
  if (held.length === 0) return false;
  if (held.some((p) => Math.abs(p.note.start - note.start) < EPS)) return true;
  const before = staff.filter(
    (p) =>
      p.hidden &&
      p.note.voice === note.voice &&
      Math.abs(endOf(p.note) - note.start) < EPS,
  );
  return before.length === 0 || before.some((p) => p.note.pitch === note.pitch);
}

/** The notes that strike a key: every note but the engraving copies. */
export function withoutEngravingCopies(
  played: readonly PlayedNote[],
): PlayedNote[] {
  if (!played.some((p) => p.hidden)) return [...played];
  const byStaff = new Map<number, PlayedNote[]>();
  for (const p of played) {
    const staff = byStaff.get(p.staff);
    if (staff) staff.push(p);
    else byStaff.set(p.staff, [p]);
  }
  return played.filter(
    (p) => !p.hidden || !isEngravingCopy(p, byStaff.get(p.staff)!),
  );
}
