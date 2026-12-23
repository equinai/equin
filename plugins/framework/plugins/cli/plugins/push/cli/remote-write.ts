import { spawnCaptured } from "@plugins/infra/plugins/spawn/core";

// The one write a landing makes to the remote: the branch and the remote's
// main, the same commit, in ONE `git push`.
//
// As two pushes, the second sent no objects: it relied on the remote already
// holding the ones the first had just sent. GitHub once refused it with
// `missing necessary objects` right after accepting the branch (2026-12-23).
// In one push, both refs are judged against the objects that came with them.

/** What one `git push` said. */
export interface RemoteWrite {
  exitCode: number;
  output: string;
}

/**
 * Sends both refs through `push`, which runs one git command.
 *
 * The lease covers the branch only: main carries no force, so the remote still
 * takes it only as a fast-forward. `--atomic` because a branch refused alone
 * would otherwise leave the remote's main moved by a push that reports failure.
 * A remote without atomic pushes is refused by git before anything is sent, and
 * gets the two in turn: branch first, so main never moves ahead of a refusal.
 *
 * No `-u`: the lease reads the remote-tracking ref, which a plain push writes
 * too (the fetch refspec maps it). Tracking config would add a
 * `[branch "<name>"]` section to the repo's ONE shared config for every agent
 * branch, kept for as long as the branch is (branches outlive their checkout, by
 * design) — 6,4xx of them by 2026-12-01 made the file 718 KB, which every git
 * command in every checkout parses (+10–26 ms of CPU per call, measured).
 */
export async function sendBranchAndMain(
  target: { remote: string; branch: string; leaseFlag: string },
  push: (cmd: string[]) => Promise<RemoteWrite>,
): Promise<RemoteWrite> {
  const { remote, branch, leaseFlag } = target;
  const toMain = `${branch}:refs/heads/main`;
  const both = await push([
    "git",
    "push",
    "--atomic",
    leaseFlag,
    remote,
    branch,
    toMain,
  ]);
  if (both.exitCode === 0 || !both.output.includes("does not support --atomic"))
    return both;
  console.log(`${remote} takes no atomic push: sending the branch, then main.`);
  const first = await push(["git", "push", leaseFlag, remote, branch]);
  if (first.exitCode !== 0) return first;
  return push(["git", "push", remote, toMain]);
}

/**
 * Where the remote's main stands against `branch` after a push that did not
 * report success, read from the tracking ref: the caller fetches it first.
 *
 * - `has-branch` — it contains the branch: the remote took the push and the
 *   reply was lost (or someone has already landed on top of it).
 * - `moved` — it holds a commit the branch does not.
 * - `behind` — it is where the push found it.
 */
export async function remoteMainAgainst(
  remote: string,
  branch: string,
  cwd: string,
): Promise<"has-branch" | "moved" | "behind"> {
  const contains = async (outer: string, inner: string): Promise<boolean> => {
    const cmd = ["git", "merge-base", "--is-ancestor", inner, outer];
    const r = await spawnCaptured(cmd, { cwd, timeoutMs: 60_000 });
    if (r.exitCode === 0) return true;
    if (r.exitCode === 1) return false;
    throw new Error(`${cmd.join(" ")} failed (${r.ended}): ${r.stderr.trim()}`);
  };
  const main = `refs/remotes/${remote}/main`;
  if (await contains(main, branch)) return "has-branch";
  return (await contains(branch, main)) ? "behind" : "moved";
}

// ` ! [remote rejected] <from> -> <to> (<reason>)`, git's line per refused ref.
const REFUSED_REF = /^ ! \[[^\]]+\]\s+\S+ -> (\S+) \((.+)\)\s*$/gm;

/** Why the remote refused a push, in its own words — read from git's output. */
export function describeRejection(output: string): string {
  const all = [...output.matchAll(REFUSED_REF)].map((m) => ({
    ref: m[1]!,
    reason: m[2]!,
  }));
  // The other ref of an atomic push is refused only because its sibling was.
  // When both say so, the update itself failed and no line holds the cause.
  const own = all.filter(
    ({ reason }) => !/^atomic (push|transaction) fail/.test(reason),
  );
  const refused = own.length > 0 ? own : all;
  if (refused.length === 0)
    return "It named no refused ref: git's own output above is the whole story.";
  const lines = refused.map(({ ref, reason }) => `Refused ${ref}: ${reason}`);
  if (refused.some((r) => r.reason === "missing necessary objects"))
    lines.push(
      `"missing necessary objects": the remote did not find every object the commit needs. ` +
        `That is not a protected branch, a hook or a branch that moved. ` +
        `Re-run ./equin push; if it is refused again, look for objects missing here: git fsck --connectivity-only.`,
    );
  if (own.length === 0)
    lines.push(`The cause is in the "remote:" lines of git's output above.`);
  return lines.join("\n");
}
