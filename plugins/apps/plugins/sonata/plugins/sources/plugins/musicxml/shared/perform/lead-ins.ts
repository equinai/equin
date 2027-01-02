/** What is struck before a note: its grace notes, the lower notes of its roll. */
import { endOf, EPS, type PlayedNote, type TempoAt } from "./model";

/** Seconds between two notes of a rolled chord. */
const ROLL_STEP_SEC = 0.06;
/** The most of its shortest note a rolled chord may take to spread. */
const ROLL_MAX_SHARE = 0.5;
/** Seconds a grace note is played for. */
const GRACE_SEC = 0.08;
/** The most of its main note the grace notes before it may take. */
const GRACE_MAX_SHARE = 0.5;

/**
 * Time the grace notes: one after the other from their main note's beat, which
 * is then struck after them, in its voice only; before the beat when they are
 * marked to take their time from the note before. Returns the notes that play:
 * grace notes that hidden notes also write out are left to those.
 */
export function playGraces(
  played: readonly PlayedNote[],
  bpmAt: TempoAt,
): PlayedNote[] {
  if (!played.some((p) => p.grace !== null)) return [...played];
  const at = ({ note }: PlayedNote): string =>
    `${Math.round(note.start / EPS)}:${note.voice ?? ""}`;
  const groups = new Map<
    string,
    { graces: PlayedNote[]; mains: PlayedNote[] }
  >();
  for (const p of played) {
    if (p.grace === null) continue;
    const group = groups.get(at(p)) ?? { graces: [], mains: [] };
    group.graces.push(p);
    groups.set(at(p), group);
  }
  for (const p of played)
    if (p.grace === null && !p.hidden) groups.get(at(p))?.mains.push(p);

  const hidden = played.filter((p) => p.hidden && p.grace === null);
  const writtenOut = new Set<PlayedNote>();
  for (const { graces, mains } of groups.values()) {
    const beat = graces[0]!.note.start;
    const held = [...mains, ...graces].map((p) => p.note);
    const end = Math.max(...held.map(endOf));
    const isWrittenOut = graces.some((g) =>
      hidden.some(
        ({ staff, note: h }) =>
          staff === g.staff &&
          h.pitch === g.note.pitch &&
          (Math.abs(endOf(h) - beat) < EPS ||
            (h.start > beat - EPS && h.start < end - EPS)),
      ),
    );
    if (isWrittenOut) {
      // One tied to its main note is that note, and stays.
      for (const g of graces) if (g.note.duration < EPS) writtenOut.add(g);
      continue;
    }
    const count = Math.max(...graces.map((g) => g.grace!)) + 1;
    const lengths = held.map((n) => n.duration).filter((d) => d > EPS);
    const main = Math.min(...lengths);
    const { stealPrevious, stealFollowing } = graces[0]!.signs;
    const quick = Math.min(
      (GRACE_SEC * bpmAt(beat)) / 60,
      (main * GRACE_MAX_SHARE) / count,
    );
    const slot =
      stealFollowing !== null && Number.isFinite(main)
        ? (main * Math.min(Math.max(stealFollowing, 1), 90)) / 100 / count
        : quick;
    const ahead =
      stealPrevious !== null && stealFollowing === null && beat >= count * slot;
    for (const g of graces) {
      g.delay = (g.grace! - (ahead ? count : 0)) * slot;
      // One tied to its main note lasts as long as that one.
      if (g.note.duration < EPS) g.note.duration = g.graceLength = slot;
    }
    if (!ahead) for (const m of mains) m.delay = count * slot;
  }
  return played.filter((p) => !writtenOut.has(p));
}

/**
 * Set each rolled note's delay. Notes marked with the same number at the same
 * beat are one roll, across the part's staves, from the lowest up (or from the
 * top down when marked so), evenly spaced at the tempo of that beat.
 */
export function rollChords(
  played: readonly PlayedNote[],
  bpmAt: TempoAt,
): void {
  const rolls = new Map<string, { notes: PlayedNote[]; down: boolean }>();
  for (const p of played) {
    const { arpeggio } = p.signs;
    // A chord's grace notes lead into it: they are not part of its roll.
    if (!arpeggio || p.grace !== null) continue;
    const key = `${Math.round(p.note.start / EPS)}:${arpeggio.number}`;
    const roll = rolls.get(key) ?? { notes: [], down: arpeggio.down };
    roll.notes.push(p);
    rolls.set(key, roll);
  }
  for (const { notes, down } of rolls.values()) {
    const pitches = [...new Set(notes.map((p) => p.note.pitch))].sort((a, b) =>
      down ? b - a : a - b,
    );
    if (pitches.length < 2) continue;
    const shortest = Math.min(...notes.map((p) => p.note.duration));
    const step = Math.min(
      (ROLL_STEP_SEC * bpmAt(notes[0]!.note.start)) / 60,
      (shortest * ROLL_MAX_SHARE) / (pitches.length - 1),
    );
    for (const p of notes) p.delay += pitches.indexOf(p.note.pitch) * step;
  }
}
