import { mkdirSync, rmSync, writeFileSync } from "fs";
import { join, relative, resolve } from "path";
import {
  envName,
  readEnv,
} from "@plugins/infra/plugins/launcher/plugins/env-names/core";
import {
  mainSlug,
  standingLines,
  standingOnMain,
  type FailingFile,
} from "@plugins/framework/plugins/cli/plugins/test/plugins/main-standing/cli";
import { readAwakeClock } from "@plugins/packages/plugins/sleep-clock/core";
import type { CliAction } from "@plugins/framework/plugins/cli/core";
import {
  withDirectOp,
  type DirectOpFlight,
} from "@plugins/framework/plugins/cli/plugins/op-runtime/cli";
import {
  cpuBudget,
  type Grant,
  type GrantShare,
} from "@plugins/infra/plugins/host/plugins/host-admission/core";
import {
  getWorktreeRoot,
  type LeftBehindProcess,
} from "@plugins/infra/plugins/spawn/core";
import {
  spawnKept,
  type KeptChild,
} from "@plugins/infra/plugins/spawn/plugins/keeper/cli";
import {
  asAppPath,
  type AppPath,
} from "@plugins/infra/plugins/host-fs/plugins/user-path/core";
import type { Namespace } from "@plugins/infra/plugins/namespace/core";
import { countingDomFiles } from "./dom-file-count";
import { runDomFilesUnderBun, type DomBunRun } from "./dom-bun";
import { sampleAndKill } from "./end-wedged";
import { testKeeper, type TestKeeper } from "./keeper";
import { sealedTestEnv } from "./sealed-env";
import {
  testDataRootEnv,
  worktreeArtifacts,
  worktreeDataDir,
} from "@plugins/infra/plugins/paths/core";
import {
  LOOP_STOPPED_AFTER_MS,
  parseJunit,
  parseLoopHeartbeat,
  readTestStatus,
  testFailureLines,
  withStuckFiles,
  writeTestStatus,
  type JunitSummary,
  type TestRunnerName,
  type TestRunnerOutcome,
  type TestStatus,
} from "@plugins/framework/plugins/cli/plugins/test/core";
import { TESTS_FAILED_EXIT } from "@plugins/framework/plugins/cli/plugins/test/plugins/record/core";
import { computeTreeHash } from "@plugins/framework/plugins/tooling/plugins/checks/core";
import {
  TEST_FILE_GLOB,
  bunTestExactArgs,
  DOM_TEST_RUNNER,
  formatDomTestFiles,
  isTestFilePath,
  partitionTestPaths,
} from "@plugins/framework/plugins/tooling/plugins/test-layout/core";
import {
  scanGlob,
  existsSync,
  readFileSync,
  statSync,
} from "@plugins/packages/plugins/timed-fs/core";
import { tmpdirEnv, withRunTmpdir } from "./run-tmpdir";
import { tmpChurnLines, watchTmpChurn, type TmpChurnWatch } from "./tmp-churn";
import {
  runIsEvidence,
  finishHarvest,
  startHarvest,
  type HarvestRunner,
} from "./harvest";
import {
  pruneVitestModuleCaches,
  retireCheckoutVitestCache,
  vitestModuleCachePath,
} from "./vitest-cache";
import { wallNow } from "@plugins/packages/plugins/deadline/core";

// No args ⇒ every test in the repo. `plugins/` is the whole of it: both runners
// are scoped to that tree (a DOM suite's path starts with `plugins/`, `isDomTestPath`).
const DEFAULT_TARGET = "plugins";

/**
 * One user-supplied path (file or directory), resolved to a repo-relative path
 * plus the repo-relative `*.test.ts(x)` files under it.
 *
 * The enumeration IS the selection: each runner is handed exactly the files
 * classified to it (test-layout core's exact spellings), never `rel` — both
 * runners read a path argument as a substring filter, so `…/live-state` would
 * also run `…/live-state-snapshot`, files the harvest was never told about.
 */
async function enumerateTests(
  root: string,
  target: string,
): Promise<{ rel: string; files: string[] }> {
  const abs = resolve(process.cwd(), target);
  if (!existsSync(abs)) {
    console.error(`No such path: ${target}`);
    process.exit(1);
  }
  // `""` is the repo root itself (`./equin test .`), which as a runner
  // path filter would match nothing rather than everything.
  const rel = relative(root, abs) || ".";
  if (rel.startsWith("..")) {
    console.error(`Path is outside the repo: ${target}`);
    process.exit(1);
  }

  if (statSync(abs).isFile()) {
    return { rel, files: isTestFilePath(rel) ? [rel] : [] };
  }

  const files: string[] = [];
  for await (const hit of scanGlob(TEST_FILE_GLOB, {
    cwd: abs,
    onlyFiles: true,
  })) {
    // `scan` walks into `node_modules`; a dependency's own test files belong to
    // neither runner's scope and would misreport both buckets.
    if (hit.split("/").includes("node_modules")) continue;
    files.push(join(rel, hit));
  }
  return { rel, files };
}

