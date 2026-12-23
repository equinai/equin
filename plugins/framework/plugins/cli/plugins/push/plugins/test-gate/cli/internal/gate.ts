import { join } from "node:path";
import { CLI_NAME } from "@plugins/framework/plugins/cli/plugins/cli-name/core";
import {
  commitSnapshot,
  repoSnapshotNow,
  type RepoSnapshot,
} from "@plugins/framework/plugins/tooling/core";
import type { AppPath } from "@plugins/infra/plugins/host-fs/plugins/user-path/core";
import {
  spawnCaptured,
  spawnPassthrough,
} from "@plugins/infra/plugins/spawn/core";
import { envEntries } from "@plugins/infra/plugins/launcher/plugins/env-names/core";
import {
  openRecordStore,
  type OpenRecordStore,
} from "@plugins/plugin-meta/plugins/plugin-records/cli";
import {
  testDigests,
  testFilesOf,
} from "@plugins/framework/plugins/cli/plugins/test/plugins/digest/core";
import { TESTS_FAILED_EXIT } from "@plugins/framework/plugins/cli/plugins/test/plugins/record/core";
import {
  buildVerdictIndex,
  describeJudgement,
  isProvingPass,
  judgeFailure,
  restsOnMergeBase,
  type FailureJudgement,
  type RecordedVerdict,
  type VerdictIndex,
} from "@plugins/framework/plugins/cli/plugins/test/plugins/main-standing/core";
import {
  listTestRunOpIds,
  mainSlug as mainNamespace,
  readTestRunRecords,
  standingLines,
  standingOnMain,
} from "@plugins/framework/plugins/cli/plugins/test/plugins/main-standing/cli";
import { checkoutNamespace } from "@plugins/infra/plugins/paths/core";
import {
  readKnownTestReports,
  type KnownTestReport,
} from "@plugins/debug/plugins/tests/plugins/failing-report/cli";
import { releaseMergedSince } from "@plugins/upstream/core";
import { withScratchCheckout } from "./scratch-checkout";
import { describePending, schemaStateOf, settleWorktreeSchema } from "./schema";
import { worktreeDbReach, type WorktreeDbReach } from "./db-reach";
import {
  affectedTests,
  describeIntermittence,
  failsAsInRelease,
  flakedAtOtherCode,
  INTERMITTENT_RERUNS,
  knownIntermittence,
  ownRunDigest,
  reproducesSuspect,
  type CaseSuspicion,
  type Intermittence,
} from "../../core";

// A wedge-breaker for one metadata read, not a latency budget.
const GIT_TIMEOUT_MS = 30_000;

/** What the gate decided. A refusal has printed its story already. */
export type TestGateResult = { ok: true } | { ok: false };

async function git(root: AppPath, args: string[]): Promise<string> {
  const r = await spawnCaptured(["git", ...args], {
    cwd: root,
    timeoutMs: GIT_TIMEOUT_MS,
  });
  if (r.exitCode !== 0)
    throw new Error(
      `test gate: git ${args.join(" ")} failed (${r.ended}): ${r.stderr.trim()}`,
    );
  return r.stdout.trim();
}

/** Each file's digest, path → digest. */
type Digests = Map<string, string>;

const flat = (m: Map<string, { digest: string }>): Digests =>
  new Map([...m].map(([path, d]) => [path, d.digest]));

function minutes(ms: number): string {
  if (ms < 60_000) return `${Math.max(1, Math.round(ms / 1000))} s`;
  return `${(ms / 60_000).toFixed(1)} min`;
}

/**
 * `./equin test <files>`, its output passed through. Its verdicts are read
 * back from the harvest, never from its exit code: exit 0 and the
 * tests-failed exit are both a run that happened; anything else is a run that
 * could not be done.
 */
async function runTests(
  root: AppPath,
  files: readonly string[],
): Promise<{ ran: true } | { ran: false; why: string }> {
  console.log(`\n$ (${root}) ./${CLI_NAME} test <${files.length} files>`);
  // Never the call hand-off: the gate waits for the verdict itself. No call
  // deadline reaches this env — every `./equin` command takes it as it starts
  // (call-handoff `takeCallDeadline`).
  // The gate judges each failure against main itself (and prints main's
  // report for it): the run need not print its own standing lines too.
  // Its runs are the push gate's in Debug → Tests (`origin: push`): a gate
  // that joins an identical in-flight run keeps that run's leader's origin.
  const env = {
    ...process.env,
    ...envEntries({ TEST_NO_STANDING: "1", TEST_ORIGIN: "push" }),
  };
  const { exitCode } = await spawnPassthrough(
    [join(root, CLI_NAME), "test", ...files],
    { cwd: root, env },
  );
  if (exitCode === 0 || exitCode === TESTS_FAILED_EXIT) return { ran: true };
  return {
    ran: false,
    why: `\`./${CLI_NAME} test\` could not run the affected tests (exit ${exitCode}) — see its output above.`,
  };
}

