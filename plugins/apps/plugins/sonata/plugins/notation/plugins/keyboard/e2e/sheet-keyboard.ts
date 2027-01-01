// The keyboard under each line, in Scroll and in Pages: bright under the line
// being played only, lit while playing by the keys of the notes sounding, all 88
// on request, and the notes falling onto it, which cannot be there without it.
//
// Usage:
//   ./equin run plugins/apps/plugins/sonata/plugins/notation/plugins/keyboard/e2e/sheet-keyboard.ts \
//     [--out <prefix>] [--headed]

import {
  arg,
  onBeforeFinish,
  report,
  snap,
  withBrowser,
} from "@plugins/framework/plugins/tooling/plugins/e2e-harness/e2e";
import type { E2eScript } from "@plugins/framework/plugins/tooling/plugins/e2e-harness/core";
import {
  aidSwitch,
  deleteSong,
  importMusicXml,
  noteBoxes,
  openSheet,
  pauseButton,
  pianoPiece,
  playButton,
  playedLine,
  setAids,
} from "@plugins/apps/plugins/sonata/plugins/notation/e2e";

export const e2e = {
  kind: "test",
  target: "build",
  writes: true,
  run: "auto",
} satisfies E2eScript;

const OUT = arg("out", "/tmp/sonata-sheet-keyboard");

await withBrowser(async (h) => {
  const { page } = await h.session({
    colorScheme: "dark",
    viewport: { width: 1400, height: 1000 },
  });
  const r = report("Sheet keyboard");
  const song = await importMusicXml(
    page,
    pianoPiece({
      title: `Sheet keyboard ${Date.now()}`,
      bars: 32,
      repeat: 4,
      sharps: 2,
    }),
  );
  onBeforeFinish(() => deleteSong(song));

  const keyboards = page.locator("[data-sheet-keyboard]");
  const bright = page.locator("[data-sheet-keyboard][data-bright]");
  for (const layout of ["Scroll", "Pages"] as const) {
    await openSheet(page, song, layout);
    const shown = await page.locator("[data-sheet-line]").count();
    r.ok(
      `${layout}: a keyboard under every line, one of them bright`,
      (await keyboards.count()) === shown &&
        shown > 1 &&
        (await bright.count()) === 1,
      `${await keyboards.count()} of ${shown}`,
    );
    r.ok(
      `${layout}: the bright one is the line played`,
      (await playedLine(page)
        .locator("[data-sheet-keyboard][data-bright]")
        .count()) === 1,
    );

    await setAids(page, { "Falling notes": true });
    const falling = playedLine(page).locator("[data-sheet-falling] > g");
    const before = await falling.getAttribute("transform");
    const drawn = await falling.locator("rect").count();
    await playButton(page).click();
    await page.waitForTimeout(1200);
    const lit = await bright
      .first()
      .locator("[data-key-lit]")
      .evaluateAll((keys) => keys.map((k) => k.getAttribute("data-key-lit")));
    await snap(page, OUT, `${layout}-playing`);
    const after = await falling.getAttribute("transform");
    await pauseButton(page).click();
    r.ok(
      `${layout}: the keys of the notes sounding are lit`,
      lit.length >= 1 && lit.length <= 3,
      lit.join(" "),
    );
    r.ok(
      `${layout}: notes fall onto the keys`,
      drawn > 0 && before !== after,
      `${drawn} notes, ${before} → ${after}`,
    );

    const texts = () =>
      keyboards.first().locator("text:not([data-lit])").count();
    await page.getByRole("radio", { name: "All 88", exact: true }).click();
    await page.waitForTimeout(300);
    const all = await texts();
    await page.getByRole("radio", { name: "This piece", exact: true }).click();
    await page.waitForTimeout(300);
    const piece = await texts();
    r.ok(
      `${layout}: all 88 keys, or the piece's`,
      all >= 7 && piece < all,
      `${all} and ${piece} octaves`,
    );

    await setAids(page, { "Keyboard under each line": false });
    r.ok(
      `${layout}: without the keyboard no notes fall`,
      (await keyboards.count()) === 0 &&
        (await page.locator("[data-sheet-falling]").count()) === 0,
    );
    await setAids(page, { "Falling notes": true });
    r.ok(
      `${layout}: turning the falling notes on brings it back`,
      (await aidSwitch(page, "Keyboard under each line").getAttribute(
        "aria-checked",
      )) === "true" && (await keyboards.count()) > 0,
    );
    await setAids(page, { "Falling notes": false });
  }

  // ── The player's own keyboard layout ──────────────────────────────────────
  const options = page.getByRole("radio", { name: /^Notation/ }).first();
  const layoutOf = () => keyboards.first().getAttribute("data-sheet-keyboard");
  await options.click();
  await page.getByRole("radio", { name: /^Jankó/ }).click();
  await page.waitForTimeout(400);
  await page.keyboard.press("Escape");
  const janko = await layoutOf();
  const note = (await noteBoxes(page, 0))[3]!;
  await page.mouse.move(note.x, note.y);
  await page.waitForTimeout(200);
  const lit = await keyboards.first().locator('[data-look="full"]').count();
  await snap(page, OUT, "janko");
  await options.click();
  await page.getByRole("radio", { name: "Piano", exact: true }).click();
  await page.waitForTimeout(400);
  r.ok(
    "the keys are the player's: Jankó has each pitch on several rows",
    janko === "janko" && lit >= 2 && (await layoutOf()) === "piano",
    `${janko}, ${lit} pads lit`,
  );

  await r.finish();
});
