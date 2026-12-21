import { afterEach, describe, expect, test } from "bun:test";
import {
  mkdirSync,
  mkdtempSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { INSTALL_STAMP_REL } from "../../core";
import { announceAndInstall, checkoutInstall } from "./install-gate";

let base = "";
afterEach(() => {
  if (base) rmSync(base, { recursive: true, force: true });
});

/** A linked-worktree-shaped checkout: a `.git` file naming a git dir. */
function checkout(): string {
  base = realpathSync(mkdtempSync(join(tmpdir(), "install-gate-")));
  const root = join(base, "wt");
  const gitDir = join(base, "gitdir");
  mkdirSync(root);
  mkdirSync(gitDir);
  writeFileSync(join(root, ".git"), `gitdir: ${gitDir}\n`);
  return root;
}

function stamp(root: string): void {
  mkdirSync(join(root, "node_modules"), { recursive: true });
  writeFileSync(join(root, INSTALL_STAMP_REL), "{}");
}

describe("the install gate", () => {
  test("the files are announced with the install already gated, and the gate goes with the install", async () => {
    const root = checkout();
    expect(await checkoutInstall(root)).toBe("not-installed");
    const seen: string[] = [];
    await announceAndInstall(
      root,
      async () => {
        seen.push(`announced:${await checkoutInstall(root)}`);
      },
      undefined,
      async () => {
        seen.push(`installing:${await checkoutInstall(root)}`);
        stamp(root);
        // A re-install of a stamped checkout still reads as installing.
        seen.push(`stamped:${await checkoutInstall(root)}`);
      },
    );
    expect(seen).toEqual([
      "announced:installing",
      "installing:installing",
      "stamped:installing",
    ]);
    expect(await checkoutInstall(root)).toBe("installed");
  });

  test("a failed install frees the gate and leaves no install", async () => {
    const root = checkout();
    const failing = announceAndInstall(
      root,
      () => Promise.resolve(),
      undefined,
      () => Promise.reject(new Error("bun install exited 1")),
    );
    await expect(failing).rejects.toThrow("bun install exited 1");
    await failing.catch((err: unknown) => {
      if (!(err instanceof Error) || err.message !== "bun install exited 1")
        throw err;
    });
    expect(await checkoutInstall(root)).toBe("not-installed");
  });
});
