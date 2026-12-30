/**
 * `.githooks/pre-rebase`, run by a real `git rebase` in throwaway repos: it
 * must refuse, before git changes anything, a rebase that writes a file this
 * process may not write, and let every other one through. File permissions
 * stand in for Claude Code's sandbox (the hook asks the kernel, which answers
 * the same for both).
 */
import { afterAll, describe, expect, test } from "bun:test";
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { spawnCaptured } from "@plugins/infra/plugins/spawn/core";

const HOOKS = resolve(import.meta.dir, "../../../../../../../../.githooks");
const TIMEOUT_MS = 30_000;
const SKILL = ".claude/skills/plan/SKILL.md";
const SETTINGS = ".claude/settings.json";

const tmp = mkdtempSync(join(tmpdir(), "pre-rebase-"));
const repos: string[] = [];

/** `chmod` of everything under `dir`, folders and files. */
function setWritable(dir: string, writable: boolean): void {
  if (writable) chmodSync(dir, 0o755);
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) setWritable(path, writable);
    else chmodSync(path, writable ? 0o644 : 0o444);
  }
  if (!writable) chmodSync(dir, 0o555);
}

afterAll(() => {
  for (const repo of repos) setWritable(join(repo, ".claude"), true);
  rmSync(tmp, { recursive: true, force: true });
});

/** A repo whose `work` branch has one commit of its own, main at its base. */
async function newRepo() {
  const root = mkdtempSync(join(tmp, "r-"));
  repos.push(root);
  const run = (args: string[], cwd = root) =>
    spawnCaptured(["git", ...args], {
      cwd,
      env: {
        PATH: process.env.PATH,
        HOME: tmp,
        GIT_CONFIG_NOSYSTEM: "1",
        GIT_AUTHOR_NAME: "t",
        GIT_AUTHOR_EMAIL: "t@t.t",
        GIT_COMMITTER_NAME: "t",
        GIT_COMMITTER_EMAIL: "t@t.t",
      },
      timeoutMs: TIMEOUT_MS,
    });
  const git = async (...args: string[]): Promise<string> => {
    const r = await run(args);
    if (r.exitCode !== 0) throw new Error(`git ${args.join(" ")}: ${r.stderr}`);
    return r.stdout.trim();
  };
  const read = (path: string) => readFileSync(join(root, path), "utf8");
  const write = (files: Record<string, string>) => {
    for (const [path, body] of Object.entries(files)) {
      mkdirSync(dirname(join(root, path)), { recursive: true });
      writeFileSync(join(root, path), body);
    }
  };
  /** Commits `files` on the current branch; `null` deletes one. */
  const commit = async (files: Record<string, string | null>) => {
    for (const [path, body] of Object.entries(files))
      if (body === null) rmSync(join(root, path));
      else write({ [path]: body });
    await git("add", "-A");
    await git("commit", "-q", "-m", Object.keys(files).join(" "));
  };
  const onMain = async (files: Record<string, string | null>) => {
    await git("checkout", "-q", "main");
    await commit(files);
    await git("checkout", "-q", "work");
  };
  /** Rebases with the hook on and `.claude` closed (or open, as outside the sandbox). */
  const rebase = async (
    at: {
      args?: string[];
      onto?: string[];
      cwd?: string;
      open?: boolean;
    } = {},
  ) => {
    const before = await git("rev-parse", "HEAD");
    const status = await git("status", "--porcelain");
    if (at.open !== true) setWritable(join(root, ".claude"), false);
    const r = await run(
      [
        "-c",
        `core.hooksPath=${HOOKS}`,
        "rebase",
        ...(at.args ?? []),
        ...(at.onto ?? ["main"]),
      ],
      join(root, at.cwd ?? "."),
    );
    setWritable(join(root, ".claude"), true);
    return {
      exitCode: r.exitCode,
      stderr: r.stderr,
      untouched:
        (await git("rev-parse", "HEAD")) === before &&
        (await git("status", "--porcelain")) === status &&
        (await git("stash", "list")) === "" &&
        !existsSync(join(root, ".git/rebase-merge")),
    };
  };
  await git("init", "-q", "-b", "main");
  await commit({ [SKILL]: "a\n", [SETTINGS]: "{}\n", f: "a\n", g: "a\n" });
  await git("checkout", "-q", "-b", "work");
  await commit({ g: "b\n" });
  return { git, read, write, commit, onMain, rebase };
}

const COPY = "To rebase now, first give this branch main's version";
const OWN = "A commit of this branch gives these a content that is not main's";
const DELETED = "main deleted these";