/**
 * `files` run at `commit`: `./equin test` in a throwaway detached checkout of
 * it, removed afterwards. Its harvest records each file under the digest of
 * that commit's code on the Bun that commit pins — the key the gate computes
 * for the merge base too (a digest names the pinned Bun, not the one digesting:
 * task-1797871548-o0yjs7). The gate still reads the run by `slug` (the
 * checkout's unique namespace, which its run's records carry) and judges each
 * file under the digest the run recorded (`ownRunDigest`): the run is the
 * evidence, whatever it was keyed by.
 *
 * Its database is a fork of main's, whose ledger is main's last boot's: it
 * holds the merge base's migrations unless main's build has not applied them
 * yet (or failed to). A run on a database missing some would read a failure
 * of the base's SCHEMA as the base's code failing — settling a break this
 * change made as "already failing" — so it is not made, unless none of the
 * files loads that database (`reach`, ./schema.ts).
 */
async function runAtCommit(
  root: AppPath,
  commit: string,
  files: readonly string[],
  reach: WorktreeDbReach,
): Promise<{ ran: true; slug: string } | { ran: false; why: string }> {
  return inCommitCheckout(root, commit, reach, async (dir, slug) => {
    const r = await runTests(dir, files);
    return r.ran ? { ran: true, slug } : r;
  });
}

/**
 * `fn` in a scratch checkout of `commit` (see {@link runAtCommit}), given its
 * namespace — unless its database lacks the commit's migrations and the
 * files run there load it (`reach`), which makes no run there evidence of
 * the commit's code.
 */
async function inCommitCheckout<T>(
  root: AppPath,
  commit: string,
  reach: WorktreeDbReach,
  fn: (dir: AppPath, slug: string) => Promise<T | { ran: false; why: string }>,
): Promise<T | { ran: false; why: string }> {
  return withScratchCheckout(root, commit, async (dir) => {
    const slug = await checkoutNamespace(dir);
    if (reach.kind === "none") return fn(dir, slug);
    const schema = await schemaStateOf(dir);
    if (schema.kind === "behind")
      return {
        ran: false as const,
        why:
          `the merge base's checkout got a fork of main's database, which lacks ${describePending(schema.pending)} ` +
          `of the merge base's code — main's build has not applied them (still running, or failed: see the Deploy app), ` +
          `so a run there cannot tell whether these tests already failed. Re-run ./${CLI_NAME} push once main's build has succeeded.`,
      };
    return fn(dir, slug);
  });
}

/**
 * Each file run alone at `commit`, up to `runsOf(file)` times, stopping at the
 * first run that fails one of `casesOf(file)` — the base matching HEAD's
 * evidence run for run. Answers, per file, the runs that gave a verdict and
 * whether one failed those cases.
 */
async function rerunAtCommit(
  root: AppPath,
  commit: string,
  files: readonly string[],
  runsOf: (file: string) => number,
  casesOf: (file: string) => readonly string[],
  reach: WorktreeDbReach,
): Promise<
  { ran: true; byFile: Map<string, BaseReruns> } | { ran: false; why: string }
> {
  return inCommitCheckout(root, commit, reach, async (dir, slug) => {
    const byFile = new Map<string, BaseReruns>();
    for (const f of files) {
      const wanted = new Set(casesOf(f));
      const out: BaseReruns = { runs: 0, failedCases: false };
      for (let i = 0; i < runsOf(f); i++) {
        const before = await listTestRunOpIds();
        const r = await runTests(dir, [f]);
        if (!r.ran) return r;
        const v = (
          await readTestRunRecords({ paths: [f], notIn: before, slug })
        ).flatMap((rec) => {
          const file = rec.files.find((x) => x.path === f);
          return file === undefined
            ? []
            : [
                {
                  outcome: file.outcome,
                  cases: file.cases,
                  failed: rec.failures
                    .filter((x) => x.path === f)
                    .map((x) => x.caseId),
                },
              ];
        })[0];
        // Nothing learned (no verdict, or a pass that ran no case).
        if (v === undefined || v.outcome === "not-loaded") continue;
        if (v.outcome === "passed" && v.cases === 0) continue;
        out.runs++;
        if (v.outcome !== "passed" && v.failed.some((c) => wanted.has(c))) {
          out.failedCases = true;
          break;
        }
      }
      byFile.set(f, out);
    }
    return { ran: true as const, byFile };
  });
}

/** A known-flaky file's extra runs at the merge base ({@link rerunAtCommit}). */
interface BaseReruns {
  /** Runs that gave a verdict. */
  runs: number;
  /** One of them failed a case that fails at HEAD. */
  failedCases: boolean;
}

/**
 * The verdicts on `paths` the runs since `before` recorded at exactly HEAD's
 * tree: a run the gate's `./equin test` led, or the identical in-flight run it
 * joined (whose leader writes the record). A run on any other tree — the
 * checkout edited mid-run, whose harvest is skipped anyway — is not this
 * code's.
 */
async function newRunsAt(
  headTree: string,
  before: ReadonlySet<string>,
  mainSlug: string,
  paths: readonly string[],
): Promise<VerdictIndex> {
  return buildVerdictIndex(
    await readTestRunRecords({ paths, notIn: before, treeHash: headTree }),
    mainSlug,
  );
}

