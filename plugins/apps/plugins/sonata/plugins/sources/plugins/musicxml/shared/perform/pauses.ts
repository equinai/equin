/** Fermatas and caesuras: the time of the piece itself slows, for every part. */
import type { TempoEvent } from "@plugins/apps/plugins/sonata/plugins/score/core";
import { EPS } from "./model";

/** A held note, or the silence after one, by beats from the bar's start. */
export interface Pause {
  kind: "fermata" | "caesura";
  start: number;
  end: number;
}

/** A stretch of the piece that lasts `extra` beats longer than written. */
export interface Hold {
  start: number;
  end: number;
  extra: number;
}

/** A fermata adds this much of its note's length, and at least (beats). */
const FERMATA_SHARE = 0.75;
const FERMATA_MIN = 0.5;
/** A caesura's silence: where it begins before the note's end, and its length. */
const CAESURA_GAP = 0.25;
const CAESURA_EXTRA = 1;

/**
 * The holds of a bar. What moves under a held note is played first, in time:
 * the pause is on the last onset before it ends (`onsets`, any part's).
 */
export function holdsOf(
  pauses: readonly Pause[],
  onsets: readonly number[],
): Hold[] {
  const byEnd = new Map<number, Hold>();
  for (const { kind, start, end } of pauses) {
    const length = end - start;
    if (length < EPS) continue;
    const hold: Hold =
      kind === "caesura"
        ? {
            start: end - Math.min(CAESURA_GAP, length / 4),
            end,
            extra: CAESURA_EXTRA,
          }
        : {
            start: Math.max(start, ...onsets.filter((o) => o < end - EPS)),
            end,
            extra: Math.max(FERMATA_SHARE * length, FERMATA_MIN),
          };
    const key = Math.round(end / EPS);
    const other = byEnd.get(key);
    if (!other || other.extra < hold.extra) byEnd.set(key, hold);
  }
  return [...byEnd.values()].sort((a, b) => a.start - b.start);
}

/** The tempo map with `hold` lasting longer; `map` is sorted, never empty. */
export function holdTempo(
  map: readonly TempoEvent[],
  { start, end, extra }: Hold,
  lastBeat: number,
): TempoEvent[] {
  const at = (beat: number): number =>
    (map.filter((t) => t.beat <= beat + EPS).at(-1) ?? map[0]!).bpm;
  const slow = (end - start) / (end - start + extra);
  const inside = (t: TempoEvent) => t.beat > start + EPS && t.beat < end - EPS;
  return [
    ...map.filter((t) => t.beat < start - EPS),
    { beat: start, bpm: at(start) * slow },
    ...map.filter(inside).map((t) => ({ ...t, bpm: t.bpm * slow })),
    ...(end < lastBeat - EPS ? [{ beat: end, bpm: at(end) }] : []),
    ...map.filter((t) => t.beat > end + EPS),
  ];
}
