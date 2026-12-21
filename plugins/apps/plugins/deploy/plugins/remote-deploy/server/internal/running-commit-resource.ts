import { and, desc, eq, inArray } from "drizzle-orm";
import { db } from "@plugins/database/server";
import { REPO_ROOT } from "@plugins/infra/plugins/paths/plugins/repo-root/core";
import {
  lastKnownMainSha,
  refHeadServed,
} from "@plugins/infra/plugins/git/plugins/git-watcher/server";
import { createGitStateMemo } from "@plugins/infra/plugins/git/plugins/git-read-cache/server";
import { serveValue } from "@plugins/network/plugins/live/server";
import {
  countCommitsBehind,
  readCommitSubject,
  readRefSha,
} from "@plugins/release/plugins/bundles/server";
import { _deployRuns } from "@plugins/apps/plugins/deploy/plugins/deployments/server";
import { deploymentIdKind } from "@plugins/apps/plugins/deploy/plugins/deployments/core";
import { runningCommit, type RunningCommit } from "../../core";
import {
  computeRunningCommit,
  MAIN_REF,
  type LatestShip,
} from "./running-commit";

/**
 * The verbs that put a bundle on the box. A converge changes the host around
 * the app, not the app, so a later converge does not move what is running.
 */
const SHIPPING_VERBS = ["ship", "update"] as const;

async function latestShip(deploymentId: string): Promise<LatestShip> {
  const [row] = await db
    .select({
      id: _deployRuns.id,
      commitSha: _deployRuns.commitSha,
      startedAt: _deployRuns.startedAt,
      finishedAt: _deployRuns.finishedAt,
    })
    .from(_deployRuns)
    .where(
      and(
        eq(_deployRuns.deploymentId, deploymentIdKind.key(deploymentId)),
        eq(_deployRuns.status, "succeeded"),
        inArray(_deployRuns.verb, [...SHIPPING_VERBS]),
      ),
    )
    .orderBy(desc(_deployRuns.startedAt))
    .limit(1);
  return row
    ? {
        kind: "shipped",
        runId: row.id,
        commitSha: row.commitSha,
        // A succeeded run has finished; its start stands in only for a row
        // written before finishedAt was recorded.
        shippedAt: (row.finishedAt ?? row.startedAt).toISOString(),
      }
    : { kind: "none" };
}

/*
 * The git half, read only when what it reads moved. Its answer is fixed by
 * the newest ship and `main`'s sha: a commit's subject and the count between
 * two shas never change. Yet `deploy.site-health` folds it into every
 * recompute — a link changing state, a public-path probe, each main
 * restart's subscribe and its links coming up — and each re-ran four serial
 * git spawns: 1.9–2.6 s per restart on a loaded host, ~85% of it spawn:git
 * (report-1797639600-y6josc). So it is memoized per deployment on exactly
 * those facts, `main`'s sha as git-watcher holds it in memory (no
 * subprocess), and that sha is the one counted against. Until the watcher
 * has read it once (not seeded), the signature never matches and `main` is
 * read from git. A `not known` answer is never kept: `cat-file` says it for
 * any failure (a timeout on a loaded host included), and a commit can become
 * known without `main` moving (a fetch) — the next read retries it, as
 * before.
 */
const runningCommitMemo = createGitStateMemo<RunningCommit>({
  name: "deploy.running-commit",
});

/** A signature no entry carries while `main`'s sha is unknown. */
function shipSignature(latest: LatestShip, mainSha: string | null): string {
  if (mainSha === null) return `unknown:${crypto.randomUUID()}`;
  return JSON.stringify([latest, mainSha]);
}

/**
 * What one deployment is running, against `main` — the `deploy.running-commit`
 * answer, for a server-side reader (the site-health fold). Reads
 * `deploy_runs` (one indexed row) every time, and git only when the newest
 * ship or `main` moved; its change signals are the same as the value's:
 * a run row landing, `main` moving (`refHeadServed`).
 */
export async function readRunningCommit(
  deploymentId: string,
): Promise<RunningCommit> {
  const latest = await latestShip(deploymentId);
  if (latest.kind === "none" || latest.commitSha === null)
    return computeRunningCommit(latest, GIT);
  // Read once for the compute: the signature re-probes it after.
  const watched = lastKnownMainSha();
  const answer = await runningCommitMemo.get(
    deploymentId,
    async () => shipSignature(latest, lastKnownMainSha()),
    () =>
      computeRunningCommit(latest, {
        ...GIT,
        mainSha: async () => watched ?? (await GIT.mainSha()),
      }),
  );
  if (answer.kind === "unknown") runningCommitMemo.evict(deploymentId);
  return answer;
}

const GIT = {
  subject: (sha: string) => readCommitSubject(sha, REPO_ROOT),
  mainSha: () => readRefSha(MAIN_REF, REPO_ROOT),
  behind: (sha: string, ref: string) => countCommitsBehind(sha, ref, REPO_ROOT),
};

/**
 * Server half of `deploy.running-commit`.
 *
 * External because half its truth is git, which the change feed cannot see;
 * the other half is `deploy_runs`, declared in `reads` so a run landing
 * recomputes every subscribed deployment. `main` moving reaches it through the
 * git ref watcher's `refHead` (`recomputeOn`) — the same edge
 * `release.candidate` recomputes its staleness on. No timer anywhere.
 */
export const runningCommitServed = serveValue(runningCommit, {
  source: "external",
  changes: "notified",
  reads: {
    tables: [_deployRuns],
    reason:
      "the newest succeeded ship of the deployment — any run row landing may be it",
  },
  recomputeOn: [refHeadServed],
  loader: ({ deploymentId }) => readRunningCommit(deploymentId),
});