/** One failing file, judged, with its failing cases at HEAD. */
interface Failing {
  file: string;
  headCases: readonly string[];
  /** How many cases the batch run at HEAD ran. */
  headCaseCount: number;
  judgement: FailureJudgement;
  /**
   * Cases failing here that the merge-base run the gate made did not see fail
   * (the file failed there too) — set when that is what made it a suspect.
   */
  casesOnlyHere?: readonly string[];
  /** Set with {@link casesOnlyHere}: what the runs at HEAD are judged on. */
  suspicion?: CaseSuspicion;
  /**
   * The recorded passes at the merge base's digest that the gate's own run
   * there contradicted (it failed) — set when the file was settled as
   * pre-existing against them, so that is said, not silently overruled.
   */
  overruledPasses?: readonly RecordedVerdict[];
  /**
   * Set once the file failed in the batch and alone while main already knows
   * it as intermittent: its runs here (batch, alone and the reruns) and that
   * evidence.
   */
  repeated?: {
    failed: number;
    runs: number;
    known: readonly Intermittence[];
    /**
     * Set once it failed every run here: its runs at the merge base (the one
     * that passed included), and whether one failed a case failing here.
     */
    base?: { runs: number; failed: boolean };
  };
}

/** Those of `files` the snapshot holds (a file new on the branch is not at the base). */
function onlyAt(snapshot: RepoSnapshot, files: readonly string[]): string[] {
  return files.filter((f) => snapshot.has(f));
}

/**
 * The push's test gate (see this plugin's CLAUDE.md): every test file whose
 * digest moved between the merge base with `main` and HEAD is run — unless a
 * proving pass is already recorded at its HEAD digest — and the push is
 * refused when one fails that did not already fail on main, and fails again
 * when run on its own.
 *
 * Runs on the committed HEAD of a clean tree, and refuses a dirty one: its
 * verdicts are about HEAD's tree and nothing else.
 */
export async function runTestGate(root: AppPath): Promise<TestGateResult> {
  const t0 = performance.now();
  if ((await git(root, ["status", "--porcelain"])) !== "") {
    console.error(
      "Push refused by the test gate: the checkout has uncommitted changes, so the tests would not run the code that lands.",
    );
    return { ok: false };
  }
  const mergeBase = await git(root, ["merge-base", "HEAD", "main"]);
  if (mergeBase === (await git(root, ["rev-parse", "HEAD"]))) {
    console.log("Test gate: nothing to land past main — no tests to run.");
    return { ok: true };
  }
  const headTree = await git(root, ["rev-parse", "HEAD^{tree}"]);

  // Closed as the gate ends, whatever it decided: open, its reader threads and
  // what it read stay for the life of the push — its whole wait for the mutex
  // included.
  const store = openRecordStore();
  try {
    return await judge(root, t0, mergeBase, headTree, store);
  } finally {
    await store.close();
  }
}

