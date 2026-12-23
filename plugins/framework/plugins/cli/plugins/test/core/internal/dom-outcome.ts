import type { JunitSummary } from "./junit";
import type { StuckWorker } from "./dom-progress";

/** The case bun reports for a file whose worker process died. */
const CRASHED_CASE = "(worker crashed)";
/** What it reads as when the run ended that worker because it was stuck. */
const STUCK_CASE = "(stuck)";

/**
 * bun's report with each stuck file's failure saying why. bun fails the file
 * of a worker that was killed, but can only say "worker process crashed".
 *
 * With one file (or one worker) bun runs the tests in the runner's own
 * process, so ending the stuck file ends bun before it writes a report: for a
 * run of that one file, the report is built here. A longer run that wrote none
 * stays without one: nothing is known of its other files.
 */
export function withStuckFiles(
  report: JunitSummary | null,
  files: readonly string[],
  stuck: readonly (StuckWorker & { sample: string | null })[],
): JunitSummary | null {
  if (stuck.length === 0) return report;
  if (report === null && files.length > 1) return null;
  const why = new Map(
    stuck.map((s) => [
      s.file,
      `stuck and killed: ${s.why}${s.sample === null ? "" : ` (stack: ${s.sample})`}`,
    ]),
  );
  const crashed = (file: string, caseId: string): boolean =>
    caseId === CRASHED_CASE && why.has(file);
  const out: JunitSummary = {
    failures: (report?.failures ?? []).filter(
      (id) => ![...why.keys()].some((f) => id === `${f} > ${CRASHED_CASE}`),
    ),
    files: [...new Set([...(report?.files ?? []), ...why.keys()])],
    byFile: { ...report?.byFile },
    failureDetails: (report?.failureDetails ?? []).filter(
      (d) => !crashed(d.file, d.caseId),
    ),
    cases: (report?.cases ?? []).filter((c) => !crashed(c.file, c.caseId)),
  };
  for (const [file, message] of why) {
    const wasCounted =
      report?.failureDetails.some((d) => crashed(d.file, d.caseId)) === true &&
      report.failures.includes(`${file} > ${CRASHED_CASE}`);
    const was = out.byFile[file] ?? { cases: 0, failed: 0, timeMs: 0 };
    out.byFile[file] = wasCounted
      ? was
      : { ...was, cases: was.cases + 1, failed: was.failed + 1 };
    out.failures.push(`${file} > ${STUCK_CASE}`);
    out.failureDetails.push({
      file,
      caseId: STUCK_CASE,
      message,
      detail: message,
    });
    out.cases.push({
      file,
      caseId: STUCK_CASE,
      outcome: "failed",
      timeMs: null,
    });
  }
  return out;
}
