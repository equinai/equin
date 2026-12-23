import {
  asAppPath,
  type AppPath,
} from "@plugins/infra/plugins/host-fs/plugins/user-path/core";
import { listWorktreeEntries } from "@plugins/infra/plugins/worktree/server";
import { mkdtemp, rm } from "node:fs/promises";
import { readFile } from "@plugins/packages/plugins/timed-fs/core";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  spawnCaptured,
  spawnPassthrough,
  spawnToFile,
} from "@plugins/infra/plugins/spawn/core";
import {
  describePublishTarget,
  recordPushRejection,
  workflowRefusal,
  type WorkflowRefusal,
} from "@plugins/infra/plugins/git/plugins/remotes/core";
import { clearPushAttempts } from "./branch-lease";
import {
  describeRejection,
  remoteMainAgainst,
  sendBranchAndMain,
  type RemoteWrite,
} from "./remote-write";

// The git helpers both halves of a push use: the driver (`./run.ts`, up to the
// rebase) and the land phase (`./land.ts`, after it).

// One bound for both capture helpers below, because every command they run is
// LOCAL git: `rev-parse`, `status`, and the rebase. Nothing
// that talks to the network goes through them — `git fetch` / `git push` run
// through `exec` (spawnPassthrough) so the user sees the transfer progress —
// so no value here has to leave room for a slow remote.
//
// Five minutes is sized to the rebase, the longest of the three: it replays this
// branch's commits and amends a trailer onto each. The others are metadata
// reads that finish in milliseconds. Being one generous number rather than three
// tuned ones is deliberate — the helpers exist so call sites don't think about
// spawning, and every one of them is consumed by `process.exit(1)`, where a
// false positive costs the user a re-run of a push that was working.
export const GIT_TIMEOUT_MS = 300_000;

// Exits-by-default spawn: a non-zero exit prints the command + captured
// stderr and exits(1) like `exec`, so a caller can never read a failed git
// call's empty stdout as real data (e.g. a failed `git status` absorbed as a
// "clean tree" and pushed over uncommitted changes). Returns trimmed stdout.
// For the sites that genuinely branch on the exit code, use `runAllowFail`.
export async function run(cmd: string[], cwd?: string): Promise<string> {
  const result = await spawnCaptured(cmd, { cwd, timeoutMs: GIT_TIMEOUT_MS });
  if (result.exitCode !== 0) {
    console.error(`Command failed (${result.ended}): ${cmd.join(" ")}`);
    if (result.stderr.trim()) console.error(result.stderr.trim());
    process.exit(1);
  }
  return result.stdout.trim();
}

// Old behavior — returns both stdout and exitCode without throwing. Only for
// the sites that branch on the exit code themselves (a git command whose
// non-zero exit is an expected, handled outcome, e.g. a conflicting rebase).
// stderr now prints once after exit (it used to stream via "inherit").
export async function runAllowFail(
  cmd: string[],
  cwd?: string,
  env?: Record<string, string | undefined>,
): Promise<{ stdout: string; exitCode: number }> {
  const result = await spawnCaptured(cmd, {
    cwd,
    env,
    timeoutMs: GIT_TIMEOUT_MS,
  });
  if (result.stderr) process.stderr.write(result.stderr);
  return { stdout: result.stdout.trim(), exitCode: result.exitCode };
}

export async function exec(
  cmd: string[],
  cwd?: string,
  env?: Record<string, string | undefined>,
): Promise<void> {
  const { exitCode } = await spawnPassthrough(cmd, { cwd, env });
  if (exitCode !== 0) {
    process.exit(1);
  }
}

/**
 * How a write to the remote ended, when it did not end the push:
 *
 * - `published` — the remote took it.
 * - `workflow-refused` — GitHub refused it because it changes a workflow file
 *   and the credential may not (`workflowRefusal`, infra/git/remotes). The
 *   remote accepted us as a writer and refused one kind of change only the
 *   user can allow, in a browser: the caller lands the work on local `main`
 *   anyway and says what to grant. Every other refusal still exits.
 */
export type PublishOutcome =
  | { kind: "published" }
  | { kind: "workflow-refused"; refusal: WorkflowRefusal };

/**
 * One write to the remote, its output read back.
 *
 * Into a file, not inherited: the refusal that decides what the push does next
 * (a workflow file GitHub will not take from this credential) is in git's
 * output and nowhere else, and spawn has no streaming form (it holds no JS
 * stream to wedge). The cost is that git's transfer progress is printed when
 * the push ends rather than as it runs, so the caller says so first.
 */
