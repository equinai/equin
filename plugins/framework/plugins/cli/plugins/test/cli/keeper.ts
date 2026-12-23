import { ensureDep, type Ready } from "@plugins/infra/plugins/deps/deps";
import type { BuildSource } from "@plugins/infra/plugins/deps/plugins/build/deps";
import { cliExecContext } from "@plugins/infra/plugins/jobs/plugins/supervised-job/cli";
import { processKeeper } from "@plugins/infra/plugins/spawn/plugins/keeper/deps";

/** What test processes run under; null where only their process group is ended. */
export type TestKeeper = Ready<BuildSource> | null;

/**
 * The keeper every test process runs under. Where it cannot be had the tests
 * still run — a compiler that broke must not stop every test and push — and
 * the run says what is lost.
 */
export async function testKeeper(): Promise<TestKeeper> {
  let why = "macOS only";
  if (process.platform === "darwin")
    try {
      return await ensureDep(processKeeper, cliExecContext());
    } catch (err) {
      why = err instanceof Error ? err.message : String(err);
    }
  console.error(
    `(no process keeper: a process a test detaches may outlive the run — ${why})`,
  );
  return null;
}
