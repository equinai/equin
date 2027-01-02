import type {
  Check,
  CheckContext,
  CheckResult,
} from "@plugins/framework/plugins/tooling/core";
import { loadExemptions } from "@plugins/framework/plugins/tooling/plugins/exempt/core";
import { openCheckExemptions } from "../check-exemptions";
import type { ReadSetRepo } from "./read-set-repo";

/** A context member a fixture repo has nothing behind: using it is an error. */
function unavailable(member: string): never {
  throw new Error(`runCheckOver: a fixture repo has no ctx.${member}`);
}

/**
 * Run `check` over the fixture repo's current tree the way the runner does:
 * its `ctx.repo()` is the repo's file set, its exemptions are the repo's own
 * manifests, and its result is failed for every exemption of its ids that
 * suppressed nothing. So a test can write the entry a check's hint suggests
 * into a manifest and ask whether the check accepts it.
 *
 * For a check that reads through `ctx.repo()`; one that runs work
 * on the grant or asks for the tree snapshot throws. Each call needs its own repo when a manifest
 * changes: a manifest is a module, loaded once per path.
 */
export async function runCheckOver(
  check: Check,
  repo: ReadSetRepo,
): Promise<CheckResult> {
  const { result } = await repo.recordRepo(async (files) => {
    const session = openCheckExemptions(
      check,
      () => Promise.resolve(files),
      () => loadExemptions(files),
    );
    const ctx: CheckContext = {
      ...session.ctx,
      grant: {
        units: 1,
        lane: "background",
        run: () => unavailable("grant"),
      },
      repo: () => Promise.resolve(files),
      snapshot: () => unavailable("snapshot"),
    };
    return session.finish(await check.run(ctx));
  });
  return result;
}