/** The gate past its preconditions: HEAD's tree is clean and ahead of main. */
async function judge(
  root: AppPath,
  t0: number,
  mergeBase: string,
  headTree: string,
  store: OpenRecordStore,
): Promise<TestGateResult> {
  const [headSnap, baseSnap] = await Promise.all([
    repoSnapshotNow(root),
    commitSnapshot(root, mergeBase),
  ]);
  // One after the other: both graphs share the store's file facts by blob.
  const head = flat(await testDigests(headSnap, store, testFilesOf(headSnap)));
  const base = flat(await testDigests(baseSnap, store, testFilesOf(baseSnap)));
  await store.flush();
  const affected = affectedTests(head, base);
  console.log(
    `Test gate: ${affected.length} of ${head.size} test files affected since the merge base ${mergeBase.slice(0, 10)} ` +
      `(digests in ${Math.round(performance.now() - t0)} ms).`,
  );
  if (affected.length === 0) return { ok: true };

  const mainSlug = mainNamespace();
  // Listed before the verdicts are read: a run finishing in between is then
  // both known here and found again as new after the batch — never neither.
  const beforeBatch = await listTestRunOpIds();
  const known = buildVerdictIndex(
    await readTestRunRecords({ paths: affected }),
    mainSlug,
  );
  const toRun = affected.filter((f) => {
    const newest = known
      .at(f, head.get(f)!)
      .find((v) => v.outcome !== "not-loaded");
    return newest === undefined || !isProvingPass(newest);
  });
  const reused = affected.length - toRun.length;
  const knownMs = toRun.reduce((s, f) => s + (known.durationOf(f) ?? 0), 0);
  const untimed = toRun.filter((f) => known.durationOf(f) === null).length;
  console.log(
    `  ${reused} already passed at this exact code (a recorded run) — not run again.\n` +
      `  ${toRun.length} to run: ~${minutes(knownMs)} of test time` +
      (untimed > 0 ? ` plus ${untimed} never timed` : "") +
      ".",
  );
  if (toRun.length === 0) return { ok: true };

  // The tests that drive this checkout's database must see HEAD's schema,
  // not the one its last build left (./schema.ts) — when any does: a run
  // that never loads `db` needs no database set up, and a worktree never
  // built has no backend to set one up.
  const headReach = await worktreeDbReach(headSnap, store, toRun);
  if (headReach.kind === "none")
    console.log(
      "Test gate: none of them loads the worktree database (`db`) — its schema is not checked.",
    );
  else {
    const schema = await settleWorktreeSchema(root);
    if (!schema.ok)
      return refuseUnrun(
        `this checkout's database lacks migrations of the code being pushed, and ${headReach.chain[0]} drives it ` +
          `(${headReach.chain.join(" → ")}), so it would run on an older schema: ${schema.why}`,
      );
  }
  const first = await runTests(root, toRun);
  if (!first.ran) return refuseUnrun(first.why);
  const firstRun = await newRunsAt(headTree, beforeBatch, mainSlug, toRun);
  const missing: string[] = [];
  const failing: Failing[] = [];
  for (const f of toRun) {
    // `not-loaded`: the runner never reached the file (it crashed or
    // wedged first) — nothing ran at HEAD, so there is nothing to judge.
    const v = firstRun.at(f, head.get(f)!)[0];
    if (v === undefined || v.outcome === "not-loaded") missing.push(f);
    else if (v.outcome !== "passed")
      failing.push({
        file: f,
        headCases: v.failedCaseIds,
        headCaseCount: v.cases,
        judgement: judgeFailure(f, base.get(f), v.failedCaseIds, known),
      });
  }

  // Every failure that could refuse the push — one no verdict at the merge
  // base's code settles, AND one a recorded verdict there says passed — is
  // settled here: the file runs at the merge base on this host now, and is
  // judged again on THAT run alone. A recorded verdict is keyed by the test
  // digest, which leaves out the host (its tzdata, locale, OS, binaries): on
  // 2026-12-01 a macOS tzdata update broke wall-clock.test.ts on every
  // checkout, and a pass recorded the night before at the merge base blamed
  // the break on an unrelated change (task-1796124815-r9h3s7). So a refusal
  // always rests on the base failing to fail here, now. Only a would-be
  // refusal pays this run; a recorded failure at the base still settles a
  // file as pre-existing without one.
  const unsettled = failing.filter(
    (f) =>
      !restsOnMergeBase(f.judgement) || f.judgement.reason === "passed-at-base",
  );
  const unknownAtBase: string[] = [];
  if (unsettled.length > 0) {
    console.log(
      `\nTest gate: ${unsettled.length} failing file(s) are not known to fail at the merge base's code on this host now — ` +
        `running them at ${mergeBase.slice(0, 10)} in a scratch checkout, to tell whether this change broke them.`,
    );
    const unsettledFiles = unsettled.map((f) => f.file);
    const atBase = await runAtCommit(
      root,
      mergeBase,
      unsettledFiles,
      await worktreeDbReach(baseSnap, store, onlyAt(baseSnap, unsettledFiles)),
    );
    if (!atBase.ran) return refuseUnrun(atBase.why);
    // Only the run just made, in the scratch checkout: an older verdict at
    // the same digest may be another host state's and would outvote it, and
    // another checkout's run finishing meanwhile (a flaky failure at the base,
    // main's idle runner) is not the evidence this run was made to be.
    const fresh = buildVerdictIndex(
      await readTestRunRecords({ paths: unsettledFiles, slug: atBase.slug }),
      mainSlug,
    );
    for (const f of unsettled) {
      const recorded = f.judgement;
      // Judged under the digest that run recorded, never re-found under the
      // one computed here (ownRunDigest). The two agree when the merge base
      // pins a Bun; one that pins none runs on whatever Bun runs `./equin`.
      const ranAt = ownRunDigest(fresh, f.file);
      if (ranAt === null) {
        unknownAtBase.push(f.file);
        continue;
      }
      if (ranAt !== base.get(f.file))
        console.log(
          `Test gate: ${f.file} — its run at the merge base recorded another digest than the one computed here (e.g. a merge base pinning no Bun is keyed by the Bun that ran it); judged on that run's own verdict.`,
        );
      f.judgement = judgeFailure(f.file, ranAt, f.headCases, fresh);
      if (
        recorded.reason === "passed-at-base" &&
        f.judgement.kind === "pre-existing"
      )
        f.overruledPasses = recorded.evidence.filter(
          (v) => v.outcome === "passed",
        );
      if (!restsOnMergeBase(f.judgement)) unknownAtBase.push(f.file);
      // A merge base the gate ran itself counts as "already failing" only if
      // it failed every case that fails here: its checkout is fresh (another
      // directory, a database forked from main's), so a failure there can be
      // its environment's, and a case failing only here is this change's
      // until it fails alone too.
      else if (
        f.judgement.kind === "pre-existing" &&
        f.judgement.newCases.length > 0
      ) {
        f.casesOnlyHere = f.judgement.newCases;
        f.suspicion = {
          baseFailing: f.judgement.evidence.flatMap((v) => v.failedCaseIds),
          cases: f.headCaseCount,
        };
      }
    }
  }
  const settled = failing.filter((j) => !unknownAtBase.includes(j.file));
  const suspects = settled.filter(
    (j) => j.judgement.kind === "new" || j.casesOnlyHere !== undefined,
  );
  const preExisting = settled.filter((j) => !suspects.includes(j));

  // Each suspect runs once more, ON ITS OWN (its own runner process): a
  // failure caused by another file's state leaking into the shared bun process
  // passes there. Both verdicts are recorded, so Debug → Tests shows it flaky.
  const confirmed: Failing[] = [];
  const batchOnly: Failing[] = [];
  if (suspects.length > 0)
    console.log(
      `\nTest gate: ${suspects.length} file(s) failed that did not already fail on main — running each again on its own to confirm.`,
    );
  for (const s of suspects) {
    const before = await listTestRunOpIds();
    const again = await runTests(root, [s.file]);
    if (!again.ran) return refuseUnrun(again.why);
    const alone = (await newRunsAt(headTree, before, mainSlug, [s.file])).at(
      s.file,
      head.get(s.file)!,
    )[0];
    if (alone === undefined || alone.outcome === "not-loaded")
      missing.push(s.file);
    else if (!reproducesSuspect(alone, s.suspicion)) batchOnly.push(s);
    else confirmed.push(s);
  }

  // An upstream update merges a release: code the branch did not write, any
  // more than the merge base. A file failing at the release itself on this
  // host fails at HEAD as the release's, not the merge's (core
  // failsAsInRelease) — before, an update's push was refused on ~100 tests
  // upstream's own release fails here (task-1796593216-8oqwv9). Only files
  // about to refuse pay: each runs alone in a checkout of the release.
  const fromRelease: Failing[] = [];
  let releaseTag: string | null = null;
  if (confirmed.length > 0) {
    const release = await releaseMergedSince(root, "HEAD", mergeBase);
    if (release !== null) {
      releaseTag = release.slice(release.lastIndexOf("/") + 1);
      console.log(
        `\nTest gate: this branch merges the upstream release ${releaseTag} — running the ${confirmed.length} file(s) about to refuse ` +
          `at the release itself, alone, to tell a failure the release brings from one the merge made.`,
      );
      const atRelease = await settleAtRelease(root, release, confirmed, store);
      if (!atRelease.ran)
        console.error(
          `Test gate: the run at ${releaseTag} could not be made, so these stay judged against the merge base alone: ${atRelease.why}`,
        );
      else {
        for (const s of atRelease.settled) {
          confirmed.splice(confirmed.indexOf(s), 1);
          fromRelease.push(s);
        }
        if (atRelease.schemaBehind !== null)
          console.error(
            `Test gate: ${atRelease.schemaBehind.files.length} of them load the worktree database, and the release's checkout got a fork of main's, ` +
              `which lacks ${atRelease.schemaBehind.pending} of the release — not run there, so judged against the merge base alone:\n` +
              atRelease.schemaBehind.files.map((f) => `  ${f}`).join("\n"),
          );
      }
    }
  }

  // A file main already knows fails SOMETIMES (its open report, failures
  // recorded at the merge base's digest, or another code that both passed it
  // and failed a case failing here) is not refused on
  // two failing runs: its one passing run at the base was as likely luck as
  // proof (2026-12-01, replica.db.test.ts refused a host-admission change it
  // imports nothing of: task-1796165227-mq9h3x). It runs alone again, up to
  // INTERMITTENT_RERUNS times; one pass makes it a known flake — warned, not
  // refused. A file this change breaks for real fails every run. Only files
  // about to refuse the push pay for this, and only those main knows as flaky.
  const intermittent: Failing[] = [];
  if (confirmed.length > 0) {
    const flaky = await knownIntermittenceOf(
      confirmed,
      base,
      head,
      mainSlug,
      await checkoutNamespace(root),
    );
    for (const c of [...confirmed]) {
      const evidence = flaky.byFile.get(c.file) ?? [];
      if (evidence.length === 0) continue;
      console.log(
        `\nTest gate: ${c.file} failed in the batch and on its own, but it is already known to fail at times ` +
          `(${evidence.map(describeIntermittence).join("; ")}) — running it alone up to ${INTERMITTENT_RERUNS} more times; one pass and it is not refused.`,
      );
      const repeated = { failed: 2, runs: 2, known: evidence };
      for (let i = 0; i < INTERMITTENT_RERUNS; i++) {
        const before = await listTestRunOpIds();
        const again = await runTests(root, [c.file]);
        if (!again.ran) return refuseUnrun(again.why);
        const v = (await newRunsAt(headTree, before, mainSlug, [c.file])).at(
          c.file,
          head.get(c.file)!,
        )[0];
        // Nothing learned: no verdict, or a pass that ran no case (a skipIf
        // whose dependency was missing) — try the next rerun.
        if (v === undefined || v.outcome === "not-loaded") continue;
        if (v.outcome === "passed" && !isProvingPass(v)) continue;
        repeated.runs++;
        // A case suspect passes when it fails only cases the base fails
        // too — the base's reruns below count only the suspect cases.
        if (!reproducesSuspect(v, c.suspicion)) break;
        repeated.failed++;
      }
      c.repeated = repeated;
      if (repeated.failed < repeated.runs) {
        confirmed.splice(confirmed.indexOf(c), 1);
        intermittent.push(c);
      }
    }
    if (flaky.reportsError !== null)
      console.error(
        `Test gate: main's test reports could not be read (${flaky.reportsError}) — a failing file is taken as flaky only on failures recorded at the merge base.`,
      );

    // A known flake that failed EVERY run here is weighed against as many
    // runs at the merge base, not against the base's one pass: a flake
    // failing 80 % of its runs fails 5 in a row one time in three, while its
    // single base run passes one time in five (2026-12-02, enrichment.test.ts
    // refused a change to a function it never calls: report-1796171001-alfjwi).
    // The base failing one of the cases failing here settles the file as
    // already failing; a change that breaks it for real fails all its runs
    // while the base passes all of its own.
    const allFailed = confirmed.filter((c) => c.repeated !== undefined);
    if (allFailed.length > 0) {
      console.log(
        `\nTest gate: ${allFailed.length} known-flaky file(s) failed every run here — running each at the merge base ${mergeBase.slice(0, 10)} ` +
          `as many times (stopping at the first failure there), to tell a flake from a break.`,
      );
      const atBase = await rerunAtCommit(
        root,
        mergeBase,
        allFailed.map((c) => c.file),
        // The gate's first base run passed (a `new` suspect) — counted as one
        // of them — or failed only cases that do not count here.
        (f) => {
          const c = allFailed.find((x) => x.file === f)!;
          return c.repeated!.runs - (c.casesOnlyHere === undefined ? 1 : 0);
        },
        // Only cases the base was not already seen failing: a break of a
        // case beside one the base always fails must not be waived by it.
        (f) => {
          const c = allFailed.find((x) => x.file === f)!;
          return c.casesOnlyHere ?? c.headCases;
        },
        await worktreeDbReach(
          baseSnap,
          store,
          onlyAt(
            baseSnap,
            allFailed.map((c) => c.file),
          ),
        ),
      );
      if (!atBase.ran) return refuseUnrun(atBase.why);
      for (const c of allFailed) {
        const b = atBase.byFile.get(c.file)!;
        c.repeated!.base = {
          runs: b.runs + (c.casesOnlyHere === undefined ? 1 : 0),
          failed: b.failedCases,
        };
        if (b.failedCases) {
          confirmed.splice(confirmed.indexOf(c), 1);
          intermittent.push(c);
        }
      }
    }
  }

  console.log("");
  if (preExisting.length > 0)
    // Judged on every record so far — the merge-base run's included — so
    // its lines say what the gate decided.
    await printPreExisting(root, preExisting, base);
  if (fromRelease.length > 0)
    console.error(
      [
        `WARNING — failing in the upstream release ${releaseTag} itself on this host: each failed its cases there too, run alone in a`,
        "checkout of the release, so the merge did not break them. Not blocking; once landed, main's test runner reports them:",
        ...fromRelease.map((f) => `  ${f.file}`),
        "",
      ].join("\n"),
    );
  const leaked = batchOnly.filter((b) => b.suspicion === undefined);
  const casesGone = batchOnly.filter((b) => b.suspicion !== undefined);
  if (leaked.length > 0)
    console.error(
      [
        "WARNING — failed in the batch but passed on its own: another file's state leaks into it. Not blocking, but",
        "if this change made a file leak state (a registry, a global, an env var), it breaks every batched run on main:",
        ...leaked.map((b) => `  ${b.file}`),
        "",
      ].join("\n"),
    );
  if (casesGone.length > 0)
    console.error(
      [
        "WARNING — failed cases in the batch that the merge base was not seen failing, but on its own failed only cases the base fails too",
        "(a flake, or another file's state leaking into it). Not blocking:",
        ...casesGone.map((b) =>
          [
            `  ${b.file}`,
            ...b.casesOnlyHere!.slice(0, 10).map((k) => `    ${k}`),
          ].join("\n"),
        ),
        "",
      ].join("\n"),
    );

  if (intermittent.length > 0)
    console.error(
      [
        "WARNING — known flaky: failed here, then passed on a rerun or failed at the merge base too, and main already knows it fails intermittently. Not blocking,",
        "but if this change made it fail more often, the reruns could not tell — its report's task owns the flake:",
        ...intermittent.map((i) =>
          [
            i.repeated!.base?.failed === true
              ? `  ${i.file} — failed all ${i.repeated!.runs} runs here, and fails at the merge base too (${i.repeated!.base.runs} run(s) there, the last failing a case that fails here)`
              : i.suspicion === undefined
                ? `  ${i.file} — failed ${i.repeated!.failed} of ${i.repeated!.runs} runs here`
                : `  ${i.file} — ${i.repeated!.failed} of ${i.repeated!.runs} runs here failed a case the merge base was not seen failing (the others failed only cases it fails too)`,
            ...i.repeated!.known.map((k) => `    ${describeIntermittence(k)}`),
            ...newFlakeCases(i).map(
              (k) => `    a case no recorded run elsewhere saw fail: ${k}`,
            ),
          ].join("\n"),
        ),
        "",
      ].join("\n"),
    );

  const noVerdict = [...new Set(missing)];
  if (
    confirmed.length === 0 &&
    noVerdict.length === 0 &&
    unknownAtBase.length === 0
  ) {
    console.log(
      `Test gate passed in ${minutes(performance.now() - t0)}: no affected test newly fails.`,
    );
    return { ok: true };
  }
  if (confirmed.length > 0)
    console.error(
      [
        "NEWLY FAILING — this change breaks these tests (failed in the batch and on their own, and passed where the gate ran them at the merge base):",
        ...confirmed.map((c) =>
          [
            ...(c.casesOnlyHere === undefined
              ? [`  ${c.file}`, `    ${describeJudgement(c.judgement)}`]
              : [
                  `  ${c.file}`,
                  `    it fails at the merge base too, but not these ${c.casesOnlyHere.length} case(s), which fail here:`,
                  ...c.casesOnlyHere.slice(0, 10).map((k) => `      ${k}`),
                ]),
            ...(c.repeated === undefined
              ? []
              : [
                  `    main knows it failing at times (${c.repeated.known.map(describeIntermittence).join("; ")}),`,
                  `    but it failed all ${c.repeated.runs} of its runs here (no pass on ${INTERMITTENT_RERUNS} reruns alone)` +
                    (c.repeated.base === undefined
                      ? ""
                      : `, and none of its ${c.repeated.base.runs} run(s) at the merge base failed those cases`) +
                    ` — this change most likely makes it fail.`,
                ]),
          ].join("\n"),
        ),
        "",
      ].join("\n"),
    );
  if (noVerdict.length > 0) {
    const edited = (await git(root, ["status", "--porcelain"])) !== "";
    console.error(
      [
        edited
          ? "NO VERDICT — the checkout was edited while the tests ran, so their results are not about the code that lands:"
          : "NO VERDICT — the test run recorded nothing for these files at this code (a runner that wedged or crashed,\n" +
            "or a harvest that failed — see the test output above); the push cannot tell they pass:",
        ...noVerdict.map((f) => `  ${f}`),
        "",
      ].join("\n"),
    );
  }
  if (unknownAtBase.length > 0)
    console.error(
      [
        `NO VERDICT AT THE MERGE BASE — these fail at this change, and running them at the merge base ${mergeBase.slice(0, 10)}`,
        "recorded nothing for its code (see the test output above), so the push cannot tell this change did not break them:",
        ...unknownAtBase.map((f) => `  ${f}`),
        "",
      ].join("\n"),
    );
  const blocking = [
    ...confirmed.map((c) => c.file),
    ...noVerdict,
    ...unknownAtBase,
  ];
  console.error(
    [
      `Push refused by the test gate. Reproduce with:`,
      `  ./${CLI_NAME} test ${blocking.join(" ")}`,
      ``,
      `Fix the change (or the test, if the change is intended — update what it asserts), then re-run ./${CLI_NAME} push.`,
      `Each failure above was judged against the merge base's own code (run there when no verdict was recorded),`,
      `and, for an upstream update, against the release it merges:`,
      `one that fails there too is not refused. If main fixed it since, rebase onto main and push again; if you are`,
      `still sure a failure is not this change's, the gate misjudged it: stop and file it to the Harness background supervisor (add_task with background_supervisor set to its id, from your Background supervisors section),`,
      `naming the file and your conversation id — do not work around the gate.`,
    ].join("\n"),
  );
  return { ok: false };
}

