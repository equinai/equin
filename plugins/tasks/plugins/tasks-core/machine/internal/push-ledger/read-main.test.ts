/**
 * `readMainCommits`, against real throwaway repositories. The behaviours pinned
 * here are the ones the ledger's correctness rests on, so each is REPRODUCED with
 * actual git commands rather than asserted about:
 *
 *   - only trailer-bearing commits become ledger rows (a `--from-main` push has
 *     nothing to attribute);
 *   - `since` genuinely bounds the walk, which is what lets the re-derivation sit
 *     on the read path instead of in a deferred warm-up;
 *   - a git failure THROWS. Resolving to an empty list would be exactly the
 *     absorbable emptiness this design removes: "nothing landed" and "the read
 *     failed" must never be the same value.
 */
import { test, expect } from "bun:test";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { spawnExpectOk } from "@plugins/infra/plugins/spawn/core";
import { GIT } from "@plugins/infra/plugins/paths/server";
import {
  CONVERSATION_TRAILER,
  PUSH_TRAILER,
} from "@plugins/infra/plugins/git/plugins/commit-trailers/core";
import { readMainCommits } from "./read-main";

// Wedge-breaker for this suite's fixture git commands. A test that hangs takes
// the whole runner with it and reports nothing, so the bound is what turns that
// into a named failure; thirty seconds is orders of magnitude above what any of
// these throwaway-repo commands take.
const GIT_TIMEOUT_MS = 30_000;

// The machine's own git config must not reach these repos: a global
// `core.hooksPath` (this repo installs one) or a signing key would change what
// `git commit` produces.
const GIT_ENV = {
  ...process.env,
  GIT_CONFIG_GLOBAL: "/dev/null",
  GIT_CONFIG_SYSTEM: "/dev/null",
};

async function git(cwd: string, ...args: string[]): Promise<string> {
  const res = await spawnExpectOk([GIT, ...args], {
    cwd,
    env: GIT_ENV,
    timeoutMs: GIT_TIMEOUT_MS,
  });
  return res.stdout;
}

let fileSeq = 0;

async function commit(
  repo: string,
  subject: string,
  trailers?: { conv: string; push: string; legacy?: boolean },
  when?: string,
): Promise<void> {
  fileSeq += 1;
  writeFileSync(join(repo, `f${fileSeq}.txt`), `${subject}\n`);
  await git(repo, "add", "-A");
  const args = ["commit", "-m", subject];
  // The trailers go in their own final paragraph, exactly as
  // `.githooks/prepare-commit-msg` + the push CLI's `--exec` leave them.
  // `legacy` writes them under the keys history used before the rename.
  if (trailers) {
    const pick = (t: typeof CONVERSATION_TRAILER) =>
      trailers.legacy ? t.readKeys[1] : t.key;
    args.push(
      "-m",
      `${pick(CONVERSATION_TRAILER)}: ${trailers.conv}\n${pick(PUSH_TRAILER)}: ${trailers.push}`,
    );
  }
  await spawnExpectOk([GIT, ...args], {
    cwd: repo,
    env: when ? { ...GIT_ENV, GIT_COMMITTER_DATE: when } : GIT_ENV,
    timeoutMs: GIT_TIMEOUT_MS,
  });
}

async function withRepo(fn: (repo: string) => Promise<void>): Promise<void> {
  const root = mkdtempSync(join(tmpdir(), "sg-push-ledger-"));
  const repo = join(root, "repo");
  try {
    await git(root, "init", "--initial-branch=main", "repo");
    await git(repo, "config", "user.email", "test@example.com");
    await git(repo, "config", "user.name", "Push Ledger Test");
    await git(repo, "config", "commit.gpgsign", "false");
    await commit(repo, "base");
    await fn(repo);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}

test("reads a trailer-bearing commit, newest first", async () => {
  await withRepo(async (repo) => {
    await commit(repo, "first", { conv: "conv-1", push: "push-a" });
    await commit(repo, "second", { conv: "conv-1", push: "push-b" });

    const commits = await readMainCommits(repo, null, "refs/heads/main");

    expect(commits.map((c) => c.subject)).toEqual(["second", "first"]);
    expect(commits[0]?.conversationId).toBe("conv-1");
    expect(commits[0]?.pushId).toBe("push-b");
  });
});

// History before the trailer rename carries the old keys; it must read the same.
test("reads commits stamped under the legacy and the current keys alike", async () => {
  await withRepo(async (repo) => {
    await commit(repo, "old", { conv: "conv-1", push: "push-a", legacy: true });
    await commit(repo, "new", { conv: "conv-2", push: "push-b" });

    const commits = await readMainCommits(repo, null, "refs/heads/main");

    expect(commits.map((c) => [c.subject, c.conversationId, c.pushId])).toEqual(
      [
        ["new", "conv-2", "push-b"],
        ["old", "conv-1", "push-a"],
      ],
    );
  });
});

// A `--from-main` push carries no conversation trailer, so nothing can attach it
// to an attempt. It must not appear at all rather than appear unattributed.
test("skips a commit that carries no trailers", async () => {
  await withRepo(async (repo) => {
    await commit(repo, "untrailered");
    await commit(repo, "trailered", { conv: "conv-1", push: "push-a" });

    const commits = await readMainCommits(repo, null, "refs/heads/main");

    expect(commits.map((c) => c.subject)).toEqual(["trailered"]);
  });
});

// The bound is what makes the re-derivation cheap enough to be on the read path.
test("`since` bounds the walk to recent commits", async () => {
  await withRepo(async (repo) => {
    await commit(
      repo,
      "ancient",
      { conv: "conv-1", push: "push-old" },
      "2026-01-01T00:00:00Z",
    );
    await commit(
      repo,
      "recent",
      { conv: "conv-1", push: "push-new" },
      "2026-08-17T00:00:00Z",
    );

    const all = await readMainCommits(repo, null, "refs/heads/main");
    const bounded = await readMainCommits(
      repo,
      new Date("2026-06-01T00:00:00Z"),
      "refs/heads/main",
    );

    expect(all.map((c) => c.subject)).toEqual(["recent", "ancient"]);
    expect(bounded.map((c) => c.subject)).toEqual(["recent"]);
  });
});

// A `main` advance reads only what it added: the commits a walk of the covered
// tip already offered are excluded, the window bound still applies.
test("`coveredTip` reads only the commits `main` gained since it", async () => {
  await withRepo(async (repo) => {
    await commit(repo, "covered", { conv: "conv-1", push: "push-a" });
    const covered = (await git(repo, "rev-parse", "HEAD")).trim();
    await commit(repo, "added-1", { conv: "conv-1", push: "push-b" });
    await commit(repo, "untrailered");
    await commit(repo, "added-2", { conv: "conv-2", push: "push-c" });

    const added = await readMainCommits(repo, null, "refs/heads/main", covered);
    const atCovered = await readMainCommits(repo, null, covered, covered);

    expect(added.map((c) => c.subject)).toEqual(["added-2", "added-1"]);
    expect(atCovered).toEqual([]);
  });
});

test("a repo with no trailer-bearing commits reads as empty, not as a failure", async () => {
  await withRepo(async (repo) => {
    expect(await readMainCommits(repo, null, "refs/heads/main")).toEqual([]);
  });
});

test("an unreadable repo THROWS rather than resolving to no commits", async () => {
  const root = mkdtempSync(join(tmpdir(), "sg-push-ledger-nogit-"));
  try {
    await expect(
      readMainCommits(root, null, "refs/heads/main"),
    ).rejects.toBeInstanceOf(Error);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
