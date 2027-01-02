import type {
  DynamicAnnotation,
  DynamicMark,
  Score,
} from "@plugins/apps/plugins/sonata/plugins/score/core";

/** Struck one way, then another: what stays in force is the second. */
const THEN: Partial<Record<DynamicMark, DynamicMark>> = {
  fp: "p",
  sfp: "p",
  sfzp: "p",
  sfpp: "pp",
  pf: "f",
};

/**
 * The level written last before a beat, or on it; `null` before the first. In the
 * empty bar a song opens with, it is the one the song starts at.
 */
export function levelFinder(
  score: Score,
): (beat: number) => DynamicMark | null {
  const levels = score.annotations
    .filter(
      (a): a is DynamicAnnotation => a.type === "dynamic" && a.end > a.start,
    )
    .sort((a, b) => a.start - b.start);
  return (beat) => {
    const mark = levels.findLast((l) => l.start <= Math.max(beat, 0) + 1e-6)
      ?.data.mark;
    return mark === undefined ? null : (THEN[mark] ?? mark);
  };
}
