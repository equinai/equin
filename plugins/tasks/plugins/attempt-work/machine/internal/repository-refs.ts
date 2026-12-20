import { basename } from "node:path";
import { serveValue } from "@plugins/network/plugins/live/machine";
import { acquireCheckoutWatch } from "@plugins/infra/plugins/git/plugins/checkout-watch/server";
import { WorktreeGoneError } from "@plugins/primitives/plugins/commit-list/server";
import { attemptCheckoutOf } from "@plugins/tasks/plugins/tasks-core/core";
import type { WorkspaceSpec } from "@plugins/conversations/plugins/workspace/core";
import { repositoryRefs } from "../../core/resources";

let heard = 0;

/**
 * The refs of every followed project checkout, as one signal: each move
 * heard recomputes every subscribed attempt-work and commits-graph tuple
 * (`recomputeOn`), as a move of equin's refs does through git-watcher. Their
 * signatures are a `rev-parse` or two, so a tuple the move did not touch
 * sends nothing.
 */
export const repositoryRefsServed = serveValue(repositoryRefs, {
  source: "external",
  changes: "notified",
  // A land rebases then fast-forwards: fold its writes into one recompute.
  throttleMs: 300,
  readCost: "memory",
  loader: async () => ({ heard }),
});

function moved(): void {
  heard += 1;
  repositoryRefsServed.notify();
}

/**
 * The checkout whose refs a followed attempt's values must hear: a repo
 * workspace's own checkout (its branch, and its repository's `main`), or
 * null — equin's refs are git-watcher's, a scratch dir has none, and a
 * checkout not written yet (or reaped) has nothing to watch.
 */
export function projectCheckoutOf(attempt: {
  readonly workspace: WorkspaceSpec;
  readonly worktreePath: string;
  readonly filesPending: boolean;
}): string | null {
  if (attempt.workspace.kind !== "repo") return null;
  return attemptCheckoutOf(attempt);
}

/**
 * Hear the checkout's refs move — its HEAD, its own branch, `main` and
 * `packed-refs` (never a working-tree edit or an index write: neither moves a
 * commit) — until the returned stop runs. A checkout gone has nothing to hear.
 */
export async function followRepositoryRefs(
  checkout: string,
): Promise<() => void> {
  try {
    return await acquireCheckoutWatch(checkout, {
      refs: { also: ["refs/heads/main"] },
      onChange: (changes) => {
        const refMoved = changes.some(
          (c) =>
            c.area === "git" &&
            (c.ref !== undefined ||
              basename(c.path) === "HEAD" ||
              basename(c.path) === "packed-refs"),
        );
        if (refMoved) moved();
      },
      onResync: moved,
    });
  } catch (err) {
    if (!(err instanceof WorktreeGoneError)) throw err;
    return () => {};
  }
}
