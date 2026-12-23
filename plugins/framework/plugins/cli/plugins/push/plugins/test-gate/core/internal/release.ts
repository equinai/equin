import type { RecordedVerdict } from "@plugins/framework/plugins/cli/plugins/test/plugins/main-standing/core";

/**
 * Whether a run of a file at the upstream release a branch merges shows the
 * file's failure at HEAD as the release's own — so the merge did not make it.
 *
 * An upstream update's HEAD holds two codes that are not the branch's work:
 * the merge base (local `main`) and the release it merges. A test the release
 * itself fails on this host (one that fails on Linux upstream never sees, a
 * test of a binary this machine lacks) fails at HEAD too, and judged against
 * the merge base alone it reads as the merge's break. On 2026-12-04 an
 * upstream update's first push was refused on about 100 such failures, and
 * the conversation patched the gate in place (task-1796593216-8oqwv9).
 *
 * Settled only when the release failed EVERY case `wanted` (the cases failing
 * at HEAD the merge base was not seen failing): a case failing only at HEAD
 * is still the merge's until shown otherwise, as at the merge base. A HEAD
 * failure naming no case (a load error) is settled only by a release failure
 * naming none either.
 */
export function failsAsInRelease(
  run: Pick<RecordedVerdict, "outcome" | "failedCaseIds">,
  wanted: readonly string[],
): boolean {
  if (run.outcome !== "failed") return false;
  if (wanted.length === 0) return run.failedCaseIds.length === 0;
  const failed = new Set(run.failedCaseIds);
  return wanted.every((c) => failed.has(c));
}
