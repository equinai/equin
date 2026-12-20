// Copies a file, goes to another folder and presses ⌘V there without
// clicking into the new listing: the copy lands. Opening a folder unmounts the
// row that had the focus, so the paste starts at the body — once heard only
// by a focused row, so nothing happened (task-1797766419-ed4rhk). Then the
// same into an empty folder, which has no row to focus at all.
//
//   ./equin run plugins/apps/plugins/file-explorer/plugins/browser/e2e/paste-after-navigate.ts
import { existsSync, mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Page } from "playwright";
import {
  arg,
  pathUrl,
  report,
  snap,
  withBrowser,
} from "@plugins/framework/plugins/tooling/plugins/e2e-harness/e2e";
import type { E2eScript } from "@plugins/framework/plugins/tooling/plugins/e2e-harness/core";

export const e2e = {
  kind: "test",
  target: "build",
  // Only files in a fresh temp folder of its own.
  writes: false,
  run: "auto",
} satisfies E2eScript;

const scratch = tmpdir();
const out = arg("out", join(scratch, "paste"));
const root = mkdtempSync(join(scratch, "paste-"));
mkdirSync(join(root, "src"));
mkdirSync(join(root, "dest"));
mkdirSync(join(root, "empty"));
writeFileSync(join(root, "src", "note.txt"), "hello\n");
writeFileSync(join(root, "dest", "other.txt"), "other\n");

const rowOf = (page: Page, name: string) =>
  page.locator(`[data-row-key$="/${name}"]`).first();

/** ⌘V as the browser fires it: a paste event at the focused element. */
async function pressPaste(page: Page): Promise<string> {
  return page.evaluate(() => {
    const target = document.activeElement ?? document.body;
    target.dispatchEvent(
      new ClipboardEvent("paste", {
        clipboardData: new DataTransfer(),
        bubbles: true,
        cancelable: true,
      }),
    );
    return target === document.body ? "body" : target.tagName;
  });
}

async function waitFor(check: () => boolean, ms = 10_000): Promise<boolean> {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    if (check()) return true;
    await new Promise((r) => setTimeout(r, 200));
  }
  return check();
}

await withBrowser(async (h) => {
  const r = report("Paste after navigating to another folder");
  const { page } = await h.session({ viewport: { width: 1400, height: 900 } });
  await page.goto(
    pathUrl(`/files/browse/${encodeURIComponent(join(root, "src"))}`),
  );
  const note = rowOf(page, "note.txt");
  await note.waitFor({ timeout: 60_000 });
  await note.click();
  await page.keyboard.press("ControlOrMeta+c");

  // Up, then into dest: each opening unmounts the focused row.
  await page.keyboard.press("Backspace");
  const dest = rowOf(page, "dest");
  await dest.waitFor({ timeout: 30_000 });
  await dest.click();
  await rowOf(page, "other.txt").waitFor({ timeout: 30_000 });
  const at = await pressPaste(page);
  // The focused row is gone: the paste starts at the body.
  console.log(`paste fired at ${at}`);
  r.ok(
    "the copy lands in the folder opened after copying",
    await waitFor(() => existsSync(join(root, "dest", "note.txt"))),
    `paste fired at ${at}`,
  );
  await snap(page, out, "dest");

  // An empty folder: no row to hold the focus. In-app, never a reload: the
  // file clipboard lives in the page.
  await page.keyboard.press("Backspace");
  const empty = rowOf(page, "empty");
  await empty.waitFor({ timeout: 30_000 });
  await empty.click();
  await page.waitForTimeout(1500);
  const atEmpty = await pressPaste(page);
  r.ok(
    "the copy lands in an empty folder",
    await waitFor(() => existsSync(join(root, "empty", "note.txt"))),
    `paste fired at ${atEmpty}`,
  );
  await snap(page, out, "empty");
  await r.finish();
});
