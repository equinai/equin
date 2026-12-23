/**
 * The DOM suites (`plugins/**\/web/__tests__/`) under `bun test --parallel`,
 * with the committed Bun setup (`test/bunfig.dom.toml`). vitest is still their
 * runner (`./equin test`); this is how they are kept passing under both until
 * the switch, and it goes away with it.
 *
 *   ./equin run plugins/framework/plugins/cli/plugins/test/scripts/dom-under-bun.ts [paths…] [bun test flags]
 *
 * An argument starting with `-` goes to bun (`--isolate=modules`), the rest are paths.
 *
 * Prints bun's own output, then every failing case, every file the report does
 * not mention, and every case that ran past bun's 5 s limit yet passed (bun
 * cannot interrupt one synchronous block, so its limit does not hold there).
 * Exits 1 when anything failed or is missing from the report.
 */
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { withHostGrant } from "@plugins/infra/plugins/host/plugins/host-admission/server";
import { cpuBudget } from "@plugins/infra/plugins/host/plugins/host-admission/core";
import { asAppPath } from "@plugins/infra/plugins/host-fs/plugins/user-path/core";
import { testDataRootEnv } from "@plugins/infra/plugins/paths/core";
import {
  getWorktreeRoot,
  spawnToFile,
} from "@plugins/infra/plugins/spawn/core";
import { repoSnapshotNow } from "@plugins/framework/plugins/tooling/core";
import {
  DOM_TEST_LC_ALL,
  DOM_TEST_TIME_ZONE,
  isDomTestPath,
} from "@plugins/framework/plugins/tooling/plugins/test-layout/core";
import {
  existsSync,
  readFileSync,
} from "@plugins/packages/plugins/timed-fs/core";
import { armAwakeDeadline } from "@plugins/packages/plugins/deadline/core";
import { signalProcessGroup } from "@plugins/packages/plugins/proc-table/core";
import { sealedTestEnv } from "../cli/sealed-env";
import { tmpdirEnv, withRunTmpdir } from "../cli/run-tmpdir";
import { parseJunit } from "../core";

/** bun's per-test limit, its default. */
const TEST_LIMIT_MS = 5_000;
/**
 * The whole run is killed past this. A worker in an endless synchronous loop
 * stalls a `--parallel` run forever and nothing in bun ends it; the full suite
 * takes under a minute on a quiet host.
 */
const RUN_LIMIT_MS = 15 * 60_000;

const argv = process.argv.slice(2);
const targets = argv.filter((arg) => !arg.startsWith("-"));
const flags = argv.filter((arg) => arg.startsWith("-"));

const root = await getWorktreeRoot();
const snapshot = await repoSnapshotNow(root);
const files = [
  ...new Set(
    (targets.length > 0 ? targets : ["plugins"]).flatMap((target) => {
      const path = target.replace(/^\.\//, "").replace(/\/$/, "");
      const under = isDomTestPath(path)
        ? snapshot.all().filter((file) => file === path)
        : snapshot.under(path).filter(isDomTestPath);
      if (under.length === 0) throw new Error(`No DOM test files: ${target}`);
      return under;
    }),
  ),
].sort();

const max = Math.min(cpuBudget().B, files.length);
const exitCode = await withHostGrant(
  { lane: "background", priority: "normal", max, min: 1, work: "test" },
  (grant) =>
    grant.run(
      (share) =>
        withRunTmpdir(async (scratch) => {
          const tmp = join(scratch, "tmp");
          const dataRoot = join(scratch, "root");
          mkdirSync(tmp);
          mkdirSync(dataRoot);
          const report = join(scratch, "junit.xml");
          const log = join(scratch, "log");
          let timedOut = false;
          // Set from `onSpawn`, a callback: a holder, so the read below is not
          // narrowed to its initial value.
          const limit: { cancel: (() => void) | null } = { cancel: null };
          const started = performance.now();
          const run = await spawnToFile(
            [
              process.execPath,
              "--config=test/bunfig.dom.toml",
              "test",
              `--parallel=${share.units}`,
              "--reporter=junit",
              `--reporter-outfile=${report}`,
              ...flags,
              ...files.map((file) => `./${file}`),
            ],
            {
              cwd: root,
              processGroup: "own",
              outputPath: asAppPath(log),
              env: {
                ...sealedTestEnv(process.env),
                ...share.env(),
                ...tmpdirEnv(tmp),
                ...testDataRootEnv(asAppPath(dataRoot)),
                LC_ALL: DOM_TEST_LC_ALL,
                TZ: DOM_TEST_TIME_ZONE,
              },
              onSpawn: (child) => {
                limit.cancel = armAwakeDeadline(RUN_LIMIT_MS, () => {
                  timedOut = true;
                  signalProcessGroup(child.pid, "SIGKILL");
                });
              },
            },
          );
          limit.cancel?.();
          console.log(readFileSync(log, "utf8"));
          const seconds = Math.round((performance.now() - started) / 1000);
          console.log(
            `── ${files.length} DOM files under bun, ${share.units} workers, ${seconds} s, exit ${run.exitCode} ──`,
          );
          if (timedOut)
            console.log(
              `KILLED after ${RUN_LIMIT_MS / 60_000} min: a file never ended. The last files named above are the suspects.`,
            );
          if (!existsSync(report)) {
            console.log("bun wrote no JUnit report.");
            return 1;
          }
          const junit = parseJunit(readFileSync(report, "utf8"));
          const seen = new Set(junit.files.map((f) => f.replace(/^\.\//, "")));
          const list = (title: string, lines: string[]): void => {
            if (lines.length > 0)
              console.log(
                `${title} (${lines.length}):\n  ${lines.join("\n  ")}`,
              );
          };
          list("Failed", junit.failures);
          // Never green by silence: a file that ran no test is a failure.
          const unreported = files.filter((file) => !seen.has(file));
          list("Not in the report", unreported);
          list(
            `Passed after the ${TEST_LIMIT_MS / 1000} s limit`,
            junit.cases
              .filter(
                (c) =>
                  c.outcome === "passed" && (c.timeMs ?? 0) > TEST_LIMIT_MS,
              )
              .map((c) => `${c.timeMs} ms  ${c.file} > ${c.caseId}`),
          );
          return run.exitCode === 0 && !timedOut && unreported.length === 0
            ? 0
            : 1;
        }),
      { units: grant.units },
    ),
);
process.exit(exitCode);
