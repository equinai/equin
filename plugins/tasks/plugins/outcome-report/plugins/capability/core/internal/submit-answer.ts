import { z } from "zod";

/**
 * The answer of `submit_outcome_report`, a tool retired on 2026-11-25
 * (3ca862b4b14: a run's last message is its report). No tool writes it any
 * more, so there is no formatter: old transcripts still hold the answer, and
 * their tool-call card reads it back here. A text the reader does not
 * recognise stays text.
 *
 * The tool answered `{"ok":true,"standing":…,"next":…}`, `standing` measured
 * from git when the report was submitted.
 */
export const SUBMITTED_REPORT_STANDINGS = [
  "none",
  "pending",
  "landed",
] as const;
export type SubmittedReportStanding =
  (typeof SUBMITTED_REPORT_STANDINGS)[number];

export type ReadSubmitOutcomeReportAnswer =
  | {
      kind: "saved";
      /** none: no changes; pending: work waiting for its push; landed: on main. */
      standing: SubmittedReportStanding;
      /** What the tool told the agent to do next. */
      next: string;
    }
  | { kind: "text"; text: string };

const SavedSchema = z.object({
  ok: z.literal(true),
  standing: z.enum(SUBMITTED_REPORT_STANDINGS),
  next: z.string(),
});

export function readSubmitOutcomeReportAnswer(
  text: string,
): ReadSubmitOutcomeReportAnswer {
  let json: unknown;
  try {
    json = JSON.parse(text);
  } catch (err) {
    if (err instanceof SyntaxError) return { kind: "text", text };
    throw err;
  }
  const saved = SavedSchema.safeParse(json);
  if (!saved.success) return { kind: "text", text };
  const { standing, next } = saved.data;
  return { kind: "saved", standing, next };
}
