// landAsOneCommit (./one-commit.ts) in a temp repo: what a push with `-m`
// lands is the branch's tree as one commit, whatever commits the branch held.
import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { spawnCaptured } from "@plugins/infra/plugins/spawn/core";
import { envEntries } from "@plugins/infra/plugins/launcher/plugins/env-names/core";
import { landAsOneCommit } from "./one-commit";

const TIMEOUT_MS = 30_000;
let tmp: string;
let repo: string;

const env = (): Record<string, string> => ({
  PATH: process.env.PATH ?? "",
  HOME: tmp,
  GIT_CONFIG_NOSYSTEM: "1",
  GIT_AUTHOR_NAME: "t",
  GIT_AUTHOR_EMAIL: "t@t.t",
  GIT_COMMITTER_NAME: "t",
  GIT_COMMITTER_EMAIL: "t@t.t",
});

async function git(...args: string[]): Promise<string> {
  const r = await spawnCaptured(["git", ...args], {
    cwd: repo,
    env: env(),
    timeoutMs: TIMEOUT_MS,
  });
  if (r.exitCode !== 0)
    throw new Error(`git ${args.join(" ")}: ${r.stderr.trim()}`);
  return r.stdout.trim();
}

async function commitFile(name: string, body: string, message = name) {
  writeFileSync(join(repo, name), body);
  await git("add", name);
  await git("commit", "-q", "-m", message);
}

const HOOKS = join(import.meta.dir, "../../../../../../../.githooks");

const land = (message = "feat: the change", conversationId?: string) =>
  landAsOneCommit({
    message,
    trailers: ["Equin-Push=p1", "Equin-Attempt=att-1"],
    conversationId,
    env: {
      ...env(),
      ...(conversationId
        ? envEntries({ CONVERSATION_ID: conversationId })
        : {}),
    },
    cwd: repo,
  });

beforeEach(async () => {
  tmp = mkdtempSync(join(tmpdir(), "push-one-commit-"));
  repo = join(tmp, "repo");
  await spawnCaptured(["git", "init", "-q", "-b", "main", repo], {
    env: env(),
    timeoutMs: TIMEOUT_MS,
  });
  await commitFile("base", "base\n");
  await git("checkout", "-q", "-b", "work");
});
afterEach(() => rmSync(tmp, { recursive: true, force: true }));

describe("landAsOneCommit", () => {
  test("a temporary commit and the push's commit land as one, under -m", async () => {
    const tree = async () => git("rev-parse", "HEAD^{tree}");
    await commitFile("one", "1\n", "wip: carried through a rebase");
    await commitFile("two", "2\n", "feat: the change");
    const before = await tree();

    expect(await land()).toBe("one");

    expect(await git("rev-list", "--count", "main..HEAD")).toBe("1");
    expect(await tree()).toBe(before);
    expect(await git("log", "-1", "--format=%s")).toBe("feat: the change");
    const trailers = await git("log", "-1", "--format=%(trailers:only)");
    expect(trailers).toContain("Equin-Push: p1");
    expect(trailers).toContain("Equin-Attempt: att-1");
    expect(await git("rev-parse", "HEAD~1")).toBe(
      await git("rev-parse", "main"),
    );
  });

  test("a lone commit with another message is re-messaged", async () => {
    await commitFile("one", "1\n", "wip");
    expect(await land()).toBe("one");
    expect(await git("log", "-1", "--format=%s")).toBe("feat: the change");
  });

  test("nothing to land: no commits, or commits that add up to nothing", async () => {
    expect(await land()).toBe("none");
    await commitFile("one", "1\n");
    await git("rm", "-q", "one");
    await git("commit", "-q", "-m", "revert");
    expect(await land()).toBe("none");
    expect(await git("rev-parse", "HEAD")).toBe(await git("rev-parse", "main"));
  });

  async function mainMovesPast() {
    await commitFile("one", "1\n");
    await git("checkout", "-q", "main");
    await commitFile("moved", "m\n");
    await git("checkout", "-q", "work");
  }

  test("refuses a branch not in landing shape", async () => {
    await mainMovesPast();
    await expect(land()).rejects.toThrow(/does not contain main/);
  });

  test("a branch with merge commits lands as it is", async () => {
    await mainMovesPast();
    await git("merge", "-q", "--no-ff", "-m", "merge", "main");
    const before = await git("rev-parse", "HEAD");
    expect(await land()).toBe("as-is");
    expect(await git("rev-parse", "HEAD")).toBe(before);
  });

  test("an upstream update fast-forwarded onto a tag lands as it is", async () => {
    await commitFile("up1", "u1\n", "upstream 1");
    await commitFile("up2", "u2\n", "upstream 2");
    await git("tag", "v2026.12.01");
    const before = await git("rev-parse", "HEAD");
    expect(await land()).toBe("as-is");
    expect(await git("rev-parse", "HEAD")).toBe(before);
  });

  test("keeps every conversation the commits named, the pusher's first, through the real hook", async () => {
    await git("config", "core.hooksPath", HOOKS);
    const commitAs = async (conv: string, name: string) => {
      writeFileSync(join(repo, name), name);
      await git("add", name);
      const r = await spawnCaptured(["git", "commit", "-q", "-m", name], {
        cwd: repo,
        env: { ...env(), ...envEntries({ CONVERSATION_ID: conv }) },
        timeoutMs: TIMEOUT_MS,
      });
      if (r.exitCode !== 0) throw new Error(r.stderr);
    };
    await commitAs("conv-a", "one");
    await commitAs("conv-b", "two");
    expect(await land("feat: the change", "conv-b")).toBe("one");
    const convs = await git(
      "log",
      "-1",
      "--format=%(trailers:key=Equin-Conversation,valueonly)",
    );
    expect(convs.split("\n")).toEqual(["conv-b", "conv-a"]);
  });
});
