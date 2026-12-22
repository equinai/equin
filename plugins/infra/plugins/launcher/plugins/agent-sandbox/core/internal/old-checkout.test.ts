import { expect, test } from "bun:test";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { LEGACY_IDS } from "@plugins/framework/plugins/product-name/core";
import { REPO_ROOT } from "@plugins/infra/plugins/paths/plugins/repo-root/core";
import { PUSH_READY_MARKER, oldCheckoutPushRefusal } from "./old-checkout";

// Moved or renamed, every sandboxed agent's push would be refused.
test("this checkout holds the marker", () => {
  expect(existsSync(join(REPO_ROOT, PUSH_READY_MARKER))).toBe(true);
});

test("a push is refused with the rebase to run, in any shape and under the old name", () => {
  for (const command of [
    './equin push -m "x"',
    'cd /repo && ./equin push -m "x"',
    `./${LEGACY_IDS.cliShim} push -m "x"`,
    'A=1 time ./equin push -m "x"',
    "bash -c './equin push -m x'",
    "if true; then ./equin push -m x; fi",
    '"./equin" push -m x',
    "./equin \\\n  push -m x",
  ])
    expect(oldCheckoutPushRefusal(command)).toContain("git rebase origin/main");
});

test("the refusal says nothing was started, whatever the guards' note says", () => {
  expect(oldCheckoutPushRefusal("./equin push -m x")).toContain(
    "Nothing is running",
  );
});

test("a call that names no push is let through", () => {
  for (const command of ["./equin build", "git log --grep push"])
    expect(oldCheckoutPushRefusal(command)).toBeNull();
});
