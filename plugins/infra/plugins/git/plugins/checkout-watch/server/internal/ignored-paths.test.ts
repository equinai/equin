import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  runGit,
  WorktreeGoneError,
} from "@plugins/primitives/plugins/commit-list/server";
import { ignoredPaths } from "./ignored-paths";

let root: string;

beforeAll(async () => {
  root = mkdtempSync(join(tmpdir(), "checkout-watch-ignored-"));
  await runGit(["init", "-q"], root);
  writeFileSync(join(root, ".gitignore"), "dist/\n*.log\nvendor/\n:*\n");
  mkdirSync(join(root, "vendor"));
  writeFileSync(join(root, "vendor", "kept.ts"), "");
  mkdirSync(join(root, "dist"));
  writeFileSync(join(root, "dist", "a.js"), "");
  writeFileSync(join(root, "tracked.log"), "");
  mkdirSync(join(root, "build"));
  writeFileSync(join(root, "build", "index.ts"), "");
  // Tracked despite matching `*.log`: git status still shows its changes.
  writeFileSync(join(root, ":(glob)tracked"), "");
  await runGit(
    [
      "--literal-pathspecs",
      "add",
      "-f",
      "tracked.log",
      "vendor/kept.ts",
      ":(glob)tracked",
    ],
    root,
  );
});

afterAll(() => {
  rmSync(root, { recursive: true, force: true });
});

describe("ignoredPaths", () => {
  test("answers by git's rules: ignored untracked paths only", async () => {
    const ignored = await ignoredPaths(root, [
      "dist/a.js",
      "dist/gone/never-existed.js",
      "untracked.log",
      "tracked.log",
      ".gitignore",
      "build/index.ts",
      "src/a.ts",
    ]);
    expect([...ignored].sort()).toEqual([
      "dist/a.js",
      "dist/gone/never-existed.js",
      "untracked.log",
    ]);
  });

  test("a folder holding a tracked file is not ignored; its untracked files are", async () => {
    const ignored = await ignoredPaths(root, [
      "vendor",
      "vendor/kept.ts",
      "vendor/new.ts",
    ]);
    expect([...ignored]).toEqual(["vendor/new.ts"]);
  });

  test("a name spelled like pathspec magic is read as a name", async () => {
    const ignored = await ignoredPaths(root, [
      ":(glob)x",
      ":!y",
      ":(glob)tracked",
    ]);
    // `:(glob)tracked` matches `:*` but is tracked: kept, read literally.
    expect([...ignored].sort()).toEqual([":!y", ":(glob)x"]);
  });

  test("none ignored is an empty answer, not a failure", async () => {
    const ignored = await ignoredPaths(root, ["src/a.ts", "build/index.ts"]);
    expect(ignored.size).toBe(0);
  });

  test("a checkout that is gone throws WorktreeGoneError", async () => {
    await expect(
      ignoredPaths(join(root, "no-such-dir"), ["a.ts"]),
    ).rejects.toBeInstanceOf(WorktreeGoneError);
  });
});
