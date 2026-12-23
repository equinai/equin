import type {
  RepoFiles,
  RepoSnapshot,
} from "@plugins/framework/plugins/tooling/core";
import {
  DOM_TEST_BUN_PRELOAD,
  DOM_TEST_BUNFIG,
  DOM_TEST_RUNNER,
  DOM_TEST_SETUP_FILE,
  type DomTestRunner,
  isDomTestPath,
  isTestFilePath,
} from "@plugins/framework/plugins/tooling/plugins/test-layout/core";
import { lockedBunVersion } from "@plugins/framework/plugins/cli/plugins/bootstrap/core";
import {
  buildModuleGraph,
  NO_OUTSIDE_FILES,
  npmResolutionsKey,
  recordKey,
  type ModuleGraph,
  type RecordStore,
} from "@plugins/plugin-meta/plugins/plugin-records/core";

/**
 * Bump when what a digest means changes without any keyed input changing (a
 * new runner input, a different reading of an existing one). Every harvested
 * verdict under the old version stops matching the checkout's digests: the
 * page reads every file `stale` until a run lands again.
 */
export const TEST_DIGEST_VERSION = "test-digest-1";

/** The bun:test runner's inputs besides a file's own closure. */
export const BUN_RUNNER_CONFIG = "bunfig.toml";
export const BUN_RUNNER_PRELOAD = "test/bun-preload.ts";

/**
 * What each DOM runner reads besides a file's own closure: `config` by its
 * bytes (null: none that is not code), `entries` by static closure.
 */
export const DOM_RUNNER_INPUTS: Record<
  DomTestRunner,
  { config: string | null; entries: readonly string[] }
> = {
  "bun:dom": {
    config: DOM_TEST_BUNFIG,
    entries: [DOM_TEST_BUN_PRELOAD, DOM_TEST_SETUP_FILE],
  },
  vitest: {
    config: null,
    entries: ["vitest.config.ts", DOM_TEST_SETUP_FILE],
  },
};

/** Where a checkout pins its toolchain, Bun included (mise, per checkout). */
export const TOOLCHAIN_LOCK = "mise.lock";

/**
 * The Bun release a checkout's bun:test files run on: the one `TOOLCHAIN_LOCK`
 * records, as the bootstrap's re-exec reads it (`lockedBunVersion` — every
 * `./equin` command re-executes under it, and bun:test files are spawned from
 * that process), or null when the checkout pins none the re-exec honours (no
 * lock, no bun entry, several, or not one exact release): then it runs on
 * whatever Bun started it.
 */
export async function pinnedBunOf(
  snapshot: RepoSnapshot,
): Promise<string | null> {
  if (!snapshot.has(TOOLCHAIN_LOCK)) return null;
  const text = await snapshot.read(TOOLCHAIN_LOCK);
  if (text === null)
    throw new Error(
      `[test-digest] ${TOOLCHAIN_LOCK} is in ${snapshot.root}'s file set but could not be read`,
    );
  return lockedBunVersion(text);
}

/**
 * The runtime a checkout's tests run on, as a digest term: the PINNED Bun on
 * this host's platform — spelled as plugin-records' store environment spells
 * the running one, so a checkout running its own pin keys verdicts as before.
 * Never the Bun computing the digest: the push's test gate digests HEAD and
 * its merge base in one process, and a change that moves only the pinned Bun
 * would key both alike and run no test (task-1797871548-o0yjs7; the scratch
 * checkout at the base runs the base's own Bun, so its verdicts land under
 * the base's pin too). A checkout pinning none runs on whatever Bun runs
 * `./equin`, which is this process's: `store.environment`.
 */
async function testRuntimeOf(
  snapshot: RepoSnapshot,
  store: RecordStore,
): Promise<string> {
  const bun = await pinnedBunOf(snapshot);
  return bun === null
    ? store.environment
    : `bun ${bun} ${process.platform}-${process.arch}`;
}

/** The two test runners (`./equin test` runs both). */
export type TestRunnerName = "bun:test" | DomTestRunner;

/** Which runner runs a test file — the repo's one split (`test-layout`). */
export function runnerOfTestPath(path: string): TestRunnerName {
  return isDomTestPath(path) ? DOM_TEST_RUNNER : "bun:test";
}

