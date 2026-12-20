// Opens a one-slide fixture deck (sample.pptx, beside this script) in the
// File Explorer's preview and asserts its Slides tab ends on the PDF frame —
// the whole path: the page hashes and uploads the deck, the machine converts
// it with LibreOffice confined, the PDF is served and framed. Installs
// LibreOffice first when it is missing (≈300 MB download, ≈800 MB on disk).
//
// Usage:
//   ./equin run plugins/primitives/plugins/file-viewer/plugins/office/e2e/slides-preview.ts \
//     [--out <dir>]
import { tmpdir } from "node:os";
import { join } from "node:path";
import { ensureDepViaCli } from "@plugins/infra/plugins/deps/deps";
import {
  arg,
  pathUrl,
  snap,
  withBrowser,
} from "@plugins/framework/plugins/tooling/plugins/e2e-harness/e2e";
import type { E2eScript } from "@plugins/framework/plugins/tooling/plugins/e2e-harness/core";
import { libreoffice } from "../deps";

export const e2e = {
  kind: "test",
  target: "build",
  // The conversion writes the host-wide PDF cache, not the deploy's data.
  writes: false,
  run: {
    manual: ["heavy"],
    why: "Installs LibreOffice (≈300 MB download) when it is missing, then runs a real conversion.",
  },
} satisfies E2eScript;

const out = arg("out", join(tmpdir(), "slides-preview"));
const deck = join(import.meta.dir, "sample.pptx");
const slash = deck.lastIndexOf("/");
// The explorer's route: the folder as one encoded segment, then the file's
// preview column.
const url = pathUrl(
  `/files/browse/${encodeURIComponent(deck.slice(0, slash))}/preview/${encodeURIComponent(deck.slice(slash + 1))}`,
);

await ensureDepViaCli(libreoffice, { stdio: "inherit", grant: null });

await withBrowser(async (h) => {
  const { page } = await h.session({ viewport: { width: 1400, height: 900 } });
  await page.goto(url);
  const frame = page.locator('iframe[title="sample.pptx"]');
  const failed = page.getByText(
    /could not read this file|took too long to convert|not available|needs LibreOffice|could not be installed/,
  );
  // A cold conversion is 5–30 s; LibreOffice's own bound is 5 minutes.
  await frame.or(failed).first().waitFor({ timeout: 120_000 });
  await snap(page, out, "slides");
  if (await failed.first().isVisible())
    throw new Error(
      `the Slides tab ended on: ${await failed.first().innerText()}`,
    );
  console.log("slides: the deck is shown as a PDF");
});