/**
 * Failures that are not this change's doing — said loudly anyway, with main's
 * report (and task, if any) for each (`standingLines`, the same lines `./equin
 * test` prints), so a file that is red on main is never silently waved
 * through, and a case the evidence never saw fail is named.
 */
async function printPreExisting(
  root: AppPath,
  items: readonly Failing[],
  base: ReadonlyMap<string, string>,
): Promise<void> {
  const standing = await standingOnMain(
    root,
    items.map((i) => ({
      path: i.file,
      failedCaseIds:
        i.judgement.kind === "pre-existing" ? i.judgement.newCases : [],
      // What the gate decided, on the evidence it chose (its own run at the
      // merge base, where it made one) — never re-judged on every record.
      judgement: i.judgement,
    })),
    { baseDigests: base },
  );
  // The gate's runs are never sandboxed: `./equin push` is the one command
  // the Agent Bash sandbox runs outside, and a push inside is refused first.
  const lines = [
    "Not blocking:",
    ...standingLines(standing, { failuresRecorded: true }),
  ];
  for (const i of items) {
    if (i.judgement.kind === "pre-existing" && i.judgement.newCases.length > 0)
      lines.push(
        `WARNING: ${i.file} — ${i.judgement.newCases.length} failing case(s) no run on main saw fail; check they are not this change's:`,
        ...i.judgement.newCases.slice(0, 10).map((c) => `  ${c}`),
      );
  }
  for (const i of items) {
    const passes = i.overruledPasses;
    if (passes === undefined || passes.length === 0) continue;
    const newest = passes[0]!;
    lines.push(
      `WARNING: ${i.file} — it fails at the merge base's code on this host now, but ${passes.length} recorded run(s) there passed`,
      `  (newest ${newest.startedAt.slice(0, 16).replace("T", " ")} UTC, ${newest.slug}). Either the host changed since (tzdata, locale, OS, a binary),`,
      `  or the test needs something a fresh checkout lacks (a build, a served app) — then this change may still break it: check.`,
    );
  }
  lines.push("");
  console.error(lines.join("\n"));
}

