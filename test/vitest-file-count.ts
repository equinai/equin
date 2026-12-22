// The vitest reporter `./equin test` adds: one byte per test file finished,
// appended to the file `TEST_DOM_DONE` names, so the run's live count reads the
// file's size. The JUnit report says it only once the whole run is over.

import { appendFileSync } from "node:fs";
import type { Reporter } from "vitest/node";
import { readEnv } from "@plugins/infra/plugins/launcher/plugins/env-names/core";

export default class FileCountReporter implements Reporter {
  /** The first byte that could not be written: only a count, so the run goes on. */
  private failed: { err: unknown } | undefined;

  onTestModuleEnd(): void {
    const path = readEnv("TEST_DOM_DONE");
    if (path === undefined)
      throw new Error(
        "[test] the file-count reporter was given no file to count in: only `./equin test` runs it.",
      );
    if (this.failed !== undefined) return;
    try {
      appendFileSync(path, ".");
    } catch (err) {
      this.failed = { err };
    }
  }

  onTestRunEnd(): void {
    if (this.failed !== undefined)
      console.error("[test] files done are undercounted:", this.failed.err);
  }
}