// Run vitest to completion, its output inherited (interleaving two runners'
// output would be unreadable, so the caller keeps these sequential). The banner
// is what makes a concatenated transcript attributable to a runner. `env`
// carries the host grant, so a runner that spawns workers of its own spends
// the units this op holds rather than acquiring host-wide again.
async function runRunner(
  name: string,
  argv: [string, ...string[]],
  o: {
    root: string;
    env: Record<string, string | undefined>;
    keeper: TestKeeper;
    recordPath: string;
  },
): Promise<RunnerRun> {
  console.log(`\n── ${name} ──`);
  // Kept: whatever a suite starts and leaves behind — a helper a failed or
  // killed test never ended — is killed once the runner exits (2026-11-08:
  // three socket-client.test helpers sat reparented to pid 1 for 45 h). Named,
  // so the leaking suite can be found.
  const { exitCode, leftBehind } = await spawnKept(o.keeper, argv, {
    cwd: o.root,
    env: o.env,
    recordPath: o.recordPath,
  });
  if (leftBehind.length > 0) {
    console.error(
      `\n${name} left ${leftBehind.length} process${leftBehind.length === 1 ? "" : "es"} behind — killed:\n` +
        leftBehind.map((p) => `  ${p.pid}  ${p.command}`).join("\n"),
    );
  }
  return {
    exitCode,
    wedged: [],
    wedgedFiles: [],
    leftBehind: leftBehind.map((p) => p.command),
  };
}

/**
 * bun:test, ONE PROCESS PER TEST FILE, each one `grant.run` — so at most
 * `grant.units` at once, and more as the grant grows: every file not yet
 * running waits in the grant, and a grant whose runs wait takes slots the host
 * frees (`withPoolGrant`). Sized once at the start, a run granted one slot
 * during a minute of paging ran one file at a time for 37–44 min
 * (2026-12-14, against 10.5 min at six).
 *
 * A file is the unit a test suite owns, and a process is the only boundary that
 * scopes everything a suite can leave behind: module state and process-wide
 * registries (a fake registered into `Runtime` by one file crashed the next
 * file that read it), `globalThis` / `window`, `process.env`, signal handlers —
 * and the processes it spawned. Each file's process runs under a keeper
 * (`infra/spawn/keeper`), so when the file ends, or this CLI dies, whatever it
 * started and never stopped (a helper server, an `install.sh` that ignores
 * SIGTERM, a child that detached) is SIGKILLed and named (2026-11-23: 15
 * `install.sh --dry-run` children of a timed-out test had been running for 5
 * days).
 *
 * `bun test --isolate` (a fresh global per file in one process) was measured
 * first and rejected: over the whole suite one process grew to 55 GB.
 *
 * Each file's output goes to its own file and is printed whole only when the
 * file fails, so concurrent files never interleave; its JUnit report likewise,
 * merged into `reportPath` for the run's record. Each process is watched for a
 * stopped event loop on its own heartbeat (`watchLoop`).
 */