async function pushToRemote(cmd: string[], cwd?: string): Promise<RemoteWrite> {
  const dir = await mkdtemp(join(tmpdir(), "equin-push-"));
  try {
    const outputPath = asAppPath(join(dir, "git-push.log"));
    console.log(`$ ${cmd.join(" ")}  (git's output follows when it finishes)`);
    const { exitCode } = await spawnToFile(cmd, {
      cwd,
      outputPath,
      // Untranslated: what git says is read back.
      env: { ...process.env, LC_ALL: "C" },
    });
    const output = await readFile(outputPath, "utf8");
    if (output.length > 0) process.stderr.write(output);
    return { exitCode, output };
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

// One of the commands that WRITE to the remote.
//
// A plain `exec` would exit(1) on a refusal, which is right — the push failed —
// but it would throw away the one thing the failure teaches: a checkout that
// used to be allowed to publish may not be any more (a revoked collaborator, a
// repo that changed hands, a fork the user re-pointed origin at). So the
// refusal is treated as evidence: re-probe the remote and RECORD what it says,
// which is newer than anything the cache holds. The next push then runs in
// local mode instead of failing the same way forever.
//
// Except GitHub's refusal of a workflow file change, returned to the caller:
// it is about one kind of change, not about access, and re-probing would only
// report that this checkout may write (it may).
//
// git's own output is printed before any of this.
export async function execPublish(
  cmd: string[],
  cwd: string | undefined,
  root: string,
): Promise<PublishOutcome> {
  const { exitCode, output } = await pushToRemote(cmd, cwd);
  if (exitCode === 0) return { kind: "published" };
  const refusal = workflowRefusal(output);
  if (refusal !== null) return { kind: "workflow-refused", refusal };
  return explainPushRejection(root, output);
}

async function explainPushRejection(
  root: string,
  output: string,
): Promise<never> {
  console.error("");
  console.error(
    "The remote rejected that push — asking it whether this checkout may publish at all...",
  );
  const reprobed = await recordPushRejection(root);
  if (reprobed.kind === "local") {
    console.error(describePublishTarget(reprobed));
    console.error("Re-run ./equin push to land the work on local main.");
  } else {
    // The probe and reality disagree: the remote accepts a write probe but
    // refused this push. That is a fact about THIS push, not about access, so
    // nothing is recorded, and the reason is the remote's own words.
    console.error(
      `${reprobed.remote} still accepts a write probe, so this was about the push itself, not about access.`,
    );
    console.error(describeRejection(output));
  }
  process.exit(1);
}

// Publishes `branch`, and the same commit as the remote's main, in one push
// (`./remote-write.ts` says why one) BEFORE local main moves.
//
// The push mutex serializes the pushes on this machine, not every writer of
// the remote: a commit made on GitHub's web editor (or from another clone) can
// land on the remote main between this push's fetch and its final write. When
// local main was fast-forwarded first and the remote write then refused, local
// main was left holding a commit the remote never got — diverged from it, so
// every worktree branched from it inherited the commit as its own and the next
// push failed at its `--ff-only` pull. Writing the remote first makes the
// remote's own non-fast-forward refusal the atomic gate: lose the race and
// local main is untouched, so a re-run fetches the new commit and rebases
// onto it like any other.
export async function publishBranchAndMain(
  target: { remote: string; branch: string; leaseFlag: string },
  root: string,
): Promise<PublishOutcome> {
  const { remote, branch } = target;
  const { exitCode, output } = await sendBranchAndMain(target, (cmd) =>
    pushToRemote(cmd, root),
  );
  if (exitCode === 0) {
    // Only here: git saw the push succeed, so the tracking ref holds the tip.
    // After a lost reply it does not, and the records are what the next lease
    // knows the branch by.
    await clearPushAttempts(branch, root);
    return { kind: "published" };
  }
  const refusal = workflowRefusal(output);
  if (refusal !== null) return { kind: "workflow-refused", refusal };

  // Three things end a push this way: its reply was lost after the remote took
  // it, the race above, or a real refusal. Fetch and ask main which.
  await exec(["git", "fetch", remote, "main"], root);
  const main = await remoteMainAgainst(remote, branch, root);
  if (main === "has-branch") {
    console.log(
      `${remote}/main holds this commit: the push landed, and only its reply was lost.`,
    );
    return { kind: "published" };
  }
  if (main === "moved") {
    console.error(
      [
        ``,
        `${remote}/main moved while this push ran — someone else landed a commit on it.`,
        `Local main was NOT touched, and nothing of this push reached ${remote}/main.`,
        `Re-run ./equin push: it fetches the new commit and rebases onto it.`,
      ].join("\n"),
    );
    process.exit(1);
  }
  return explainPushRejection(root, output);
}

export async function getWorktreeRoot(): Promise<AppPath> {
  const stdout = await run(["git", "rev-parse", "--show-toplevel"]);
  if (!stdout) {
    console.error("Not in a git repository");
    process.exit(1);
  }
  return asAppPath(stdout);
}

// Read from the worktree plugin's admin-file listing, never `git worktree list`:
// that dies ("failed to read .git/worktrees/<other>/commondir") beside any
// concurrent `git worktree add` half-way through writing its entry.
export async function getMainWorktree(root: AppPath): Promise<AppPath> {
  // The main worktree is always listed first.
  const [main] = await listWorktreeEntries(root);
  if (!main) {
    console.error("Could not determine main worktree");
    process.exit(1);
  }
  return asAppPath(main.path);
}

// Says up front — before the checks, minutes before anything reaches the
// remote — when this push changes a GitHub workflow file. GitHub takes such a
// change only from a credential allowed to change workflows, and whether this
// one is cannot be read without the credential itself, so this states what may
// happen rather than guessing: a refusal later still lands the work locally
// (`PublishOutcome`), and that line names the grant.
export async function noteWorkflowChanges(remote: string): Promise<void> {
  const changed = await run([
    "git",
    "diff",
    "--name-only",
    `${remote}/main`,
    "HEAD",
    "--",
    ".github/workflows/",
  ]);
  if (changed.length === 0) return;
  console.log(
    [
      `This push changes GitHub workflow files (${changed.split("\n").join(", ")}).`,
      `GitHub takes that only from a login allowed to change workflows (the \`workflow\` scope; SSH keys always may).`,
      `If it refuses, the work still lands on local main and the push says what to grant.`,
    ].join("\n"),
  );
}
