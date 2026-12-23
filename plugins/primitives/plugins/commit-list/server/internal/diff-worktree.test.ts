import { afterEach, beforeEach, expect, test } from "bun:test";
import {
  mkdir,
  mkdtemp,
  rename,
  rm,
  symlink,
  unlink,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { committedPaths, diffWorktree, underOneHead } from "./diff-worktree";
import { runGit } from "./run-git";

// Real throwaway repos: what is held is that the limited diff IS git's whole one.
let repo: string;
let base: string;

const git = (...args: string[]) => runGit(args, repo);
const at = (path: string) => join(repo, path);
const body = (seed: string) =>
  Array.from({ length: 40 }, (_, i) => `${seed} line ${i}\n`).join("");

beforeEach(async () => {
  repo = await mkdtemp(join(tmpdir(), "diff-worktree-"));
  await git("init", "-q", "-b", "main");
  await git("config", "user.email", "test@example.com");
  await git("config", "user.name", "Test");
  await mkdir(at("d/deep"), { recursive: true });
  for (const f of ["a", "b", "c", "d/e", "d/deep/f", "gone", "staged"]) {
    await writeFile(at(f), body(f));
  }
  await writeFile(at("*"), body("star"));
  await writeFile(at("é ü.txt"), body("accents"));
  await git("add", "-A");
  await git("commit", "-qm", "base");
  base = (await git("rev-parse", "HEAD")).trim();
  await git("switch", "-qc", "feature");
});

afterEach(async () => {
  await rm(repo, { recursive: true, force: true });
});

/** The tracked paths `git status` lists, renames as add + delete. */
async function dirtyTracked(): Promise<string[]> {
  const out = await git("status", "--porcelain", "--no-renames", "-z");
  return out
    .split("\0")
    .filter((r) => r !== "" && !r.startsWith("??"))
    .map((r) => r.slice(3));
}

/** The limited diff, checked against the whole one in both formats read. */
async function expectWhole(): Promise<string> {
  const head = (await git("rev-parse", "HEAD")).trim();
  const changed = {
    head,
    paths: [
      ...(await committedPaths(repo, base, head)),
      ...(await dirtyTracked()),
    ],
  };
  let last = "";
  for (const options of [
    ["-M", "-C", "-z", "--raw", "--numstat"],
    ["-M", "-z", "--name-status"],
  ]) {
    last = await diffWorktree(repo, base, changed, options);
    expect(last).toBe(await git("diff", ...options, base));
  }
  return last;
}

test("a checkout with no change: no output, and git is not asked", async () => {
  await writeFile(at("untracked"), "u\n");
  expect(await expectWhole()).toBe("");
  // No spawn: a directory that is no repository answers the same.
  expect(
    await diffWorktree("/nonexistent", base, { head: base, paths: [] }, []),
  ).toBe("");
});

test("commits and working-tree edits together, renames and copies detected as in the whole diff", async () => {
  await git("mv", "a", "a-moved");
  await writeFile(at("b"), body("b") + "more\n");
  await writeFile(at("b-copy"), body("b"));
  await git("add", "-A");
  await git("commit", "-qm", "work");
  await writeFile(at("c"), "c rewritten\n");
  await unlink(at("gone"));
  await git("rm", "-q", "--cached", "staged");
  await git("mv", "d/e", "d/e-moved");
  await writeFile(at("*"), "not a glob\n");
  await writeFile(at("é ü.txt"), "accents\n");
  await writeFile(at("untracked"), "u\n");
  const out = await expectWhole();
  expect(out).toMatch(/R\d+\0a\0a-moved\0/);
  expect(out).toMatch(/R\d+\0d\/e\0d\/e-moved\0/);
  expect(out).not.toContain("untracked");
});

test("a committed change undone in the working tree is no change", async () => {
  await writeFile(at("a"), "x\n");
  await git("commit", "-qam", "edit");
  await writeFile(at("a"), body("a"));
  expect(await expectWhole()).toBe("");
});

test("a folder replaced by a file or by a symlink", async () => {
  await rm(at("d"), { recursive: true });
  await writeFile(at("d"), "now a file\n");
  await expectWhole();
  await unlink(at("d"));
  await mkdir(at("elsewhere/deep"), { recursive: true });
  await writeFile(at("elsewhere/e"), body("d/e"));
  await writeFile(at("elsewhere/deep/f"), body("d/deep/f"));
  await symlink("elsewhere", at("d"));
  await expectWhole();
});

test("a conflicted merge", async () => {
  await writeFile(at("a"), "ours\n");
  await git("commit", "-qam", "ours");
  await git("switch", "-qc", "other", base);
  await writeFile(at("a"), "theirs\n");
  await git("commit", "-qam", "theirs");
  await expect(git("merge", "-q", "feature")).rejects.toThrow();
  await expectWhole();
});

test("more paths than are worth naming: the whole diff", async () => {
  await mkdir(at("many"));
  for (let i = 0; i < 250; i++) await writeFile(at(`many/${i}`), `${i}\n`);
  await git("add", "-A");
  await rename(at("b"), at("b2"));
  await expectWhole();
});

test("a name stored decomposed: shown, though git composes its arguments", async () => {
  const nfd = "cafe\u0301.txt";
  await git("config", "core.precomposeunicode", "false");
  await writeFile(at(nfd), body("nfd"));
  await git("add", "-A");
  await git("commit", "-qm", "decomposed");
  await git("config", "core.precomposeunicode", "true");
  expect(await expectWhole()).toContain(nfd);
});

test("HEAD moving under a read is told, a still one is not", async () => {
  const head = (await git("rev-parse", "HEAD")).trim();
  expect(await underOneHead(repo, async (at) => at)).toEqual({
    value: head,
    head,
    moved: false,
  });
  const commit = () => git("commit", "-q", "--allow-empty", "-m", "x");
  const read = await underOneHead(repo, commit);
  expect(read.moved).toBe(true);
  expect(read.head).toBe((await git("rev-parse", "HEAD")).trim());
  await git("switch", "-q", "--orphan", "unborn");
  expect(await underOneHead(repo, async (at) => at)).toEqual({
    value: null,
    head: null,
    moved: false,
  });
});

test("paths unknown: the whole diff", async () => {
  await writeFile(at("a"), "x\n");
  expect(await diffWorktree(repo, base, "unknown", ["--name-only"])).toBe(
    "a\n",
  );
});

test("another commit checked out since the paths were read: the whole diff", async () => {
  await writeFile(at("a"), "x\n");
  await git("commit", "-qam", "feature work");
  const head = (await git("rev-parse", "HEAD")).trim();
  await git("switch", "-q", "main");
  await writeFile(at("b"), "x\n");
  await git("commit", "-qam", "main work");
  const changed = { head, paths: ["a"] };
  expect(await diffWorktree(repo, base, changed, ["--name-only"])).toBe("b\n");
});
