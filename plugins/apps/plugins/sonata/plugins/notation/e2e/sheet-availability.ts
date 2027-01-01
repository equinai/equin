// Only a song with printed notation offers the sheet: a chord grid has no
// Notation button, and a link to it that names the sheet opens the default
// lens. The pick is kept: the next MusicXML song shows the sheet again, and
// while any of them loads the lens never jumps to another. The Sheet display
// section is there with the sheet only.
//
// Usage:
//   ./equin run plugins/apps/plugins/sonata/plugins/notation/e2e/sheet-availability.ts \
//     [--unprinted <songId>] [--out <prefix>] [--headed]
//
// --unprinted: another song without notation (a MIDI file, a tab) to check too.

import {
  arg,
  onBeforeFinish,
  pathUrl,
  report,
  snap,
  withBrowser,
} from "@plugins/framework/plugins/tooling/plugins/e2e-harness/e2e";
import type { E2eScript } from "@plugins/framework/plugins/tooling/plugins/e2e-harness/core";
import {
  createChordGrid,
  deleteSong,
  importMusicXml,
  pianoPiece,
  pickLayout,
  sectionHeader,
  sheetReady,
} from "./internal/songs";

export const e2e = {
  kind: "test",
  target: "build",
  writes: true,
  run: "auto",
} satisfies E2eScript;

const OUT = arg("out", "/tmp/sonata-sheet-availability");

await withBrowser(async (h) => {
  const { page } = await h.session({
    colorScheme: "dark",
    // Wide enough that the header keeps the display picker out of its overflow.
    viewport: { width: 1920, height: 1000 },
  });
  const r = report("who is offered the sheet");
  const stamp = Date.now();
  const printedTitle = `Sheet printed ${stamp}`;
  const gridTitle = `Sheet grid ${stamp}`;
  const printed = await importMusicXml(
    page,
    pianoPiece({ title: printedTitle, bars: 12, repeat: 4 }),
  );
  onBeforeFinish(() => deleteSong(printed));
  const grid = await createChordGrid(page, gridTitle);
  onBeforeFinish(() => deleteSong(grid));

  const lens = (name: string) =>
    page.getByRole("radio", { name, exact: true }).first();
  const on = async (name: string) =>
    (await lens(name).count()) > 0 &&
    (await lens(name).getAttribute("aria-checked")) === "true";
  const sheets = () => page.locator("[data-sheet]").count();
  const section = () => sectionHeader(page, "Sheet display").count();

  const others = [grid, arg("unprinted")].filter((s) => s !== undefined);
  for (const song of others) {
    await page.goto(pathUrl(`/sonata/song/${song};lens=notation`));
    await lens("Piano roll").waitFor({ timeout: 60_000 });
    await page.waitForTimeout(1500);
    r.ok(`${song}: no Notation button`, (await lens("Notation").count()) === 0);
    r.ok(
      `${song}: a link to its sheet opens the default lens`,
      (await on("Piano roll")) && (await sheets()) === 0,
    );
    r.ok(`${song}: no Sheet display section`, (await section()) === 0);
  }
  await snap(page, OUT, "1-unprinted");

  // The lens on screen on every frame, by what the picker and the stage say.
  await page.addInitScript(() => {
    const seen: string[] = [];
    (window as unknown as { __lenses: string[] }).__lenses = seen;
    const tick = () => {
      const picked = [...document.querySelectorAll('[role="radio"]')].find(
        (n) =>
          n.getAttribute("aria-checked") === "true" &&
          /Notation|Piano roll|Songsheet|Chord grid/.test(
            n.getAttribute("aria-label") ?? n.textContent ?? "",
          ),
      );
      const name =
        picked?.getAttribute("aria-label") ?? picked?.textContent ?? null;
      if (name !== null && seen.at(-1) !== name) seen.push(name);
      requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
  });
  const lenses = () =>
    page.evaluate(() => (window as unknown as { __lenses: string[] }).__lenses);
  await page.goto(pathUrl(`/sonata/song/${printed};lens=notation`));
  await sheetReady(page);
  r.ok("a MusicXML song offers the sheet", await on("Notation"));
  r.ok(
    "the lens does not jump while the song loads",
    (await lenses()).join() === "Notation",
    (await lenses()).join(" → "),
  );
  r.ok("its Sheet display section is there", (await section()) === 1);
  await snap(page, OUT, "2-printed");

  // Both places to choose the layout.
  await pickLayout(page, "Scroll");
  const pagesInSection = page
    .getByRole("radio", { name: "Pages", exact: true })
    .first();
  // The lens on screen opens its own view options.
  await lens("Notation").click();
  await page.locator(".cp-row", { hasText: "Pages" }).first().click();
  await page
    .locator('[data-sheet-layout="pages"]')
    .waitFor({ timeout: 10_000 });
  await snap(page, OUT, "3-both");
  r.ok(
    "the View popover and the section choose the same layout",
    (await pagesInSection.getAttribute("aria-checked")) === "true",
  );
  await page.keyboard.press("Escape");
  await pickLayout(page, "Scroll");

  // Printed → not printed → printed, as a person goes. A lens picked by hand is
  // kept for the next songs; one a link names is that song's only.
  await page.goto(pathUrl(`/sonata/song/${printed}`));
  await lens("Notation").click();
  await sheetReady(page);
  const open = async (title: string) => {
    await page.getByRole("button", { name: "Back to Library" }).first().click();
    // The library draws only the songs near the screen.
    await page.getByPlaceholder("Search…").first().fill(title);
    await page.getByText(title, { exact: true }).first().click();
  };
  await open(gridTitle);
  await page.waitForURL((u) => u.pathname.includes(grid));
  await lens("Piano roll").waitFor({ timeout: 30_000 });
  await page.waitForTimeout(1500);
  r.ok(
    "switching to a song without one shows the default lens",
    (await on("Piano roll")) && (await lens("Notation").count()) === 0,
  );
  await open(printedTitle);
  await page.waitForURL((u) => u.pathname.includes(printed));
  await sheetReady(page);
  r.ok("switching back shows the sheet again", await on("Notation"));

  await r.finish();
});
