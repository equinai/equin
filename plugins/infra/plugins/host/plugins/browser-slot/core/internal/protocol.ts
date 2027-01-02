import { z } from "zod";

// One connection is one lease: the asker says what it wants in one line, is
// answered in one line, and gives the lease back by closing. So a script that
// is killed gives it back too.

/**
 * `browser`: a process of this run opens a browser; answered once the run
 * holds a slot, refused while another process of it has one open. `share`: a
 * run started by this one needs a slot; answered at once, whether this one has
 * a slot to share or not.
 */
export const AskSchema = z.object({
  want: z.enum(["browser", "share"]),
  /** The asker, so browsers of one process are told from a second one's. */
  pid: z.number().int(),
});
export type Ask = z.infer<typeof AskSchema>;

export const AnswerSchema = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("held") }),
  /** To a `share` only: this run holds no slot, so the asker takes its own. */
  z.object({ kind: z.literal("none-held") }),
  z.object({ kind: z.literal("refused"), why: z.string() }),
]);
export type Answer = z.infer<typeof AnswerSchema>;

/** The text before the first newline once it has arrived, else null. */
export function firstLine(text: string): string | null {
  const end = text.indexOf("\n");
  return end < 0 ? null : text.slice(0, end);
}