/**
 * For each failing file, what main already knows of it failing at times
 * ({@link knownIntermittence}): main's `test-failing` report, the failures
 * every checkout recorded at the file's merge-base digest, and any other
 * digest whose runs both passed it and failed a case failing here. A
 * report read that fails is said by the caller, and leaves the recorded
 * failures to decide alone.
 */
async function knownIntermittenceOf(
  failing: readonly Failing[],
  base: ReadonlyMap<string, string>,
  head: ReadonlyMap<string, string>,
  mainSlug: string,
  ownSlug: string,
): Promise<{
  byFile: Map<string, Intermittence[]>;
  reportsError: string | null;
}> {
  let reports = new Map<string, KnownTestReport>();
  let reportsError: string | null = null;
  const files = failing.map((c) => c.file);
  try {
    reports = await readKnownTestReports(files);
  } catch (err) {
    reportsError = err instanceof Error ? err.message : String(err);
  }
  const index = buildVerdictIndex(
    await readTestRunRecords({ paths: files }),
    mainSlug,
  );
  const byFile = new Map<string, Intermittence[]>();
  for (const { file: f, headCases } of failing) {
    const digest = base.get(f);
    const baseFailures =
      digest === undefined
        ? []
        : // A failure naming no case (a load error) says nothing of flakiness.
          index
            .at(f, digest)
            .filter(
              (v) => v.outcome === "failed" && v.failedCaseIds.length > 0,
            );
    const elsewhere = flakedAtOtherCode(
      index.byDigest(f),
      [digest, head.get(f)].filter((d) => d !== undefined),
      ownSlug,
      headCases,
    );
    byFile.set(
      f,
      knownIntermittence(reports.get(f) ?? null, baseFailures, elsewhere),
    );
  }
  return { byFile, reportsError };
}

