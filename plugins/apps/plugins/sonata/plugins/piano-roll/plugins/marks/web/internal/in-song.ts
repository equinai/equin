import type { Score } from "@plugins/apps/plugins/sonata/plugins/score/core";
import type { RollMarkContribution } from "../slots";

/** The marks a song has none of, by id. */
export function marksNotIn(
  marks: readonly Pick<RollMarkContribution, "id" | "inSong">[],
  score: Score,
): ReadonlySet<string> {
  const missing = new Set(
    marks.filter((m) => m.inSong?.(score) === false).map((m) => m.id),
  );
  const any = marks.some((m) => m.inSong !== undefined && !missing.has(m.id));
  if (!any)
    for (const m of marks) if (m.inSong === undefined) missing.add(m.id);
  return missing;
}
