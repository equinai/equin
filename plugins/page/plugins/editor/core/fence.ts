// The code fence: the ONE place that knows how a fenced region is opened,
// closed and written. The parser, the tag scan, the agent-text passes
// (`./markdown.ts`), the document field's source view and `edit_page`'s snippet
// matching all read lines through here, so none of them can disagree about
// where a code block ends.
//
// The rule is CommonMark's: a fence is a run of at least three of one
// character, and only a run at least as long closes it. So a body holding a
// fence line of its own is written inside a longer fence, and every other body
// keeps the three-character one.
//
// The parser is more lenient than CommonMark: a fence line may be indented
// anyhow, a closing line may carry text after its run, and an info string may
// hold backticks. The writer therefore counts every line that OPENS with a run,
// whatever follows it, which is safe under the strict rule too.

/** The shortest fence of each kind, which is also what a type declares. */
export type FenceDelimiter = "```" | "~~~";

/** A fence that is open: what its closing line is measured against. */
export interface OpenFence {
  delimiter: FenceDelimiter;
  /** Length of the opening run. */
  length: number;
  /** The text after the opening run, trimmed. */
  info: string;
}

/** Length of the run of `delimiter`'s character that `line` opens with, indentation aside. */
function runLength(line: string, delimiter: FenceDelimiter): number {
  const content = line.trim();
  let n = 0;
  while (content[n] === delimiter[0]) n++;
  return n;
}

/** The fence `line` opens, or `null` when it opens none. */
export function openFence(
  line: string,
  delimiter: FenceDelimiter,
): OpenFence | null {
  const length = runLength(line, delimiter);
  if (length < delimiter.length) return null;
  return { delimiter, length, info: line.trim().slice(length).trim() };
}

/** Whether `line` closes `fence`. */
export function closesFence(line: string, fence: OpenFence): boolean {
  return runLength(line, fence.delimiter) >= fence.length;
}

/** `body` as a fenced region that reads back as exactly `info` and `body`. */
export function writeFence(
  delimiter: FenceDelimiter,
  info: string,
  body: string,
): string {
  const length = body
    .split(/\r\n?|\n/)
    .reduce(
      (n, line) => Math.max(n, runLength(line, delimiter) + 1),
      delimiter.length,
    );
  const fence = delimiter[0]!.repeat(length);
  // An info string opening with the fence's own character would lengthen the
  // opening run past the closing one. The parser trims the space back off.
  const gap = info.startsWith(delimiter[0]!) ? " " : "";
  return `${fence}${gap}${info}\n${body}\n${fence}`;
}

/** What one line is to the fences around it; `null` for a line outside any. */
export type FenceLine = "open" | "body" | "close" | null;

/** Reads a document line by line, saying what each line is to a fence. */
export function fenceScanner(
  delimiters: readonly FenceDelimiter[],
): (line: string) => FenceLine {
  let open: OpenFence | null = null;
  return (line) => {
    if (open !== null) {
      if (!closesFence(line, open)) return "body";
      open = null;
      return "close";
    }
    for (const delimiter of delimiters) {
      open = openFence(line, delimiter);
      if (open !== null) return "open";
    }
    return null;
  };
}
