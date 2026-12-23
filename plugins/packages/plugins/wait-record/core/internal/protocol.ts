/** How far a child process's counted work has got. */
export interface ChildCount {
  done: number;
  total: number;
}

/**
 * What a child process tells the operation that started it, one JSON object a
 * line. Read by hand rather than with zod: this package reaches no npm package.
 * The two ends may be different versions of the code (a push's land phase runs
 * the rebased one), so a line that is not one of these is skipped, and so is
 * the end of one that was.
 */
export type ChildLine =
  /** A wait began. */
  | { e: "start"; id: number; words: string; atMs: number }
  /** A step began. */
  | { e: "step"; id: number; name: string; atMs: number }
  /** The wait or step `id` ended. */
  | { e: "end"; id: number; durationMs: number }
  | ({ e: "count" } & ChildCount);

const MAX_WORDS = 120;

const isFinite = (value: unknown): value is number => Number.isFinite(value);

export function parseChildLine(text: string): ChildLine | null {
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch (err) {
    if (err instanceof SyntaxError) return null;
    throw err;
  }
  if (typeof value !== "object" || value === null) return null;
  const { e, id, words, name, atMs, durationMs, done, total } = value as Record<
    string,
    unknown
  >;
  if (e === "count")
    return isFinite(done) && isFinite(total) ? { e, done, total } : null;
  if (typeof id !== "number") return null;
  if (e === "start" && typeof words === "string" && isFinite(atMs))
    return { e, id, words: words.slice(0, MAX_WORDS), atMs };
  if (e === "step" && typeof name === "string" && isFinite(atMs))
    return { e, id, name: name.slice(0, MAX_WORDS), atMs };
  if (e === "end" && isFinite(durationMs)) return { e, id, durationMs };
  return null;
}
