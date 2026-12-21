import { CLI_NAME } from "@plugins/framework/plugins/cli/plugins/cli-name/core";
import { commitSnapshot } from "@plugins/framework/plugins/tooling/core";
import type { AppPath } from "@plugins/infra/plugins/host-fs/plugins/user-path/core";
import {
  MAIN_COMPOSITION_ID,
  namespaceFor,
} from "@plugins/infra/plugins/namespace/core";
import { spawnCaptured } from "@plugins/infra/plugins/spawn/core";
import { openRecordStore } from "@plugins/plugin-meta/plugins/plugin-records/cli";
import {
  testDigests,
  testFilesOf,
} from "@plugins/framework/plugins/cli/plugins/test/plugins/digest/core";
import {
  readKnownTestReports,
  type KnownTestReport,
} from "@plugins/debug/plugins/tests/plugins/failing-report/cli";
import {
  buildVerdictIndex,
  describeJudgement,
  judgeFailure,
  type FailureJudgement,
  type VerdictIndex,
} from "../../core";
import { readTestRunRecords } from "./records";

// A wedge-breaker for one metadata read, not a latency budget.
const GIT_TIMEOUT_MS = 30_000;

/** Main's namespace: the slug its own runs (its idle runner's) are recorded under. */
export function mainSlug(): string {
  return namespaceFor(MAIN_COMPOSITION_ID, { kind: "main" });
}

/** Every harvested verdict on this host about `paths`, indexed for the judgement. */
export async function readVerdictIndex(
  paths: readonly string[],
): Promise<VerdictIndex> {
  return buildVerdictIndex(await readTestRunRecords({ paths }), mainSlug());
}

/** One file that failed, as the caller's run saw it. */
export interface FailingFile {
  path: string;
  /** Its failing case ids (`<suite> > … > <case>`), for the new-case warning. */
  failedCaseIds: readonly string[];
  /**
   * The judgement a caller already made on evidence it chose (the push gate's,
   * on its own fresh run at the merge base): printed as is, never re-judged
   * on every record — which would print what the caller set aside.
   */
  judgement?: FailureJudgement;
}

/** Where one failing file stands on main. */
export interface Standing {
  path: string;
  judgement: FailureJudgement;
  /** Main's `test-failing` report about the file, when it has one. */
  report: KnownTestReport | null;
}

export interface StandingResult {
  standings: Standing[];
  /** Why main's reports could not be read (the judgements stand without them). */
  reportsError: string | null;
}

/**
 * Judge each failing file against main — the ONE notion of "already failing
 * on main" (`judgeFailure`: its verdicts at the merge base's digest, else
 * main's own newest) — and attach main's `test-failing` report about it.
 * `baseDigests`: the merge base's digests when the caller has them (the push
 * gate computes them anyway); else they are computed here for just these
 * files.
 */
export async function standingOnMain(
  root: AppPath,
  failing: readonly FailingFile[],
  opts: {
    index?: VerdictIndex;
    baseDigests?: ReadonlyMap<string, string>;
  } = {},
): Promise<StandingResult> {
  if (failing.length === 0) return { standings: [], reportsError: null };
  const paths = failing.map((f) => f.path);
  const [index, base] = await Promise.all([
    opts.index ?? readVerdictIndex(paths),
    opts.baseDigests ?? mergeBaseDigests(root, paths),
  ]);
  let reports = new Map<string, KnownTestReport>();
  let reportsError: string | null = null;
  try {
    reports = await readKnownTestReports(paths);
  } catch (err) {
    reportsError = err instanceof Error ? err.message : String(err);
  }
  return {
    standings: failing.map((f) => ({
      path: f.path,
      judgement:
        f.judgement ??
        judgeFailure(f.path, base.get(f.path), f.failedCaseIds, index),
      report: reports.get(f.path) ?? null,
    })),
    reportsError,
  };
}

/**
 * The test digests of `paths` at the merge base of HEAD with `main`, read
 * from git objects (`commitSnapshot`), never the working tree. A path the
 * merge base does not have is absent (a new test file).
 */
