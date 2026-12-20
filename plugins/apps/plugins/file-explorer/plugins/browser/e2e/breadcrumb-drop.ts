// Drag files onto the path bar's crumbs to move them up, end to end on a
// deployed build. A throwaway folder is made under the temp directory (the
// deploy reads the same disk; never the home directory) and removed at the
// end:
//
//   <tmp>/equin-e2e-crumb-<random>/
//     Inner/a.txt c.txt   → the listing; a.txt dragged onto the parent's crumb
//
//  1. Over the parent's crumb the crumb lights up (the drop ring).
//  2. Dropped, it moves into the parent on disk and leaves the listing.
//  3. The current folder's own crumb (the leaf) takes no drop.
//  4. Screenshot of the lit crumb.
//
// Usage:
//   ./equin run plugins/apps/plugins/file-explorer/plugins/browser/e2e/breadcrumb-drop.ts \
//     [--out /tmp/breadcrumb-drop] [--headed]

import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { basename, join } from "node:path";
import type { Locator, Page } from "playwright";
import {
  arg,
  boot,
  onBeforeFinish,
  pathUrl,
  report,
  snap,
  withBrowser,
} from "@plugins/framework/plugins/tooling/plugins/e2e-harness/e2e";
import type { E2eScript } from "@plugins/framework/plugins/tooling/plugins/e2e-harness/core";

export const e2e = {
  kind: "test",
  target: "build",
  writes: true,
  run: "auto",
} satisfies E2eScript;

const out = arg("out") ?? join(tmpdir(), "breadcrumb-drop");

// Its real path: the listing's row ids are the paths the server reads, and
// the temp directory is reached through a link on macOS.
const root = realpathSync(mkdtempSync(join(tmpdir(), "equin-e2e-crumb-")));
const at = (...parts: string[]) => join(root, ...parts);
mkdirSync(at("Inner"), { recursive: true });
for (const name of ["a.txt", "c.txt"]) {
  writeFileSync(at("Inner", name), `${name}\n`);
}
onBeforeFinish(async () => rmSync(root, { recursive: true, force: true }));

const listingUrl = pathUrl(`/files/browse/${encodeURIComponent(at("Inner"))}`);

function row(page: Page, ...parts: string[]): Locator {
  return page.locator(`[data-tree-row][data-tree-id="${at(...parts)}"]`);
}

/** The path bar's ancestor crumb labelled `label`, as drawn. */
function crumb(page: Page, label: string): Locator {
  return page
    .locator("[data-crumb-index]:visible")
    .filter({ hasText: label })
    .first();
}

async function drag(
  page: Page,
  from: Locator,
  to: Locator,
  whileOver?: () => Promise<void>,
): Promise<void> {
  const src = await from.boundingBox();
  if (src === null) throw new Error("drag: the source is not on screen");
  await page.mouse.move(src.x + 40, src.y + src.height / 2);
  await page.mouse.down();
  await page.mouse.move(src.x + 60, src.y + src.height / 2 + 4, { steps: 4 });
  const dst = await to.boundingBox();
  if (dst === null) throw new Error("drag: the target is not on screen");
  await page.mouse.move(dst.x + dst.width / 2, dst.y + dst.height / 2, {
    steps: 8,
  });
  await page.waitForTimeout(200);
  if (whileOver) await whileOver();
  await page.mouse.up();
}

async function onDisk(check: () => boolean, ms = 5_000): Promise<boolean> {
  const until = Date.now() + ms;
  while (Date.now() < until) {
    if (check()) return true;
    await new Promise((res) => setTimeout(res, 100));
  }
  return check();
}

const r = report("file explorer: drop onto the path bar's crumbs");

await withBrowser(async (h) => {
  const { page } = await h.session({ viewport: { width: 1440, height: 900 } });
  await boot(page, listingUrl, { marker: "[data-tree-row]" });
  await row(page, "Inner", "a.txt").waitFor();

  const parent = crumb(page, basename(root));
  // No click first: a click opens the file beside the listing, and the
  // narrower header folds the ancestors away. An unselected row drags itself.

  let lit = false;
  await drag(page, row(page, "Inner", "a.txt"), parent, async () => {
    lit = await parent.evaluate((el) =>
      el.className.includes("outline-primary/40"),
    );
    await snap(page, out, "crumb-drop-highlight");
  });
  r.ok("over the parent's crumb, the crumb lights up", lit);
  r.ok(
    "a.txt moved into the parent on disk",
    await onDisk(
      () => existsSync(at("a.txt")) && !existsSync(at("Inner", "a.txt")),
    ),
  );
  r.ok(
    "the moved row left the listing",
    await row(page, "Inner", "a.txt")
      .waitFor({ state: "detached", timeout: 5_000 })
      .then(() => true)
      .catch((err: unknown) => {
        if (err instanceof Error && err.name === "TimeoutError") return false;
        throw err;
      }),
  );

  // The leaf is the folder the listing already is: no drop there.
  const leaf = page.locator("[data-breadcrumb-leaf]:visible").first();
  await drag(page, row(page, "Inner", "c.txt"), leaf);
  await page.waitForTimeout(500);
  r.ok(
    "the current folder's crumb takes no drop: c.txt stays",
    existsSync(at("Inner", "c.txt")),
  );

  await r.finish();
});
