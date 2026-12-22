import { followingFile } from "@plugins/framework/plugins/cli/plugins/op-runtime/cli";
import { statSync } from "@plugins/packages/plugins/timed-fs/core";

/**
 * Run vitest, telling `onFilesDone` how many of its files have finished as each
 * does: the count reporter (test/vitest-file-count.ts) appends a byte per file
 * to `donePath`, which is followed for the length of the run. Only a display:
 * where it cannot be followed, the count moves once, at the end.
 */
export function countingDomFiles<T>(
  donePath: string,
  onFilesDone: (done: number) => void,
  fn: () => Promise<T>,
): Promise<T> {
  return followingFile(
    {
      file: donePath,
      name: "vitest-file-count",
      what: "test: vitest's count of files done",
      // No file yet: none has finished.
      look: () =>
        onFilesDone(statSync(donePath, { throwIfNoEntry: false })?.size ?? 0),
    },
    fn,
  );
}