async function runBunFiles(
  files: readonly string[],
  o: {
    root: string;
    env: Record<string, string | undefined>;
    scratch: string;
    reportPath: string;
    /** The run's grant: each file spends one unit of it. */
    grant: Grant;
    keeper: TestKeeper;
    samplePath: (index: number) => string;
    /** Called with how many files have finished, as each does. */
    onFilesDone: (done: number) => void;
    /** Counts each file's temp-dir churn (tmp-churn.ts); null where not watched. */
    churn: TmpChurnWatch | null;
  },
): Promise<RunnerRun> {
  let width = Math.min(o.grant.units, files.length);
  console.log(
    `\n── bun:test ── ${files.length} file${files.length === 1 ? "" : "s"}, one process each, ${width} at a time`,
  );
  const dir = join(o.scratch, "bun-files");
  mkdirSync(dir, { recursive: true });
  const reports: string[] = [];
  const wedged: string[] = [];
  const wedgedFiles: string[] = [];
  const leftBehind: string[] = [];
  let exitCode = 0;
  let done = 0;
  let failing = 0;
  const progressEvery = Math.max(1, Math.ceil(files.length / 10));

  const runOne = async (
    file: string,
    index: number,
    share: GrantShare,
  ): Promise<void> => {
    const grown = Math.min(o.grant.units, files.length);
    if (grown > width) {
      width = grown;
      console.log(`bun:test now ${width} at a time (the host freed slots)`);
    }
    const report = join(dir, `${index}.xml`);
    const output = join(dir, `${index}.log`);
    const heartbeatPath = join(dir, `${index}.heartbeat`);
    // Its own TMPDIR inside the run's root, so what it makes there is its
    // own to count (tmp-churn.ts) — and still removed with the run.
    const tmpName = `file-${index}`;
    const fileTmp = join(o.scratch, tmpName);
    mkdirSync(fileTmp);
    o.churn?.track(tmpName, file);
    // And its own data root (infra/paths CLAUDE.md, § A test's data root).
    const dataRoot = join(o.scratch, `root-${index}`);
    mkdirSync(dataRoot);
    const armed: { watch: LoopWatch | null } = { watch: null };
    let result: { exitCode: number; leftBehind: LeftBehindProcess[] };
    try {
      result = await spawnKept(
        o.keeper,
        [
          process.execPath,
          "test",
          "--reporter=junit",
          `--reporter-outfile=${report}`,
          ...bunTestExactArgs([file]),
        ],
        {
          recordPath: join(dir, `${index}.keeper`),
          cwd: o.root,
          // Its own unit only: the files share the grant, so none may
          // believe it holds all of it (a nested op would spend N² units).
          env: {
            ...o.env,
            ...share.env(),
            ...tmpdirEnv(fileTmp),
            ...testDataRootEnv(asAppPath(dataRoot)),
            [envName("TEST_HEARTBEAT")]: heartbeatPath,
          },
          outputPath: asAppPath(output),
          onSpawn: (child) => {
            armed.watch = watchLoop(file, child, {
              heartbeatPath,
              samplePath: o.samplePath(index),
            });
          },
        },
      );
      armed.watch?.cancel();
      const sample = (await armed.watch?.end()) ?? null;
      if (sample !== null) {
        wedged.push(sample);
        wedgedFiles.push(file);
      }
    } finally {
      armed.watch?.cancel();
    }
    if (existsSync(report)) reports.push(readFileSync(report, "utf8"));
    // bun writes no report for a process that ran no case (a compile-only
    // guard file): said here, so the file reads as loaded with no cases, as
    // it did when it shared a process with files that had some.
    else if (result.exitCode === 0) reports.push(emptySuite(file));
    done += 1;
    o.onFilesDone(done);
    if (result.exitCode !== 0) {
      failing += 1;
      if (exitCode === 0) exitCode = result.exitCode;
      console.log(`\n✗ ${file} (exit ${result.exitCode})`);
      process.stdout.write(
        existsSync(output) ? readFileSync(output, "utf8") : "",
      );
    }
    if (result.leftBehind.length > 0) {
      console.error(
        `\n${file} left ${result.leftBehind.length} process${result.leftBehind.length === 1 ? "" : "es"} behind — killed:\n` +
          result.leftBehind.map((p) => `  ${p.pid}  ${p.command}`).join("\n"),
      );
      leftBehind.push(...result.leftBehind.map((p) => p.command));
    }
    if (done % progressEvery === 0 || done === files.length)
      console.log(
        `bun:test ${done}/${files.length} files done, ${failing} failing`,
      );
  };

  // Every file queues in the grant at once, in order. The first to throw
  // stops every file not started yet; the files already running are waited
  // out (the run's grant and scratch dir outlive none of them) and the first
  // error is rethrown.
  let stopped = false;
  const filesDone = await Promise.allSettled(
    files.map((file, index) =>
      o.grant.run(async (share) => {
        if (stopped) return;
        try {
          await runOne(file, index, share);
        } catch (err) {
          stopped = true;
          throw err;
        }
      }),
    ),
  );
  for (const done of filesDone)
    if (done.status === "rejected") throw done.reason;
  // One report for the run's record: the parser reads suites and cases by
  // tag, so the per-file documents concatenate (their XML declarations cut).
  writeFileSync(
    o.reportPath,
    `<testsuites>\n${reports.map((r) => r.replace(/<\?xml[^>]*\?>/g, "")).join("\n")}\n</testsuites>\n`,
  );
  if (files.length > 1 && exitCode === 0)
    console.log(`bun:test: all ${files.length} files passed`);
  return { exitCode, wedged, wedgedFiles, leftBehind };
}

