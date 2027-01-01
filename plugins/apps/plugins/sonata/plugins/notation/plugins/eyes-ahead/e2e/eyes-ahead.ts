// Eyes ahead, in Scroll and in Pages: nothing is hidden before the song is begun,
// then the music up to a few notes past the playhead, more of it with more notes
// or whole bars. Pointing at it uncovers it while paused, never while playing.
// Going back for a repeat uncovers what is played again.
//
// Usage:
//   ./equin run plugins/apps/plugins/sonata/plugins/notation/plugins/eyes-ahead/e2e/eyes-ahead.ts \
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

const OUT = arg("out", "/tmp/sonata-eyes-ahead");

await withBrowser(async (h) => {
  const { page } = await h.session({
    colorScheme: "dark",
    viewport: { width: 1400, height: 1000 },
  });
  const r = report("Eyes ahead");
  const song = await importMusicXml(
    page,
    pianoPiece({
      title: `Eyes ahead ${Date.now()}`,
      bars: 32,
      repeat: 2,
      sharps: 0,
    }),
  );
  onBeforeFinish(() => deleteSong(song));

  for (const layout of ["Scroll", "Pages"] as const) {
    await openSheet(page, song, layout);
    await setAids(page, { "Eyes ahead": true });
    const slider = page.getByRole("slider", { name: "Notes hidden ahead" });
    await slider.waitFor();
    const readers = (name: string) =>
      page.getByRole("button", { name, exact: true }).click();
    await readers("Amateur");
    await page.getByRole("radio", { name: "Note", exact: true }).click();
    await page.getByRole("radio", { name: "Staff", exact: true }).click();
    const cover = page
      .locator('[data-sheet-line="0"] [data-sheet-cover]')
      .first();
    const width = async () => {
      await page.waitForTimeout(500);
      return Number(await cover.getAttribute("data-sheet-cover"));
    };
    r.ok(`${layout}: nothing is hidden before playing`, (await width()) === 0);

    const notes = await noteBoxes(page, 0);
    const at = notes[Math.floor(notes.length * 0.3)]!;
    await page.mouse.click(at.x, at.y);
    await page.mouse.move(5, 5);
    const two = await width();
    const edge = await cover
      .locator("rect[data-takes-pointer]")
      .first()
      .evaluate((n) => n.getBoundingClientRect().right);
    const hidden = notes.filter((n) => n.x > at.x + 3 && n.x < edge);
    const moments = new Set(hidden.map((n) => Math.round(n.x / 6))).size;
    r.ok(
      `${layout}: two notes past the one played are hidden`,
      two > 0 && moments >= 2 && moments <= 3,
      `${moments} moments in ${hidden.length} notes`,
    );
    await snap(page, OUT, `${layout}-staff`);
    await readers("Expert");
    const seven = await width();
    r.ok(`${layout}: more notes hide more`, seven > two, `${two} → ${seven}`);
    await readers("Amateur");
    await page.getByRole("radio", { name: "Whole bar", exact: true }).click();
    const bar = await width();
    r.ok(`${layout}: a whole bar hides more`, bar > two, `${two} → ${bar}`);
    for (const look of ["Ghost", "Card", "Staff"]) {
      await page.getByRole("radio", { name: look, exact: true }).click();
      await page.waitForTimeout(400);
      await snap(page, OUT, `${layout}-${look.toLowerCase()}`);
    }
    await page.getByRole("radio", { name: "Note", exact: true }).click();
    await page.waitForTimeout(400);

    const opacity = async () => {
      await page.waitForTimeout(400);
      return cover.evaluate((n) => Number(getComputedStyle(n).opacity));
    };
    await page.mouse.move(notes[2]!.x, notes[2]!.y);
    r.ok(`${layout}: pointing at it uncovers it`, (await opacity()) === 0);
    await playButton(page).click();
    await page.mouse.move(notes[2]!.x + 2, notes[2]!.y);
    await page.waitForTimeout(300);
    const line = playedLine(page);
    const box = (await line.boundingBox())!;
    await page.mouse.move(box.x + box.width * 0.9, box.y + 60);
    await page.waitForTimeout(300);
    r.ok(
      `${layout}: while playing nothing is given away`,
      (await opacity()) === 1 &&
        (await page.locator("[data-sheet-tip]").count()) === 0,
    );
    await pauseButton(page).click();

    // The first bars are played twice: from their last notes on, the first ones
    // are to come again.
    const bars = await page
      .locator('[data-sheet-line="0"] .measure')
      .evaluateAll((all) =>
        all.map((m) => m.querySelector(".notehead")!.getBoundingClientRect().x),
      );
    r.ok(`${layout}: the repeat ends on the first line`, bars.length > 2);
    {
      const last = notes.filter((n) => n.x < bars[2]! - 2).at(-1)!;
      await page.mouse.click(last.x, last.y);
      await page.mouse.move(5, 5);
      const far = await width();
      await playButton(page).click();
      await page.waitForTimeout(700);
      await pauseButton(page).click();
      const back = await width();
      r.ok(
        `${layout}: a repeat uncovers what is played again`,
        back < far,
        `${far} → ${back}`,
      );
    }
    await setAids(page, { "Eyes ahead": false });
    r.ok(
      `${layout}: its settings leave with it`,
      (await slider.count()) === 0 && (await cover.count()) === 0,
    );
  }

  await r.finish();
});
