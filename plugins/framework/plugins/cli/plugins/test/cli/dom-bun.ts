import { mkdirSync } from "fs";
import { join } from "path";
import type { AppPath } from "@plugins/infra/plugins/host-fs/plugins/user-path/core";
import { asAppPath } from "@plugins/infra/plugins/host-fs/plugins/user-path/core";
import type { GrantShare } from "@plugins/infra/plugins/host/plugins/host-admission/core";
import { envName } from "@plugins/infra/plugins/launcher/plugins/env-names/core";
import { testDataRootEnv } from "@plugins/infra/plugins/paths/core";
import { spawnKept } from "@plugins/infra/plugins/spawn/plugins/keeper/cli";
import {
  bunDomExactArgs,
  DOM_TEST_BUNFIG,
  DOM_TEST_LC_ALL,
  DOM_TEST_TIME_ZONE,
} from "@plugins/framework/plugins/tooling/plugins/test-layout/core";
import { followingFile } from "@plugins/framework/plugins/cli/plugins/op-runtime/cli";
import { watchDomRun, type DomWatchResult, type StuckFile } from "./dom-watch";
import type { TestKeeper } from "./keeper";
import { tmpdirEnv } from "./run-tmpdir";

export interface DomBunRun {
  exitCode: number;
  stuck: StuckFile[];
  /** Why the whole run was killed, or null: it ended by itself. */
  stalled: string | null;
  /** The command lines of the processes the files left running, killed. */
  leftBehind: string[];
}

/**
 * The fewest workers a run gets. With one, bun runs the tests in the runner's
 * own process, so ending a stuck file would end the run and every result with
 * it. A worker takes about 0.5 GB, a grant unit reserves 3.6 GB.
 */
const MIN_WORKERS = 2;

/**
 * The DOM suites, in one `bun test --parallel` (the config, jsdom and the
 * preloads: test/bunfig.dom.toml), one worker per unit of `share`. Its output
 * is passed through: bun prints each failing file whole, as it ends.
 *
 * bun sizes its pool once, so a grant that grows during the run is not used.
 *
 * A stuck worker is ended and its file failed (dom-watch.ts). The workers
 * share one TMPDIR and one data root, as vitest's did: a temp dir or a process
 * left behind is the run's, not traced to a file.
 */
export async function runDomFilesUnderBun(
  files: readonly string[],
  o: {
    root: AppPath;
    env: Record<string, string | undefined>;
    share: GrantShare;
    scratch: string;
    keeper: TestKeeper;
    /** The dir under `scratch` the suites get as TMPDIR; made here. */
    tmpName: string;
    reportPath: string;
    samplePath: (pid: number) => string;
    onFilesDone: (done: number) => void;
  },
): Promise<DomBunRun> {
  const workers = Math.max(MIN_WORKERS, o.share.units);
  console.log(
    `\n── bun:dom ── ${files.length} file${files.length === 1 ? "" : "s"}, ${workers} workers`,
  );
  const tmp = join(o.scratch, o.tmpName);
  const dataRoot = join(o.scratch, "dom-root");
  const progressPath = join(o.scratch, "dom-progress");
  mkdirSync(tmp);
  mkdirSync(dataRoot);
  // Set from `onSpawn`, a callback: a holder, so the reads below are not
  // narrowed to the initial null.
  const armed: { watch: ReturnType<typeof watchDomRun> | null } = {
    watch: null,
  };
  try {
    const { exitCode, leftBehind } = await followingFile(
      {
        file: progressPath,
        name: "dom-progress",
        what: "test: the count of DOM files done",
        look: () => armed.watch?.read(),
      },
      () =>
        spawnKept(
          o.keeper,
          [
            process.execPath,
            `--config=${DOM_TEST_BUNFIG}`,
            "test",
            `--parallel=${workers}`,
            // Should this CLI be SIGKILLed: bun then ends itself and its workers.
            "--no-orphans",
            "--only-failures",
            "--reporter=junit",
            `--reporter-outfile=${o.reportPath}`,
            ...bunDomExactArgs(files),
          ],
          {
            recordPath: join(o.scratch, "dom-keeper"),
            cwd: o.root,
            env: {
              ...o.env,
              ...o.share.env(),
              ...tmpdirEnv(tmp),
              ...testDataRootEnv(asAppPath(dataRoot)),
              // Read once, when a process starts; test/setup.ts asserts both.
              LC_ALL: DOM_TEST_LC_ALL,
              TZ: DOM_TEST_TIME_ZONE,
              [envName("TEST_DOM_PROGRESS")]: progressPath,
            },
            onSpawn: (child) => {
              armed.watch = watchDomRun({
                progressPath,
                runnerPid: child.programPid,
                samplePath: o.samplePath,
                onFilesDone: o.onFilesDone,
              });
            },
          },
        ),
    );
    const watched: DomWatchResult = (await armed.watch?.end()) ?? {
      stuck: [],
      stalled: null,
      leftBehind: [],
    };
    const left = [...leftBehind, ...watched.leftBehind];
    if (left.length > 0)
      console.error(
        `\nThe DOM files left ${left.length} process${left.length === 1 ? "" : "es"} behind — killed:\n` +
          left.map((p) => `  ${p.pid}  ${p.command}`).join("\n"),
      );
    return {
      exitCode,
      stuck: watched.stuck,
      stalled: watched.stalled?.why ?? null,
      leftBehind: left.map((p) => p.command),
    };
  } finally {
    armed.watch?.cancel();
  }
}
