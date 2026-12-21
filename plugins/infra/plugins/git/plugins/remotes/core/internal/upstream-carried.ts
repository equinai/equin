import { spawnExpectOk } from "@plugins/infra/plugins/spawn/core";

/**
 * Where every remote's release tags are fetched to:
 * `refs/release-tags/<remote>/`, never `refs/tags/` (why: `upstream/core`'s
 * `upstreamReleaseNamespace`, which fetches them). Here, below `upstream`, so
 * a reader of "did this commit come from upstream" needs no more than git.
 */
export const RELEASE_NAMESPACES_ROOT = "refs/release-tags/";

const LOCAL_TIMEOUT_MS = 60_000;

/**
 * The commits of `commits` that came from upstream: those in the history of a
 * release fetched from any remote (`refs/release-tags/<remote>/…`) — which is
 * what `./equin upstream merge` brings into local `main`. Empty on the
 * canonical repo, which fetches no one's releases.
 *
 * What it is for: a fact a commit states about the instance that landed it
 * (a fix claim naming one of its reports) is upstream's fact, not this
 * checkout's, when the commit arrived through an upstream merge.
 *
 * One `rev-list`, no fetch: what `commits` reach that no fetched release does
 * — a commit absent from that walk is in a release's history.
 */
export async function upstreamCarried(
  root: string,
  commits: readonly string[],
): Promise<Set<string>> {
  if (commits.length === 0) return new Set();
  const releases = await spawnExpectOk(
    [
      "git",
      "for-each-ref",
      "--count=1",
      "--format=%(refname)",
      RELEASE_NAMESPACES_ROOT,
    ],
    { cwd: root, timeoutMs: LOCAL_TIMEOUT_MS },
  );
  if (releases.stdout.trim() === "") return new Set();
  const own = await spawnExpectOk(
    [
      "git",
      "rev-list",
      "--stdin",
      "--not",
      `--glob=${RELEASE_NAMESPACES_ROOT}*`,
    ],
    {
      cwd: root,
      timeoutMs: LOCAL_TIMEOUT_MS,
      stdin: `${[...new Set(commits)].join("\n")}\n`,
    },
  );
  const reached = new Set(own.stdout.split("\n").filter((l) => l !== ""));
  return new Set(commits.filter((c) => !reached.has(c)));
}
