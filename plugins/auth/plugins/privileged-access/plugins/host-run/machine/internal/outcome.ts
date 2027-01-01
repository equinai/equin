import { z } from "zod";

/** How the command ended, as its run recorded it (`outcome.json`). */
export const HostRunOutcomeSchema = z.object({
  exitCode: z.number().nullable(),
  signal: z.string().nullable(),
  timedOut: z.boolean(),
});
export type HostRunOutcome = z.infer<typeof HostRunOutcomeSchema>;

/**
 * What is known of an approved command once its run ended:
 * - `never-started` — its run died before starting it: nothing ran;
 * - `lost` — it was started and nobody saw it end (the Mac restarted);
 * - `ended` — it ran to its end, or to its time limit.
 */
export type HostRunEnd =
  | { kind: "never-started" }
  | { kind: "lost" }
  | { kind: "ended"; outcome: HostRunOutcome };

/** How much of the output the agent is handed. */
export const OUTPUT_SHOWN = 10_000;

function endLine(
  end: HostRunEnd,
  minutes: number,
  stoppedByUser: boolean,
): string {
  if (end.kind === "never-started")
    return "The command was never started: nothing ran.";
  if (stoppedByUser)
    return "The user stopped the command while it ran: it may have done part of its work.";
  if (end.kind === "lost")
    return "The command was started, and its end was lost (the Mac or its run was stopped): it may have done all, part or none of its work. Check what it did before asking again.";
  const { exitCode, signal, timedOut } = end.outcome;
  if (timedOut)
    return `The command was ended at its limit of ${minutes} min: it may have done part of its work.`;
  if (signal !== null) return `The command was killed by ${signal}.`;
  return `The command ended with exit code ${exitCode}.`;
}

/** What the agent is told: how it ended, then the end of what it printed. */
export function hostRunResult(at: {
  end: HostRunEnd;
  minutes: number;
  stoppedByUser: boolean;
  output: { text: string; cut: boolean };
  logPath: string;
}): string {
  const line = endLine(at.end, at.minutes, at.stoppedByUser);
  if (at.end.kind === "never-started") return line;
  const text = at.output.text.trimEnd();
  if (text === "") return `${line}\nIt printed nothing.`;
  return `${line}\n${at.output.cut ? `The end of its output (all of it: ${at.logPath}):` : "Its output:"}\n${text}`;
}