/** Cases failing here that no recorded failure at the merge base saw fail. */
function newFlakeCases(f: Failing): string[] {
  const atBase = (f.repeated?.known ?? []).flatMap((k) =>
    k.kind === "report" ? [] : [k],
  );
  // Known only by main's report: no recorded cases to compare with.
  if (atBase.length === 0) return [];
  const seen = new Set(atBase.flatMap((k) => k.failedCaseIds));
  return f.headCases.filter((c) => !seen.has(c)).slice(0, 10);
}

/**
 * Each of `files` run alone in a scratch checkout of the upstream release
 * `releaseRef`, and those whose failure the release shows too
 * ({@link failsAsInRelease} over the cases failing at HEAD the merge base was
 * not seen failing). A file the release does not hold is not run (the merge
 * made it). Its database is a fork of main's, which lacks the release's own
 * migrations whenever the release adds any: a file that loads `db` is then
 * not run there — a failure of the release's schema missing would settle a
 * break the merge made — and is named in `schemaBehind`.
 */
async function settleAtRelease(
  root: AppPath,
  releaseRef: string,
  files: readonly Failing[],
  store: OpenRecordStore,
): Promise<
  | {
      ran: true;
      settled: Failing[];
      schemaBehind: { files: string[]; pending: string } | null;
    }
  | { ran: false; why: string }
