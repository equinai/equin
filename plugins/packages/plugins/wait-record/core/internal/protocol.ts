/**
 * What a child process tells the operation that started it, one JSON object a
 * line. Read by hand rather than with zod: this package reaches no npm package.
 * The two ends may be different versions of the code (a push's land phase runs
 * the rebased one), so a line that is not one of these is skipped.
 */
export type ChildWaitLine =
  | { e: "start"; id: number; words: string; atMs: number }
  | { e: "end"; id: number; durationMs: number };

const MAX_WORDS = 120;

export function parseChildWaitLine(text: string): ChildWaitLine | null {
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch (err) {
    if (err instanceof SyntaxError) return null;
    throw err;
  }
  if (typeof value !== "object" || value === null) return null;
  const { e, id, words, atMs, durationMs } = value as Record<string, unknown>;
  if (typeof id !== "number") return null;
  if (e === "start" && typeof words === "string" && Number.isFinite(atMs))
    return { e, id, words: words.slice(0, MAX_WORDS), atMs: atMs as number };
  if (e === "end" && Number.isFinite(durationMs))
    return { e, id, durationMs: durationMs as number };
  return null;
}