export async function mergeBaseDigests(
  root: AppPath,
  paths: readonly string[],
): Promise<Map<string, string>> {
  const r = await spawnCaptured(["git", "merge-base", "HEAD", "main"], {
    cwd: root,
    timeoutMs: GIT_TIMEOUT_MS,
  });
  if (r.exitCode !== 0)
    throw new Error(
      `main standing: git merge-base HEAD main failed (${r.ended}): ${r.stderr.trim()}`,
    );
  const snap = await commitSnapshot(root, r.stdout.trim());
  const atBase = new Set(testFilesOf(snap));
  const store = openRecordStore();
  let digests: Awaited<ReturnType<typeof testDigests>>;
  try {
    digests = await testDigests(
      snap,
      store,
      paths.filter((p) => atBase.has(p)),
    );
  } finally {
    await store.close();
  }
  return new Map([...digests].map(([path, d]) => [path, d.digest]));
}

function reportLine(r: KnownTestReport): string {
  // A report has a task only when someone took it up (Investigate, or the
  // supervisor the Broken tests stream is routed to): none is filed for it.
  const task = r.taskId === null ? "" : `, task ${r.taskId}`;
  return `main's report ${r.reportId} (${r.fixState}${task})`;
}

/**
 * The lines an agent reads under a failing run: per file, whether main
 * already knows it (its report, and its task if someone took it up) and so it is not this
 * change's doing; and what to do about each kind — never file a known
 * failure again.
 *
 * `failuresRecorded`: whether the run printed under filed its failures as
 * verdicts. A run inside the Agent Bash sandbox does not (a failure there may
 * be the sandbox's doing), and is told so: the judgements then rest on other
 * runs only, and "not failing on main" may mean "fails only in the sandbox".
 */
export function standingLines(
  result: StandingResult,
  run: { failuresRecorded: boolean },
): string[] {
  const { standings, reportsError } = result;
  if (standings.length === 0) return [];
  const recorded = run.failuresRecorded;
  const known = standings.filter((s) => s.judgement.kind === "pre-existing");
  const yours = standings.filter((s) => s.judgement.kind === "new");
  const lines = ["", "Where these failures stand on main:"];
  if (known.length > 0) {
    lines.push("  Already failing on main — not your change's doing:");
    for (const s of known) {
      lines.push(`    ${s.path}`, `      ${describeJudgement(s.judgement)}`);
      lines.push(
        s.report !== null
          ? `      ${reportLine(s.report)}`
          : recorded
            ? "      not reported yet: this run is recorded as evidence (main's test runner, when it is on, verifies it and files the report)"
            : "      not reported yet",
      );
    }
  }
  if (yours.length > 0) {
    lines.push("  Not failing on main — most likely this checkout's change:");
    for (const s of yours) {
      lines.push(`    ${s.path}`, `      ${describeJudgement(s.judgement)}`);
      if (s.report !== null) lines.push(`      ${reportLine(s.report)}`);
    }
  }
  if (reportsError !== null)
    lines.push(`  (main's test reports could not be read: ${reportsError})`);
  if (!recorded)
    lines.push(
      "",
      "This run was inside the Agent Bash sandbox: a failure here may be the sandbox's doing, not the",
      "code's (inside, a command cannot start ps or pgrep, signal a process it did not start, write",
      "outside the session's write list, or start a browser). So this run's failures are NOT recorded as",
      "evidence about main, and the lines above rest on other runs only.",
    );
  if (known.length > 0)
    lines.push(
      "",
      "Do NOT file a task about a failure already failing on main: each one has (or gets) exactly one",
      recorded
        ? "report on main, routed to the supervisor of the Broken tests stream, and this run is already"
        : "report on main, routed to the supervisor of the Broken tests stream, once a run outside the",
      recorded
        ? "recorded as evidence. Fix it only if it is in"
        : "sandbox saw it fail. Fix it only if it is in",
      `your way, and land the fix with \`./${CLI_NAME} push --fixes-report <report id> --fix-level <level>\`.`,
    );
  return lines;
}
