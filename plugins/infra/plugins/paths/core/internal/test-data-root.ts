import type { AppPath } from "@plugins/infra/plugins/host-fs/plugins/user-path/core";
import {
  envEntries,
  readEnvPath,
} from "@plugins/infra/plugins/launcher/plugins/env-names/core";
import { resolveDataRoot } from "./paths";

// A test runs on a data root of its own.
//
// `./equin test` starts every test process with `EQUIN_DIR` at an empty
// directory of the run's scratch, so whatever a suite (or the code under it, or
// a child it spawns) writes under the data root dies with the run, and nothing
// it reads there is another process's. The real root is not reachable by
// forgetting something: a suite that drops `EQUIN_DIR` has an undeclared root,
// which throws.
//
// What a test does need of the machine is named, in one of two places:
// - a directory whose OWNER says a test uses the machine's (`inTests` on its
//   declaration: an install store keyed by content, the clusters' address);
// - a suite that dials a running service through its directory
//   (`hostDataPath` in this plugin's `core/testing`).
//
// Both read the machine's root from what the run declares beside `EQUIN_DIR`:
// `EQUIN_TEST_HOST_DATA_ROOT`, valid while `EQUIN_DIR` is still the root the
// run gave (`EQUIN_TEST_DATA_ROOT`) — a suite that repoints it stands up an
// install of its own, where nothing is the machine's.

/**
 * The machine's data root, for a process running on a test root of its own;
 * undefined for every other process, and for a suite that repointed `EQUIN_DIR`.
 */
export function hostRootOfTest(): AppPath | undefined {
  if (readEnvPath("TEST_DATA_ROOT") !== resolveDataRoot()) return undefined;
  return readEnvPath("TEST_HOST_DATA_ROOT");
}

/**
 * The environment that puts a test process, and everything it spawns, on the
 * data root `root`. The machine's root is this process's own, or the one it
 * was told when it is itself a test's child.
 */
export function testDataRootEnv(root: AppPath): Record<string, string> {
  return envEntries({
    DIR: root,
    TEST_DATA_ROOT: root,
    TEST_HOST_DATA_ROOT: hostRootOfTest() ?? resolveDataRoot(),
  });
}