/**
 * Every test file of a checkout's file set — the files a digest set covers
 * (`./equin test-digest`, the push's test gate): test code under `plugins/`,
 * never inside an installed package.
 */
export function testFilesOf(files: RepoFiles): string[] {
  return files
    .under("plugins")
    .filter((p) => isTestFilePath(p) && !p.split("/").includes("node_modules"));
}

export interface TestDigest {
  runner: TestRunnerName;
  digest: string;
}

/**
 * The key of a set of modules by STATIC closure only: each member's path and
 * blob, plus its unresolved internal specifiers. A Merkle key counts dynamic
 * edges too, and the bun preload's `await import(machine.generated)` would fold
 * ~3.4k modules into every bun digest — so a runner input is keyed by what it
 * loads with it, and what it loads later is a documented blind spot.
 */
function staticClosureKey(
  graph: ModuleGraph,
  entries: readonly string[],
): string {
  const members = [...graph.staticClosureOf(entries)].sort();
  const parts: string[] = [];
  for (const m of members) {
    const node = graph.modules.get(m)!;
    parts.push(m, node.blob, ...node.unresolved.map((u) => `?${u}`));
  }
  return recordKey("static-closure", ...parts);
}

/**
 * Each test file's digest over the checkout `snapshot` describes: one module
 * graph for every file (plugin-records' shared graph: file facts cached by
 * blob in `store`, so overlapping closures cost one walk), then
 *
 *   digest(f) = recordKey(version, pinned runtime, npm resolutions,
 *                         runnerInputsKey(runner(f)), f, graph.keyOf(f))
 *
 * where `runnerInputsKey("bun:test")` is bunfig.toml plus the preload's static
 * closure, and a DOM runner's its config and the static closures of its
 * entries ({@link DOM_RUNNER_INPUTS}). `graph.keyOf(f)` is the file's Merkle key — every module it can
 * load, static or dynamic — so the digest moves exactly when code the file
 * can run changed.
 *
 * Blind spots (what a digest cannot see — bounded by re-runs, never by this
 * key): providers the bun preload loads dynamically, `import.meta.glob`,
 * fixtures read from disk, spawned processes, environment variables, the
 * migrations a DB suite applies, the `@composition-web-registry` alias.
 */
export async function testDigests(
  snapshot: RepoSnapshot,
  store: RecordStore,
  files: readonly string[],
): Promise<Map<string, TestDigest>> {
  const runners = new Map(files.map((f) => [f, runnerOfTestPath(f)]));
  const wantsBun = [...runners.values()].includes("bun:test");
  const wantsDom = [...runners.values()].includes(DOM_TEST_RUNNER);
  const dom = DOM_RUNNER_INPUTS[DOM_TEST_RUNNER];
  const runnerEntries = [
    ...(wantsBun ? [BUN_RUNNER_PRELOAD] : []),
    ...(wantsDom ? dom.entries : []),
  ];
  const graph = await buildModuleGraph(
    { snapshot, store, readOutside: NO_OUTSIDE_FILES },
    [...files, ...runnerEntries],
  );
  const runnerKeys: Partial<Record<TestRunnerName, string>> = {};
  const configKey = (path: string): string =>
    snapshot.has(path) ? snapshot.blobOf(path) : "-";
  if (wantsBun)
    runnerKeys["bun:test"] = recordKey(
      "bun:test",
      configKey(BUN_RUNNER_CONFIG),
      staticClosureKey(graph, [BUN_RUNNER_PRELOAD]),
    );
  if (wantsDom)
    runnerKeys[DOM_TEST_RUNNER] = recordKey(
      DOM_TEST_RUNNER,
      ...(dom.config === null ? [] : [configKey(dom.config)]),
      staticClosureKey(graph, dom.entries),
    );
  const npm = await npmResolutionsKey(snapshot);
  const runtime = await testRuntimeOf(snapshot, store);
  const out = new Map<string, TestDigest>();
  for (const [file, runner] of runners) {
    out.set(file, {
      runner,
      digest: recordKey(
        TEST_DIGEST_VERSION,
        runtime,
        npm,
        runnerKeys[runner]!,
        file,
        graph.keyOf(file),
      ),
    });
  }
  return out;
}
