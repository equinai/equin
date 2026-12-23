import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  spawnCaptured,
  spawnExpectOk,
} from "@plugins/infra/plugins/spawn/core";
import { decideBranchLease } from "./branch-lease";
import {
  describeRejection,
  remoteMainAgainst,
  sendBranchAndMain,
  type RemoteWrite,
} from "./remote-write";

// Real git against a local bare remote whose main is one commit in.
const BRANCH = "claude-web/att-1";
let dir = "";
let n = 0;

async function git(cwd: string, ...args: string[]): Promise<string> {
  const r = await spawnExpectOk(["git", ...args], { cwd, timeoutMs: 60_000 });
  return r.stdout.trim();
}

async function commit(cwd: string, msg: string): Promise<string> {
  await git(cwd, "commit", "-q", "--allow-empty", "-m", msg);
  return git(cwd, "rev-parse", "HEAD");
}

async function setup(): Promise<{
  remote: string;
  mine: string;
  other: string;
}> {
  const base = join(dir, `case-${n++}`);
  const remote = join(base, "remote.git");
  await spawnExpectOk(["git", "init", "-q", "--bare", "-b", "main", remote], {
    timeoutMs: 60_000,
  });
  const clone = async (name: string): Promise<string> => {
    const path = join(base, name);
    await spawnExpectOk(["git", "clone", "-q", remote, path], {
      timeoutMs: 60_000,
    });
    await git(path, "config", "user.name", name);
    await git(path, "config", "user.email", `${name}@example.com`);
    return path;
  };
  const other = await clone("other");
  await git(other, "checkout", "-q", "-B", "main");
  await commit(other, "base");
  await git(other, "push", "-q", "origin", "main");
  const mine = await clone("mine");
  await git(mine, "checkout", "-q", "-b", BRANCH);
  return { remote, mine, other };
}

async function send(
  cwd: string,
  leaseFlag?: string,
): Promise<RemoteWrite & { pushes: number }> {
  let flag = leaseFlag;
  if (flag === undefined) {
    const lease = await decideBranchLease("origin", BRANCH, cwd);
    if (lease.kind === "refused") throw new Error(lease.message);
    flag = lease.flag;
  }
  let pushes = 0;
  const result = await sendBranchAndMain(
    { remote: "origin", branch: BRANCH, leaseFlag: flag },
    async (cmd) => {
      pushes++;
      const r = await spawnCaptured(cmd, {
        cwd,
        timeoutMs: 60_000,
        env: { ...process.env, LC_ALL: "C" },
      });
      return { exitCode: r.exitCode, output: r.stdout + r.stderr };
    },
  );
  return { ...result, pushes };
}

