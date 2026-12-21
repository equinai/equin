/**
 * Which repository a commit read asks, by the workspace its `worktree` names:
 * equin's one shared object store for `main` and an equin worktree's attempt,
 * the registered project's for a repo workspace's (its commits are not in
 * equin's), refused for a scratch one. Real temp repositories; the attempt
 * rows and the project list are handed in, as the served values hand them.
 */

import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import {
  mkdirSync,
  mkdtempSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { asUserPath } from "@plugins/infra/plugins/host-fs/plugins/user-path/core";
import { REPO_ROOT } from "@plugins/infra/plugins/paths/plugins/repo-root/core";
import type {
  Project,
  WorkspaceSpec,
} from "@plugins/conversations/plugins/workspace/core";
import { commitInfo } from "@plugins/code-explorer/plugins/code-api/core";
import { objectStoreRoot } from "../../server/internal/commit-values";
import type { WorkspaceAttempt } from "../../server/internal/resolve-worktree-path";
import { loadCommitFiles, loadCommitInfo } from "./commit-values";

let base: string;
let game: string;
let gameCheckout: string;
let gameSha: string;

function git(cwd: string, ...args: string[]): string {
  const res = Bun.spawnSync(["git", "-C", cwd, ...args], {
    env: {
      ...process.env,
      GIT_AUTHOR_NAME: "t",
      GIT_AUTHOR_EMAIL: "t@t",
      GIT_COMMITTER_NAME: "t",
      GIT_COMMITTER_EMAIL: "t@t",
    },
  });
  if (res.exitCode !== 0) throw new Error(res.stderr.toString());
  return res.stdout.toString().trim();
}

beforeAll(() => {
  base = realpathSync(mkdtempSync(join(tmpdir(), "commit-store-test-")));
  game = join(base, "game");
  mkdirSync(game);
  git(game, "init", "-q", "-b", "main");
  writeFileSync(join(game, "player.gd"), "extends Node\n");
  git(game, "add", ".");
  git(game, "commit", "-q", "-m", "game: first");
  writeFileSync(join(game, "player.gd"), "extends Node2D\n");
  git(game, "commit", "-q", "-am", "game: move the player");
  gameSha = git(game, "rev-parse", "HEAD");
  // The repo workspace: a linked worktree of the project, as infra/worktree
  // makes one (its commits land in the project's object store).
  gameCheckout = join(base, "att-repo");
  git(game, "worktree", "add", "-q", "-b", "claude-web/att-repo", gameCheckout);
});

afterAll(() => {
  rmSync(base, { recursive: true, force: true });
});

const refuse = commitInfo.refuse;
const projects = (): Project[] => [
  { id: "game", name: "Game", path: asUserPath(game), writePlaces: [] },
];
const attempt = (
  workspace: WorkspaceSpec,
  worktreePath = gameCheckout,
): WorkspaceAttempt[] => [{ worktreePath, filesPending: false, workspace }];

describe("objectStoreRoot", () => {
  test("main, an equin attempt and an unknown attempt read equin's store", async () => {
    expect(await objectStoreRoot("main", [], projects(), refuse)).toBe(
      REPO_ROOT,
    );
    expect(
      await objectStoreRoot(
        "att-eq",
        attempt({ kind: "worktree" }, join(base, "reaped")),
        projects(),
        refuse,
      ),
    ).toBe(REPO_ROOT);
    expect(await objectStoreRoot("att-x", [], projects(), refuse)).toBe(
      REPO_ROOT,
    );
  });

  test("a repo attempt reads its registered project's store", async () => {
    expect(
      await objectStoreRoot(
        "att-repo",
        attempt({ kind: "repo", project: "game" }),
        projects(),
        refuse,
      ),
    ).toBe(game);
  });

  test("an unregistered project falls back to the attempt's own checkout, else is refused", async () => {
    expect(
      await objectStoreRoot(
        "att-repo",
        attempt({ kind: "repo", project: "game" }),
        [],
        refuse,
      ),
    ).toBe(gameCheckout);
    await expect(
      objectStoreRoot(
        "att-repo",
        attempt({ kind: "repo", project: "game" }, join(base, "gone")),
        [],
        refuse,
      ),
    ).rejects.toMatchObject({ code: "no-checkout" });
  });

  test("a scratch attempt is refused: not a git checkout", async () => {
    await expect(
      objectStoreRoot(
        "att-s",
        attempt({ kind: "scratch", profile: "p", input: null }, base),
        projects(),
        refuse,
      ),
    ).rejects.toMatchObject({ code: "no-checkout" });
  });
});

describe("commit reads of a repo workspace", () => {
  test("a project's commit resolves through its attempt, not through main", async () => {
    const ws = attempt({ kind: "repo", project: "game" });
    // The reads take the projects as registered now; hand the fixture's in.
    const info = await loadCommitInfo(
      "att-repo",
      ws,
      gameSha.slice(0, 7),
      projects(),
    );
    expect(info.subject).toBe("game: move the player");
    const files = await loadCommitFiles("att-repo", ws, gameSha, projects());
    expect(files.headSha).toBe(gameSha);
    expect(files.files.map((f) => f.path)).toEqual(["player.gd"]);
    // Equin's store has no such commit: the old answer ("not found").
    await expect(
      loadCommitInfo("main", [], gameSha, projects()),
    ).rejects.toMatchObject({
      code: "missing",
    });
  });
});
