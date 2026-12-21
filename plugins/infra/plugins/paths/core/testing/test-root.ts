import {
  joinAppPath,
  type AppPath,
} from "@plugins/infra/plugins/host-fs/plugins/user-path/core";
import { relativeToDataRoot, type DataDir } from "../internal/data-dir";
import { hostRootOfTest } from "../internal/test-data-root";

/**
 * A path inside `dir` on the MACHINE's data root, for a suite that dials a
 * service the machine is running (a cluster's socket). Everything else a test
 * reads or writes stays on its own root; a directory every suite uses the
 * machine's is declared so by its owner instead (`inTests`).
 */
export function hostDataPath(dir: DataDir, ...segments: string[]): AppPath {
  return joinAppPath(testHostRoot(), relativeToDataRoot(dir, ...segments));
}

/** Refuse to run a test process on the real data root: only `./equin test` gives it one of its own. */
export function assertTestDataRoot(): void {
  testHostRoot();
}

function testHostRoot(): AppPath {
  const host = hostRootOfTest();
  if (host !== undefined) return host;
  throw new Error(
    "[test] this test process has no data root of its own, so it would read and write the one every running app uses. " +
      "Run tests with `./equin test [paths]`: it gives each file one.",
  );
}
