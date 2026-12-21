import type { VerdictIndex } from "@plugins/framework/plugins/cli/plugins/test/plugins/main-standing/core";

/**
 * The digest the gate's OWN run at the merge base recorded `path` under, or
 * null when that run recorded nothing for it. `run` holds only that run's
 * records (its scratch checkout's namespace, at the merge base's tree).
 *
 * The gate judges that run by what it recorded, never by re-finding it under
 * the merge-base digest the gate computed itself: a digest folds in the
 * runtime that computed it (`bun <version> <platform>`, plugin-records'
 * store environment), and the scratch checkout runs the merge base's own
 * toolchain (mise pins Bun per checkout). Across a Bun upgrade the two keys
 * differ, so the base run's verdict was never found and every failing file
 * was refused as "no verdict at the merge base" — on 2026-12-21 the bun
 * 1.4.5 → 1.5.0 push, its base run of source.db.test.ts recorded as passed
 * (task-1797870673-f5t0q7). Its tree is the merge base's by construction, so
 * whatever key it recorded is the merge base's code under its own runtime.
 *
 * One run records one verdict per file: a second digest means the records
 * read are not that one run's, which the gate must not judge on.
 */
export function ownRunDigest(run: VerdictIndex, path: string): string | null {
  const digests = [...run.byDigest(path).keys()];
  if (digests.length > 1)
    throw new Error(
      `test gate: the merge-base run recorded ${path} under ${digests.length} digests (${digests.join(", ")}) — ` +
        `its records should be one run's, in its own scratch checkout`,
    );
  return digests[0] ?? null;
}