describe("rebases that write no closed file go through", () => {
  test.concurrent("main changed another file", async () => {
    const r = await newRepo();
    await r.onMain({ f: "c\n" });
    expect((await r.rebase()).exitCode).toBe(0);
    expect(r.read("f")).toBe("c\n");
  });

  test.concurrent(
    "the files are writable, as outside the sandbox",
    async () => {
      const r = await newRepo();
      await r.commit({ [SKILL]: "mine\n" });
      await r.onMain({ [SETTINGS]: "{1}\n" });
      expect((await r.rebase({ open: true })).exitCode).toBe(0);
      expect(r.read(SKILL)).toBe("mine\n");
      expect(r.read(SETTINGS)).toBe("{1}\n");
    },
  );

  test.concurrent(
    "the branch holds main's exact version: its commit is dropped",
    async () => {
      const r = await newRepo();
      const main = {
        [SKILL]: "c\n",
        [SETTINGS]: "{1}\n",
        ".claude/skills/new/SKILL.md": "n\n",
      };
      await r.onMain({ f: "c\n", ...main });
      r.write(main);
      // The message's own check, a file main added included.
      await r.git("add", ".claude");
      expect(await r.git("diff", "refs/heads/main", "--", ".claude")).toBe("");
      await r.git("commit", "-q", "-m", "tmp");
      expect((await r.rebase()).exitCode).toBe(0);
      expect(await r.git("log", "--format=%s", "main..HEAD")).toBe("g");
      expect(await r.git("diff", "--name-only", "main")).toBe("g");
    },
  );

  test.concurrent(
    "a branch already on main, its own skill edit included",
    async () => {
      const r = await newRepo();
      await r.commit({ [SKILL]: "mine\n" });
      const done = await r.rebase();
      expect(done.exitCode).toBe(0);
      expect(done.untouched).toBe(true);
    },
  );
});

describe("refused before anything changes", () => {
  async function refused(
    r: Awaited<ReturnType<typeof newRepo>>,
    says: string,
    names: string[],
    at?: Parameters<typeof r.rebase>[0],
  ) {
    const done = await r.rebase(at);
    expect(done.exitCode).not.toBe(0);
    expect(done.untouched).toBe(true);
    expect(done.stderr).toContain("Rebase refused before it started");
    for (const text of [COPY, OWN, DELETED])
      if (text === says) expect(done.stderr).toContain(text);
      else expect(done.stderr).not.toContain(text);
    for (const name of names) expect(done.stderr).toContain(`\n  ${name}\n`);
  }

  test.concurrent("main changed a skill and the settings", async () => {
    const r = await newRepo();
    await r.onMain({ f: "c\n", [SKILL]: "c\n", [SETTINGS]: "{1}\n" });
    await refused(r, COPY, [SKILL, SETTINGS]);
    // Named in full: the git-diff-main guard rewrites `git diff main`.
    expect((await r.rebase()).stderr).toContain("git diff refs/heads/main -- ");
  });

  test.concurrent("main added a skill, its name not ASCII", async () => {
    const r = await newRepo();
    await r.onMain({ ".claude/skills/été/SKILL.md": "c\n" });
    await refused(r, COPY, [".claude/skills/été/SKILL.md"]);
  });

  test.concurrent("from a subfolder", async () => {
    const r = await newRepo();
    await r.onMain({ [SETTINGS]: "{1}\n" });
    await refused(r, COPY, [SETTINGS], { cwd: ".claude" });
  });

  test.concurrent("another branch than the current one", async () => {
    const r = await newRepo();
    await r.onMain({ [SKILL]: "c\n" });
    // `other` has main's skill already; the checkout it starts from does not.
    await r.git("branch", "other", "main~1");
    await r.git("checkout", "-q", "other");
    await r.commit({ [SKILL]: "c\n", h: "h\n" });
    await r.git("checkout", "-q", "work");
    await refused(r, COPY, [SKILL], { onto: ["main", "other"] });
  });

  test.concurrent(
    "--autostash: the uncommitted work is still there",
    async () => {
      const r = await newRepo();
      await r.onMain({ [SETTINGS]: "{1}\n" });
      r.write({ g: "dirty\n" });
      await refused(r, COPY, [SETTINGS], { args: ["--autostash"] });
      expect(r.read("g")).toBe("dirty\n");
    },
  );

  test.concurrent("the branch changed a skill, then put it back", async () => {
    const r = await newRepo();
    await r.commit({ [SKILL]: "z\n" });
    await r.commit({ [SKILL]: "a\n" });
    await r.onMain({ f: "c\n" });
    // Its last commit gives main's content; the first does not.
    await refused(r, OWN, [SKILL]);
  });

  test.concurrent("an own edit under a copy of main's version", async () => {
    const r = await newRepo();
    await r.commit({ [SKILL]: "mine\n" });
    await r.onMain({ [SKILL]: "c\n" });
    await r.commit({ [SKILL]: "c\n" });
    await refused(r, OWN, [SKILL]);
  });

  test.concurrent("an inexact copy of main's version", async () => {
    const r = await newRepo();
    await r.onMain({ [SKILL]: "c\n" });
    await r.commit({ [SKILL]: "cc\n" });
    await refused(r, OWN, [SKILL]);
  });

  test.concurrent("main deleted a skill", async () => {
    const r = await newRepo();
    await r.onMain({ [SKILL]: null });
    await refused(r, DELETED, [SKILL]);
  });

  test.concurrent("the copy left uncommitted: git's own refusal", async () => {
    const r = await newRepo();
    await r.onMain({ [SKILL]: "c\n" });
    r.write({ [SKILL]: "c\n" });
    const done = await r.rebase();
    expect(done.exitCode).not.toBe(0);
    expect(done.untouched).toBe(true);
  });
});
