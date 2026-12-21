import { expect, test } from "bun:test";
import { mkdtempSync, chmodSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { asAppPath } from "@plugins/infra/plugins/host-fs/plugins/user-path/core";
import { canWriteMainCheckout, mainNotWritableMessage } from "./main-writable";

test("a writable folder is writable, a read-only one is not, a missing one throws", async () => {
  const dir = mkdtempSync(join(tmpdir(), "main-writable-"));
  try {
    expect(await canWriteMainCheckout(asAppPath(dir))).toBe(true);
    chmodSync(dir, 0o500);
    expect(await canWriteMainCheckout(asAppPath(dir))).toBe(false);
    chmodSync(dir, 0o700);
    await expect(
      canWriteMainCheckout(asAppPath(join(dir, "missing"))),
    ).rejects.toThrow();
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("the refusal gives the call to retype", () => {
  const text = mainNotWritableMessage("/repo");
  expect(text).toContain('./equin push -m "<message>"');
  expect(text).toContain("/repo");
  expect(text).toContain("Nothing was changed");
});