> {
  const commit = await git(root, ["rev-parse", `${releaseRef}^{commit}`]);
  const snap = await commitSnapshot(root, commit);
  const present = files.filter((f) => snap.has(f.file));
  const loadsDb = new Set<string>();
  for (const f of present)
    if ((await worktreeDbReach(snap, store, [f.file])).kind === "reaches")
      loadsDb.add(f.file);
  return withScratchCheckout(root, commit, async (dir) => {
    const slug = await checkoutNamespace(dir);
    let runnable = present;
    let schemaBehind: { files: string[]; pending: string } | null = null;
    if (loadsDb.size > 0) {
      const schema = await schemaStateOf(dir);
      if (schema.kind === "behind") {
        runnable = present.filter((f) => !loadsDb.has(f.file));
        schemaBehind = {
          files: [...loadsDb],
          pending: describePending(schema.pending),
        };
      }
    }
    const settled: Failing[] = [];
    for (const f of runnable) {
      const before = await listTestRunOpIds();
      const r = await runTests(dir, [f.file]);
      if (!r.ran) return r;
      const rec = (
        await readTestRunRecords({ paths: [f.file], notIn: before, slug })
      )[0];
      const file = rec?.files.find((x) => x.path === f.file);
      if (rec === undefined || file === undefined) continue;
      const run = {
        outcome: file.outcome,
        failedCaseIds: rec.failures
          .filter((x) => x.path === f.file)
          .map((x) => x.caseId),
      };
      if (failsAsInRelease(run, f.casesOnlyHere ?? f.headCases))
        settled.push(f);
    }
    return { ran: true as const, settled, schemaBehind };
  });
}

function refuseUnrun(why: string): TestGateResult {
  console.error(`\nPush refused by the test gate: ${why}`);
  return { ok: false };
}
