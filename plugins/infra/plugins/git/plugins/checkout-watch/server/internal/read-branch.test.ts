import { afterAll, beforeAll, expect, test } from "bun:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { runGit } from "@plugins/primitives/plugins/commit-list/server";
import { readBranch } from "./checkout-watch";

let root: string;
let clone: string;

beforeAll(async () => {
  root = await mkdtemp(join(tmpdir(), "read-branch-"));
  const origin = join(root, "origin");
  await runGit(["init", "-q", "-b", "main", origin], root);
  const commit = ["commit", "-q", "--allow-empty", "-m", "a"];
  const who = ["-c", "user.name=t", "-c", "user.email=t@t"];
  await runGit([...who, ...commit], origin);
  clone = join(root, "clone");
  await runGit(["clone", "-q", origin, clone], root);
});

afterAll(async () => {
  await rm(root, { recursive: true, force: true });
});

test("the branch and its upstream: configured, none, gone, local, detached", async () => {
  const upstream = "refs/remotes/origin/main";
  expect(await readBranch(clone)).toEqual({ own: "refs/heads/main", upstream });

  await runGit(["switch", "-q", "-c", "claude-web/att-1.2"], clone);
  const own = "refs/heads/claude-web/att-1.2";
  expect(await readBranch(clone)).toEqual({ own, upstream: null });

  await runGit(["branch", "-q", "-u", "origin/main"], clone);
  expect(await readBranch(clone)).toEqual({ own, upstream });
  // Its ref gone, the upstream is still what the branch follows.
  await runGit(["update-ref", "-d", upstream], clone);
  expect(await readBranch(clone)).toEqual({ own, upstream });

  await runGit(["branch", "-q", "-u", "main"], clone);
  expect(await readBranch(clone)).toEqual({ own, upstream: "refs/heads/main" });

  await runGit(["switch", "-q", "--detach"], clone);
  expect(await readBranch(clone)).toEqual({ own: null, upstream: null });
});

test("a checkout gone is on no branch", async () => {
  expect(await readBranch(join(root, "nowhere"))).toEqual({
    own: null,
    upstream: null,
  });
});
