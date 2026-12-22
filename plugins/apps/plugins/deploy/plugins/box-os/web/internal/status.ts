import {
  ownFailure,
  type HealthStatus,
} from "@plugins/shell/plugins/health-report/web";
import {
  BOX_OS_THRESHOLDS,
  boxOsFailureWords,
  boxOsProblems,
  lastReading,
  spanWords,
  worstLevel,
  type BoxOsReading,
  type BoxOsRow,
} from "../../core";

/**
 * A server's OS row in the health report, from its last probe. Pure: `now`
 * is this computer's clock. A failed check says nothing about the box, so the
 * row keeps the last reading's verdict and says its age; once no check has
 * answered for `unansweredMs` the server is no longer watched, and that is
 * `attention` (or worse, if the last reading was). With no reading ever, the
 * row is `unknown`, in plain words, until then — and stays so while box access
 * was simply never set up. The box's raw output is never in the summary: it is
 * the detail's. A server never probed HERE is
 * `not-applicable` (only main runs the check — a worktree or a demo never
 * does, and must not grey its dot for it); a probe older than
 * `readStaleMs` keeps its verdict and says how old it is (a worktree's
 * fork of main's row is a real reading, dated). A read is judged against
 * the scope stored with it: a server that hosts no site is not judged by
 * what only a deploy installs.
 */
export function boxOsStatus(
  row: BoxOsRow | undefined,
  now: number,
): HealthStatus {
  if (row === undefined)
    return {
      state: "not-applicable",
      summary: "Not checked yet: main checks every six hours",
    };
  const { read } = row;
  if (read.kind === "unreadable") {
    // A demo's stand-in has no box: nothing to say about its OS.
    if (read.reason === "stand-in") return { state: "absent" };
    const last = lastReading(row);
    const since =
      last?.checkedAt ?? row.failing?.since ?? row.checkedAt.getTime();
    const unanswered = now - since;
    const overdue = unanswered >= BOX_OS_THRESHOLDS.unansweredMs;
    if (last === null) {
      const { text } = boxOsFailureWords(read);
      const neverSetUp =
        read.reason === "host-unpinned" || read.reason === "no-inspect-key";
      return overdue && !neverSetUp
        ? {
            state: "attention",
            summary: `Couldn't check for ${spanWords(unanswered)}. ${text}`,
            causedBy: ownFailure,
          }
        : { state: "unknown", summary: text };
    }
    if (!overdue) return readingStatus(last, row, now, true);
    const known = readingStatus(last, row, now, false);
    return {
      state: known.state === "critical" ? "critical" : "attention",
      summary: `Couldn't check for ${spanWords(unanswered)} · last known: ${known.summary}`,
      causedBy: ownFailure,
    };
  }
  const reading = {
    checkedAt: row.checkedAt.getTime(),
    facts: read.facts,
    scope: read.scope,
  };
  return readingStatus(
    reading,
    row,
    now,
    now - reading.checkedAt > BOX_OS_THRESHOLDS.readStaleMs,
  );
}

/** One reading's verdict; `dated` adds how old it is. */
function readingStatus(
  read: BoxOsReading,
  row: BoxOsRow,
  now: number,
  dated: boolean,
): Extract<HealthStatus, { state: "ok" | "info" | "attention" | "critical" }> {
  const asOf = dated ? `as of ${spanWords(now - read.checkedAt)} ago` : null;
  const problems = boxOsProblems(
    read.facts,
    {
      securitySeen: row.securitySeen,
      caddySince: row.caddySince?.getTime() ?? null,
    },
    now,
    read.scope,
  );
  const other =
    read.facts.updates.kind === "read" && read.facts.updates.otherCount > 0
      ? `${read.facts.updates.otherCount} other update${read.facts.updates.otherCount === 1 ? "" : "s"} waiting`
      : null;
  const level = worstLevel(problems);
  if (problems.length === 0) {
    return {
      state: "ok",
      summary: [`${read.facts.os.prettyName} up to date`, other, asOf]
        .filter((p) => p !== null)
        .join(" · "),
    };
  }
  // An `ok` problem is in its grace: said, the row still green.
  const summary = [...problems.map((p) => p.text), other, asOf]
    .filter((p) => p !== null)
    .join(" · ");
  // The box's own state, read over SSH that answered (a probe that could not
  // reach the box is `unreadable` above): nothing outside the box explains it.
  return level === "ok" || level === "info"
    ? { state: level, summary }
    : { state: level, summary, causedBy: ownFailure };
}
