/** One diagnostic `bun check --no-pretty` printed, its continuation lines included. */
export interface BunCheckError {
  /** The file it is in; `""` for a diagnostic with no file (a config error). */
  file: string;
  /** The diagnostic as printed, every line of it. */
  line: string;
}

// tsc's `--pretty false` shape, which `bun check --no-pretty` prints:
// `path/to/file.ts(12,5): error TS2345: …`, or `error TS5023: …` with no file.
const HEAD = /^(?:(.+?)\(\d+,\d+\): )?error TS\d+: /;
// A row of the summary table: `    11  path/to/file.ts:451`.
const SUMMARY_ROW = /^\s+\d+\s+\S.*:\d+\s*$/;

/**
 * The type errors in `bun check --no-pretty` output. The lines indented right
 * under an error (the rest of its message chain) belong to it; any other line
 * ends it, and so does a row of the summary table printed after the last
 * error (one indented `count  file:line` row per file).
 */
export function parseBunCheckOutput(output: string): {
  errors: BunCheckError[];
} {
  const errors: BunCheckError[] = [];
  let current: BunCheckError | null = null;
  for (const raw of output.split("\n")) {
    const text = raw.replace(/\r$/, "");
    const head = HEAD.exec(text);
    if (head) {
      current = { file: head[1] ?? "", line: text };
      errors.push(current);
    } else if (current && /^\s+\S/.test(text) && !SUMMARY_ROW.test(text)) {
      current.line += `\n${text}`;
    } else {
      current = null;
    }
  }
  return { errors };
}