/** A JUnit suite for `file` with no cases, spelled as bun names its suites. */
function emptySuite(file: string): string {
  const path = file
    .replace(/&/g, "&amp;")
    .replace(/"/g, "&quot;")
    .replace(/</g, "&lt;");
  return `<testsuite name="${path}" file="${path}" tests="0" failures="0" time="0" />`;
}

interface RunnerRun {
  exitCode: number;
  /** The loop-stopped sample of each process declared wedged (none: empty). */
  wedged: readonly string[];
  /**
   * The test files whose own process wedged (bun:test's per-file processes);
   * empty when the wedge, if any, was the whole runner's.
   */
  wedgedFiles: readonly string[];
  /** The command lines of the processes left in the runner's group, killed. */
  leftBehind: string[];
}

interface LoopWatch {
  /** The run is over: the sample path when it was declared wedged, else null. */
  end(): Promise<string | null>;
  cancel(): void;
}

/**
 * Arm the loop-stopped bound on a spawned runner: a one-shot timer, re-armed
 * from each heartbeat to fire when that beat turns LOOP_STOPPED_AFTER_MS old
 * (in awake time), never a poll. Where the awake clock does not exist (off
 * darwin) nothing is armed, and that is said once.
 */
function watchLoop(
  name: string,
  child: KeptChild,
  loop: { heartbeatPath: string; samplePath: string },
): LoopWatch {
  const spawnedAt = awakeNow();
  if (spawnedAt === null) {
    console.log(
      `(${name}: no awake clock on this platform — a stopped event loop is not detected)`,
    );
    return { end: () => Promise.resolve(null), cancel: () => {} };
  }
  let timer: ReturnType<typeof setTimeout> | null = null;
  // Settled into a result as it happens, so a sampler that threw is never an
  // unhandled rejection before the runner's exit lets `end` read it.
  let wedging: Promise<
    { ok: true; samplePath: string } | { ok: false; error: unknown }
  > | null = null;
  // A check that cannot read the heartbeat cannot vouch for the runner: it is
  // killed, and the run ends with that error (rethrown from `end`) — never an
  // uncaught throw in a timer, never a runner left unwatched.
  let broken: { error: unknown } | null = null;
  const lastBeat = (): number => {
    if (!existsSync(loop.heartbeatPath)) return spawnedAt;
    return parseLoopHeartbeat(readFileSync(loop.heartbeatPath, "utf8"));
  };
  const check = (): void => {
    timer = null;
    let idle: number;
    try {
      idle = (awakeNow() ?? spawnedAt) - lastBeat();
    } catch (error) {
      broken = { error };
      child.end();
      return;
    }
    if (idle < LOOP_STOPPED_AFTER_MS) {
      timer = setTimeout(check, LOOP_STOPPED_AFTER_MS - idle);
      return;
    }
    wedging = declareWedged(name, child, loop.samplePath, idle).then(
      (samplePath) => ({ ok: true as const, samplePath }),
      (error: unknown) => ({ ok: false as const, error }),
    );
  };
  timer = setTimeout(check, LOOP_STOPPED_AFTER_MS);
  return {
    end: async () => {
      if (broken !== null) throw broken.error;
      if (wedging === null) return null;
      const wedged = await wedging;
      if (!wedged.ok) throw wedged.error;
      return wedged.samplePath;
    },
    cancel: () => {
      if (timer !== null) clearTimeout(timer);
      timer = null;
    },
  };
}

function awakeNow(): number | null {
  const clock = readAwakeClock();
  return clock.supported ? clock.awakeMs : null;
}

/** Sample the stopped runner's stack, then kill it; resolves to the sample's path. */
async function declareWedged(
  name: string,
  child: KeptChild,
  samplePath: string,
  idleMs: number,
): Promise<string> {
  const minutes = (idleMs / 60_000).toFixed(1);
  const pid = child.programPid();
  if (pid === null) {
    child.end();
    throw new Error(
      `${name}: its keeper has not started it after ${minutes} min`,
    );
  }
  console.error(
    `\n${name} (pid ${pid}) is WEDGED: its event loop has not turned for ${minutes} min of awake time, so no test timeout can fire. Sampling its stack to ${samplePath}, then killing it.`,
  );
  await sampleAndKill({
    pid,
    samplePath,
    kill: child.end,
  });
  return samplePath;
}

interface DomRunOptions {
  root: AppPath;
  env: Record<string, string | undefined>;
  share: GrantShare;
  scratch: string;
  keeper: TestKeeper;
  slug: Namespace;
  reportPath: string;
  samplePath: (pid: number) => string;
  onFilesDone: (done: number) => void;
  churn: TmpChurnWatch | null;
}

type DomRun = RunnerRun & Pick<DomBunRun, "stuck" | "stalled">;

/** The DOM files on the runner test-layout names (`DOM_TEST_RUNNER`). */
async function runDomFiles(
  dom: readonly string[],
  o: DomRunOptions,
): Promise<DomRun> {
  // Its workers share one pool, so its files share one TMPDIR and are counted
  // together.
  const tmpName = "dom-tmp";
  o.churn?.track(
    tmpName,
    `${DOM_TEST_RUNNER} (${dom.length} file${dom.length === 1 ? "" : "s"}, one dir)`,
  );
  if (DOM_TEST_RUNNER === "vitest") return runVitest(dom, tmpName, o);
  const run = await runDomFilesUnderBun(dom, { ...o, tmpName });
  return { ...run, wedged: [], wedgedFiles: [] };
}

/**
 * The DOM files under vitest: what ran them before `bun:dom`, kept while
 * switching back must stay one line (`DOM_TEST_RUNNER`).
 */
async function runVitest(
  dom: readonly string[],
  tmpName: string,
  o: DomRunOptions,
): Promise<DomRun> {
  // vitest has no exact-path argument: its files go in as the config's
  // `include`, from a list in the run's scratch root.
  const list = join(o.scratch, "vitest-files.txt");
  writeFileSync(list, formatDomTestFiles(dom));
  const tmp = join(o.scratch, tmpName);
  const dataRoot = join(o.scratch, "dom-root");
  const done = join(o.scratch, "vitest-files-done");
  // Its module cache, outside the checkout (vitest-cache.ts): its default
  // under `node_modules` floods the checkout's watch.
  const cache = await vitestModuleCachePath(o.slug);
  await retireCheckoutVitestCache(o.root);
  mkdirSync(tmp);
  mkdirSync(dataRoot);
  const run = await countingDomFiles(done, o.onFilesDone, () =>
    // `bun x vitest` resolves the repo's own vitest and honors its
    // `#!/usr/bin/env node` shebang — never Bun's runtime. `vitest run` picks
    // up the root `vitest.config.ts` from `cwd`.
    runRunner(
      "vitest",
      [
        process.execPath,
        "x",
        "vitest",
        "run",
        `--maxWorkers=${o.share.units}`,
        // `default` first: naming any reporter replaces vitest's console
        // output unless it is named too.
        "--reporter=default",
        "--reporter=junit",
        "--reporter=./test/vitest-file-count.ts",
        `--outputFile.junit=${o.reportPath}`,
        `--fsModuleCachePath=${cache}`,
      ],
      {
        root: o.root,
        keeper: o.keeper,
        recordPath: join(o.scratch, "vitest-keeper"),
        env: {
          ...o.env,
          ...o.share.env(),
          ...tmpdirEnv(tmp),
          ...testDataRootEnv(asAppPath(dataRoot)),
          [envName("TEST_DOM_FILES")]: list,
          [envName("TEST_DOM_DONE")]: done,
        },
      },
    ),
  );
  return { ...run, stuck: [], stalled: null };
}

/**
 * What one runner's exit and JUnit report say failed, as stable identities (see
 * `TestRunnerOutcome.failures`). The report is read and then deleted: the
 * outcome in `test-status.json` is the durable record, the XML only its source.
 */
function runnerOutcome(
  runner: TestRunnerName,
  files: readonly string[],
  reportPath: string,
  run: { exitCode: number } & Pick<RunnerRun, "wedged" | "leftBehind"> &
    Partial<Pick<DomBunRun, "stuck" | "stalled">>,
): { outcome: TestRunnerOutcome; report: JunitSummary | null } {
  const { wedged, leftBehind } = run;
  let { exitCode } = run;
  const failures: string[] = [];
  for (const sample of wedged) {
    failures.push(
      `(${runner} wedged: its event loop stopped for ${LOOP_STOPPED_AFTER_MS / 60_000} min and it was killed; stack sampled to ${sample})`,
    );
  }
  if (run.stalled != null) failures.push(`(${runner} killed: ${run.stalled})`);
  const unreported: string[] = [];
  // Also handed back whole: the harvest attributes it per file (harvest.ts).
  let report: JunitSummary | null = null;
  if (existsSync(reportPath)) {
    report = parseJunit(readFileSync(reportPath, "utf8"));
    rmSync(reportPath);
  }
  const stuck = run.stuck ?? [];
  report = withStuckFiles(report, files, stuck);
  if (report === null)
    // Nothing can be said of the other files; these are known.
    failures.push(...stuck.map((s) => `${s.file} > (stuck)`));
  else {
    failures.push(...report.failures);
    // A file that threw while loading never reaches the report — nor does one
    // that registered no cases — so all that can be said is that it is missing.
    const reported = new Set(report.files);
    unreported.push(...files.filter((file) => !reported.has(file)));
  }
  // bun's parallel run reports every file it ran, even one with no case: a
  // missing one never ran, so it fails the run (never green by silence).
  if (runner === "bun:dom") {
    failures.push(...unreported.map((file) => `${file} > (never reported)`));
    if (report === null) failures.push(`(${runner} wrote no report)`);
    if (exitCode === 0 && failures.length > 0) exitCode = 1;
  }
  if (exitCode !== 0 && failures.length === 0)
    failures.push(`(${runner} exited ${exitCode})`);
  return {
    outcome: {
      runner,
      exitCode,
      files: files.length,
      failures,
      unreported,
      leftBehind,
    },
    report,
  };
}

/**
 * Under a failing run, where each failing file stands on main (main-standing):
 * already failing there — its report (and task, if any), so the failure is not
 * diagnosed and filed again — or not, so it is most likely this checkout's.
 * Not on main's own checkout (nothing to compare against) nor when the caller
 * judges the failures itself (`TEST_NO_STANDING`: the push gate). Main's
 * reports unreadable is said beside the judgements (`reportsError`).
 */
async function printStanding(
  root: string,
  slug: string,
  runners: readonly HarvestRunner[],
): Promise<void> {
  if (readEnv("TEST_NO_STANDING") === "1" || slug === mainSlug()) return;
  const failing: FailingFile[] = [];
  for (const r of runners) {
    if (r.wedged || r.report === null) continue;
    const report = r.report;
    for (const path of r.files) {
      const stats = report.byFile[path];
      if (stats !== undefined && stats.failed > 0)
        failing.push({
          path,
          failedCaseIds: report.failureDetails
            .filter((d) => d.file === path)
            .map((d) => d.caseId),
        });
      // Missing from a red runner's report: it did not load.
      else if (stats === undefined && r.exitCode !== 0)
        failing.push({ path, failedCaseIds: [] });
    }
  }
  if (failing.length === 0) return;
  const result = await standingOnMain(asAppPath(root), failing);
  console.error(
    standingLines(result, { failuresRecorded: runIsEvidence() }).join("\n"),
  );
}

/**
 * The run-level single-flight for a test run: an identical `./equin test`
 * already in flight in this worktree — the same test FILES (however the paths
 * that selected them were spelled), on the same TREE — is joined instead of
 * run again. `undefined` (no flight) when the tree hash is unavailable
 * (`computeTreeHash` fails open): with no hash there is no correctness bar.
 *
 * The joiner writes its OWN `test-status-<opId>.json` — the leader's runners,
 * marked `adoptedFrom` — so `await` reads every test op's verdict the same way,
 * by its own id, and prints the failure summary `await` renders.
 */
function testFlight(
  files: readonly string[],
  targets: string[],
  treeHash: string | null,
): DirectOpFlight<"test"> | undefined {
  if (treeHash === null) return undefined;
  return {
    // A run inside the Agent Bash sandbox can fail for the sandbox's own
    // reasons: one outside (the push gate's) never adopts its verdict.
    key: JSON.stringify({
      files: [...files].sort(),
      treeHash,
      sandboxed: !runIsEvidence(),
    }),
    adopt: ({ outcome, leader }, ctx) => {
      const ago = Math.max(
        0,
        Math.round((wallNow("human-time") - leader.startedAt) / 1000),
      );
      console.log(
        `Joined in-flight test ${leader.id} (same files, same tree, started ${ago}s ago) — its verdict: ${outcome}.`,
      );
      const led = readTestStatus(ctx.slug, leader.id);
      if (led === null) {
        // The verdict is still the leader's; only the detail is gone.
        console.error(
          `(the leader's test record is gone: ${worktreeArtifacts.testStatus(ctx.slug, leader.id)})`,
        );
        return outcome;
      }
      const now = new Date().toISOString();
      const own: TestStatus = {
        opId: ctx.opId,
        pid: process.pid,
        startedAt: now,
        targets,
        status: outcome === "success" ? "passed" : "failed",
        finishedAt: now,
        runners: led.runners,
        adoptedFrom: leader.id,
      };
      writeTestStatus(ctx.slug, own);
      for (const line of testFailureLines(own)) console.log(line);
      if (outcome !== "success") console.error("\nFAILED (adopted)");
      return outcome;
    },
  };
}

const run: CliAction<[string[]], object> = async (paths) => {
  const root = await getWorktreeRoot();
  const targets = paths.length > 0 ? paths : [DEFAULT_TARGET];

  // Classify first: which buckets have files decides which runners run at
  // all, and the counts are what the closing summary reports.
  const runnerArgs: string[] = [];
  // A Set, because overlapping args (`test plugins plugins/page`) enumerate
  // the same file twice and the runners deduplicate — the counts must too.
  const found = new Set<string>();
  for (const target of targets) {
    const { rel, files } = await enumerateTests(root, target);
    // Repo-relative rather than the literal argv the user typed: what the run
    // reports as its targets. The runners get the enumerated files instead.
    runnerArgs.push(rel);
    for (const file of files) found.add(file);
  }
  const { bun, dom, orphan } = partitionTestPaths([...found]);

  // A path in NEITHER runner's scope. `test-layout:runner-split` rule (c)
  // rejects these repo-wide, so this can only fire on a file the check has
  // not seen yet — and it must be loud, because such a file looks tested
  // and never runs. Refused HERE, before the op below: this is a
  // classification failure, not a test outcome, and it must not queue for a
  // host CPU slot (minutes, under load) just to be told the path was wrong.
  // Same for an empty selection.
  if (orphan.length > 0) {
    console.error(
      `\nIn neither runner's scope (these tests would NOT run):\n  ${orphan.join("\n  ")}\n` +
        "Run `./equin check test-layout:runner-split` for the rule.",
    );
    process.exit(1);
  }

  // Nothing to run at all. Reporting that as success would be the same lie
  // the command exists to prevent — a green result for tests that never ran —
  // so it is an explicit failure naming the paths.
  if (found.size === 0) {
    console.error(`\nNo test files under: ${runnerArgs.join(", ")}`);
    process.exit(1);
  }

  // A test run is an OP, like a direct check: it takes a host CPU grant (its
  // queue time visible as a `host-grant` wait), plants the worktree op marker
  // (the conversation reads "working", the banner reads "Test in progress")
  // and lands an op-log record. The lifecycle is shared with `check` and
  // `run` — see op-runtime/cli/direct-op.ts; what is this
  // command's own is which runners to spawn and what their exits mean.
  //
  // The grant is the elastic share (the run's fan-out, at most `cpuBudget().B`,
  // is a ceiling; the acquire hands back what it could get, `>= 1`, and the
  // share grows toward it while bun:test files wait in it), and each runner
  // in turn spends it: bun:test one unit per one-file process
  // (`runBunFiles`), bun:dom as `--parallel=<units>`.
  // Compiled once per machine, before the op: no host slot waits for it.
  const keeper = await testKeeper();
  // The tree hash, before the op: the run-level single-flight is keyed on it, and
  // a duplicate must find the in-flight run before it queues for a host slot.
  const treeHash = await computeTreeHash(root);
  // The harvest's digests (Debug → Tests), before the op and before either
  // runner starts, so no file changes mid-graph. Never fails the run.
  // `all`: no paths given — the whole suite.
  const harvest = await startHarvest(
    root,
    [...found],
    paths.length > 0 ? "paths" : "all",
  );

  const outcome = await withDirectOp(
    "test",
    {
      // The ceiling is the run's own fan-out, never more: one bun:test process
      // per file, one DOM worker per file, at most. Asking for B
      // regardless let a one-plugin run take every free slot and hold it while
      // using one core (2026-11-06: one test held all six background slots,
      // and a 1 s suite queued 4–6 min behind such holders).
      max: Math.max(
        1,
        Math.min(cpuBudget().B, Math.max(bun.length, dom.length)),
      ),
      flight: testFlight([...found], runnerArgs, treeHash),
    },
    // Every dir a test makes through `os.tmpdir()` lands in this run's own
    // scratch root, removed when the run ends — see run-tmpdir.ts.
    // The runners are the run's whole work, one after the other, each
    // spending the grant: bun:test one unit per file, bun:dom every unit the
    // grant holds when it starts.
    (grant, ctx) =>
      withRunTmpdir(async (scratch) => {
        // Sealed: the declared allowlist, never the launching shell's
        // whole environment (sealed-env.ts). Each runner adds the share
        // it was handed.
        const env = {
          ...sealedTestEnv(process.env),
          ...tmpdirEnv(scratch),
        };
        // The run's machine-readable record, written before either runner starts
        // so a killed run reads `running` rather than a previous run's verdict.
        // `toolchain upgrade` compares two of these, before and after.
        const { slug } = ctx;
        const status: TestStatus = {
          opId: ctx.opId,
          pid: process.pid,
          startedAt: new Date().toISOString(),
          targets: runnerArgs,
          status: "running",
          finishedAt: null,
          runners: [],
        };
        writeTestStatus(slug, status);
        // The op's live count: test files finished, over both runners.
        // Its three parts are steps: which one a long run is in. A nested run
        // has no record of its own.
        const step = <T>(name: string, fn: () => Promise<T>): Promise<T> =>
          ctx.profiler ? ctx.profiler.step(name, fn) : fn();
        const filesDone = (done: number): void =>
          ctx.profiler?.progress({ done, total: bun.length + dom.length });
        filesDone(0);
        // Started before either runner, so no file's first paths are missed.
        const started = await watchTmpChurn(scratch);
        const churn = started.kind === "watching" ? started.watch : null;
        if (started.kind === "uncounted")
          console.log(`(temp-dir churn is not counted: ${started.why})`);
        try {
          const bunReport = worktreeArtifacts.testReport(slug, ctx.opId, "bun");
          const domReport = worktreeArtifacts.testReport(slug, ctx.opId, "dom");

          const bunRun =
            bun.length > 0
              ? await step("bun:test", () =>
                  runBunFiles(bun, {
                    root,
                    env,
                    scratch,
                    keeper,
                    reportPath: bunReport,
                    grant,
                    onFilesDone: filesDone,
                    churn,
                    samplePath: (index) =>
                      join(
                        worktreeDataDir(slug),
                        `test-wedged-${ctx.opId}-bun-${index}-sample.txt`,
                      ),
                  }),
                )
              : null;
          const domRun =
            dom.length > 0
              ? await grant.run(
                  (share) =>
                    step(DOM_TEST_RUNNER, () =>
                      runDomFiles(dom, {
                        root,
                        env,
                        share,
                        scratch,
                        keeper,
                        slug,
                        reportPath: domReport,
                        samplePath: (pid) =>
                          join(
                            worktreeDataDir(slug),
                            `test-wedged-${ctx.opId}-dom-${pid}-sample.txt`,
                          ),
                        onFilesDone: (done) => filesDone(bun.length + done),
                        churn,
                      }),
                    ),
                  // Every unit the grant holds now (grown during bun:test
                  // or not): either DOM runner sizes its pool once.
                  { units: grant.units },
                )
              : null;

          const bunOutcome =
            bunRun === null
              ? null
              : runnerOutcome("bun:test", bun, bunReport, bunRun);
          const domOutcome =
            domRun === null
              ? null
              : runnerOutcome(DOM_TEST_RUNNER, dom, domReport, domRun);
          const bunExit = bunOutcome?.outcome.exitCode ?? null;
          const domExit = domOutcome?.outcome.exitCode ?? null;

          // The summary names BOTH buckets, always — an empty one is stated, never
          // implied by silence. That line is the whole reason this command exists:
          // `bun test <plugin-dir>` is green and partial in exactly the case where
          // this prints "no jsdom tests under this path".
          const where = targets.length > 1 ? "these paths" : "this path";
          const report = (
            label: string,
            exit: number | null,
            count: number,
            empty: string,
          ) =>
            console.log(
              exit === null
                ? `${label.padEnd(10)}${empty} under ${where}`
                : `${label.padEnd(10)}${count} ${count === 1 ? "file " : "files"}   exit ${exit}`,
            );
          console.log("");
          report("bun:test", bunExit, bun.length, "no bun:test files");
          report(DOM_TEST_RUNNER, domExit, dom.length, "no jsdom tests");
          if (churn !== null) {
            const counted = await churn.finish();
            for (const line of tmpChurnLines(counted)) console.log(line);
            status.tmpChurn = {
              complete: counted.complete,
              files: counted.entries,
            };
          }

          const failed = [
            bunExit !== null && bunExit !== 0 ? "bun:test" : null,
            domExit !== null && domExit !== 0 ? DOM_TEST_RUNNER : null,
          ].filter((name): name is string => name !== null);
          const harvested: HarvestRunner[] = [];
          if (bunRun !== null && bunOutcome !== null) {
            status.runners.push(bunOutcome.outcome);
            // A wedged file's process was killed before it could report: it is
            // left out of the per-file attribution, every other file kept.
            const wedgedFiles = new Set(bunRun.wedgedFiles);
            harvested.push({
              runner: "bun:test",
              files: bun.filter((file) => !wedgedFiles.has(file)),
              exitCode: bunOutcome.outcome.exitCode,
              wedged: false,
              report: bunOutcome.report,
            });
          }
          if (domRun !== null && domOutcome !== null) {
            status.runners.push(domOutcome.outcome);
            for (const file of domOutcome.outcome.unreported)
              console.error(`\n${file} is missing from the report`);
            harvested.push({
              runner: DOM_TEST_RUNNER,
              files: dom,
              exitCode: domOutcome.outcome.exitCode,
              // Killed as a whole: what it reported is not all that ran. A
              // stuck file alone is that file's own failure.
              wedged: domRun.stalled !== null,
              report: domOutcome.report,
            });
          }
          status.status = failed.length === 0 ? "passed" : "failed";
          status.finishedAt = new Date().toISOString();
          writeTestStatus(slug, status);
          // The harvest record, by the LEADER only: a run that joined an
          // identical in-flight run (`testFlight`'s adopt) never gets here.
          if (harvest.ok) {
            const { start } = harvest;
            await step("harvest", () =>
              finishHarvest({
                start,
                root,
                slug,
                opId: ctx.opId,
                treeHashBefore: treeHash,
                treeHashAfter: () => computeTreeHash(root),
                runners: harvested,
              }),
            );
          }
          // Cleanup, once the verdict and the harvest are written: a failure
          // here must not cost the run its result.
          if (domRun !== null) await pruneVitestModuleCaches();
          if (failed.length === 0) return "success";
          console.error(`\nFAILED: ${failed.join(", ")}`);
          await printStanding(root, slug, harvested);
          return "failed";
        } finally {
          await churn?.stop();
        }
      }),
  );
  // The tests ran and some failed — a verdict, told apart from a run that
  // could not be done (exit 1) for whoever supervises runs.
  if (outcome === "failed") process.exit(TESTS_FAILED_EXIT);
  if (outcome !== "success") process.exit(1);
};

export default run;