describe("sendBranchAndMain (real git)", () => {
  // No user or system config: a signing or hook setting must not reach these repos.
  const saved = {
    global: process.env.GIT_CONFIG_GLOBAL,
    nosystem: process.env.GIT_CONFIG_NOSYSTEM,
  };
  beforeAll(() => {
    process.env.GIT_CONFIG_GLOBAL = "/dev/null";
    process.env.GIT_CONFIG_NOSYSTEM = "1";
    dir = mkdtempSync(join(tmpdir(), "remote-write-"));
  });
  afterAll(() => {
    if (saved.global === undefined) delete process.env.GIT_CONFIG_GLOBAL;
    else process.env.GIT_CONFIG_GLOBAL = saved.global;
    if (saved.nosystem === undefined) delete process.env.GIT_CONFIG_NOSYSTEM;
    else process.env.GIT_CONFIG_NOSYSTEM = saved.nosystem;
    rmSync(dir, { recursive: true, force: true });
  });

  test("one push moves the branch, main and both tracking refs", async () => {
    const { remote, mine } = await setup();
    const sha = await commit(mine, "one");
    const r = await send(mine);
    expect(r).toMatchObject({ exitCode: 0, pushes: 1 });
    for (const ref of [BRANCH, "main"]) {
      expect(await git(remote, "rev-parse", ref)).toBe(sha);
      expect(await git(mine, "rev-parse", `refs/remotes/origin/${ref}`)).toBe(
        sha,
      );
    }
  });

  test("a rewritten branch is replaced while main stays a fast-forward", async () => {
    const { remote, mine } = await setup();
    await commit(mine, "draft");
    await git(mine, "push", "-q", "origin", BRANCH);
    await git(
      mine,
      "commit",
      "-q",
      "--amend",
      "--allow-empty",
      "-m",
      "rebased",
    );
    expect(await send(mine)).toMatchObject({ exitCode: 0, pushes: 1 });
    const sha = await git(mine, "rev-parse", "HEAD");
    expect(await git(remote, "rev-parse", BRANCH)).toBe(sha);
    expect(await git(remote, "rev-parse", "main")).toBe(sha);
  });

  test("a main someone else moved is refused, and nothing moves", async () => {
    const { remote, mine, other } = await setup();
    await commit(mine, "one");
    const theirs = await commit(other, "theirs");
    await git(other, "push", "-q", "origin", "main");
    const r = await send(mine);
    expect(r.exitCode).not.toBe(0);
    expect(r.pushes).toBe(1);
    expect(await git(remote, "rev-parse", "main")).toBe(theirs);
    expect(await git(remote, "branch", "--list", BRANCH)).toBe("");
  });

  test("a branch refused under its lease leaves main where it was", async () => {
    const { remote, mine } = await setup();
    const base = await git(remote, "rev-parse", "main");
    await commit(mine, "one");
    await git(mine, "push", "-q", "origin", BRANCH);
    await commit(mine, "two");
    // Leased on "must not exist", as if the branch appeared after the read.
    const r = await send(mine, `--force-with-lease=refs/heads/${BRANCH}:`);
    expect(r.exitCode).not.toBe(0);
    expect(describeRejection(r.output)).toBe(`Refused ${BRANCH}: stale info`);
    expect(await git(remote, "rev-parse", "main")).toBe(base);
  });

  test("a remote without atomic pushes gets the branch, then main", async () => {
    const { remote, mine } = await setup();
    await git(remote, "config", "receive.advertiseAtomic", "false");
    const sha = await commit(mine, "one");
    expect(await send(mine)).toMatchObject({ exitCode: 0, pushes: 3 });
    expect(await git(remote, "rev-parse", BRANCH)).toBe(sha);
    expect(await git(remote, "rev-parse", "main")).toBe(sha);
  });

  test("after a push without a reply, main says whether it landed", async () => {
    const { mine, other } = await setup();
    await commit(mine, "one");
    const main = async (): Promise<string> => {
      await git(mine, "fetch", "-q", "origin", "main");
      return remoteMainAgainst("origin", BRANCH, mine);
    };
    expect(await main()).toBe("behind");
    // The remote took it: the reply is what this checkout never read.
    await git(mine, "push", "-q", "origin", `${BRANCH}:refs/heads/main`);
    expect(await main()).toBe("has-branch");
    await git(other, "pull", "-q", "--ff-only", "origin", "main");
    await commit(other, "on top");
    await git(other, "push", "-q", "origin", "main");
    expect(await main()).toBe("has-branch");
    await commit(mine, "two");
    expect(await main()).toBe("moved");
  });

  test("a hook that refuses main is quoted, and the branch does not move", async () => {
    const { remote, mine } = await setup();
    await Bun.write(
      join(remote, "hooks", "update"),
      '#!/bin/sh\n[ "$1" != refs/heads/main ]\n',
    );
    await spawnExpectOk(["chmod", "+x", join(remote, "hooks", "update")], {
      timeoutMs: 60_000,
    });
    await commit(mine, "one");
    const r = await send(mine);
    expect(r.exitCode).not.toBe(0);
    expect(describeRejection(r.output)).toBe("Refused main: hook declined");
    expect(await git(remote, "branch", "--list", BRANCH)).toBe("");
  });
});

describe("describeRejection", () => {
  test("missing objects are not blamed on a rule or a moved branch", () => {
    const text = describeRejection(
      "To github.com:o/r.git\n ! [remote rejected]       claude-web/att-1 -> main (missing necessary objects)\nerror: failed to push some refs\n",
    );
    expect(text).toContain("Refused main: missing necessary objects");
    expect(text).toContain("not a protected branch");
    expect(text).toContain("Re-run ./equin push");
  });

  test("both refs failing as a transaction point at the remote's lines", () => {
    const text = describeRejection(
      " ! [remote rejected] b -> b (atomic transaction failed)\n ! [remote rejected] b -> main (atomic transaction failed)\n",
    );
    expect(text).toContain("Refused b: atomic transaction failed");
    expect(text).toContain("Refused main: atomic transaction failed");
    expect(text).toContain('"remote:" lines');
  });

  test("output naming no ref claims no reason", () => {
    expect(describeRejection("fatal: the remote end hung up\n")).toContain(
      "git's own output",
    );
  });
});
