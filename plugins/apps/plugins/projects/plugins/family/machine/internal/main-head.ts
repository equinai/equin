import { isAbsolute, join } from "node:path";
import { GIT } from "@plugins/infra/plugins/paths/server";
import { spawnCaptured } from "@plugins/infra/plugins/spawn/core";
import { watchHostPath } from "@plugins/infra/plugins/host-fs/machine";
import { asUserPath } from "@plugins/infra/plugins/host-fs/plugins/user-path/core";
import type { ProjectMainHead } from "../../core";

/** The branch a project lands on — the repo workspace's `MAIN_BRANCH`. */
const MAIN = "main";

/**
 * A wedge-breaker for one small metadata command, far above what it takes
 * (the repo workspace's git ceiling).
 */
const GIT_TIMEOUT_MS = 120_000;

async function git(
  root: string,
  args: readonly string[],
): Promise<{ ok: true; out: string } | { ok: false; reason: string }> {
  const r = await spawnCaptured([GIT, "-C", root, ...args], {
    timeoutMs: GIT_TIMEOUT_MS,
    wait: { layer: `git:${args[0] ?? ""}` },
  });
  if (r.timedOut || r.exitCode !== 0) {
    return {
      ok: false,
      reason: `git ${args.join(" ")} failed (${r.ended}): ${r.stderr.trim() || r.stdout.trim() || "<no output>"}`,
    };
  }
  return { ok: true, out: r.stdout };
}

/** The tip of the repository's `main`: its commit, subject and date — or why git cannot say. */
export async function readMainHead(root: string): Promise<ProjectMainHead> {
  const r = await git(root, [
    "log",
    "-1",
    "--format=%H%x00%s%x00%cI",
    `refs/heads/${MAIN}`,
    "--",
  ]);
  if (!r.ok) {
    // Say "no main" plainly rather than git's "ambiguous argument".
    const exists = await git(root, [
      "rev-parse",
      "--verify",
      "--quiet",
      `refs/heads/${MAIN}`,
    ]);
    return {
      kind: "unreadable",
      reason: exists.ok
        ? r.reason
        : `the repository has no \`${MAIN}\` branch (equin lands on and plays from \`${MAIN}\`)`,
    };
  }
  const [sha, subject, committedAt] = r.out.trim().split("\0");
  if (sha === undefined || subject === undefined || committedAt === undefined)
    return {
      kind: "unreadable",
      reason: `git log printed ${JSON.stringify(r.out)}`,
    };
  return { kind: "ok", sha, subject, committedAt };
}

/**
 * Hear `main` move: its loose ref and `packed-refs`, in the repository's
 * common git dir (a linked worktree's `.git` is a file pointing there). A
 * land fast-forwards main with `update-ref`, which renames the loose ref into
 * place — a change of that entry. Returns the release; a repository git
 * cannot read is not watched (its page already says why).
 */
export async function watchMainHead(
  root: string,
  onChange: () => void,
): Promise<() => void> {
  const r = await git(root, ["rev-parse", "--git-common-dir"]);
  if (!r.ok) return () => {};
  const out = r.out.trim();
  const commonDir = isAbsolute(out) ? out : join(root, out);
  const releases = await Promise.all(
    [
      join(commonDir, "refs", "heads", MAIN),
      join(commonDir, "packed-refs"),
    ].map((path) => watchHostPath(asUserPath(path), "entry", onChange)),
  );
  return () => {
    for (const release of releases) release();
  };
}
