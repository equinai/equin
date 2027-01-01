// The piano beside the staff, in Scroll and in Pages: each key is level with the
// notehead it plays, and its room before the lines goes with its switch (on a
// paper under 760px: a wider one keeps the room).
//
// Usage:
//   ./equin run plugins/apps/plugins/sonata/plugins/notation/plugins/side-piano/e2e/side-piano.ts \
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
  pianoPiece,
  setAids,
} from "@plugins/apps/plugins/sonata/plugins/notation/e2e";

export const e2e = {
  kind: "test",
  target: "build",
  writes: true,
  run: "auto",
} satisfies E2eScript;

const OUT = arg("out", "/tmp/sonata-side-piano");

await withBrowser(async (h) => {
  const { page } = await h.session({
    colorScheme: "dark",
    viewport: { width: 1120, height: 1000 },
  });
  const r = report("Side piano");
  const song = await importMusicXml(
    page,
    pianoPiece({
      title: `Side piano ${Date.now()}`,
      bars: 32,
      repeat: 4,
      sharps: 2,
    }),
  );
  onBeforeFinish(() => deleteSong(song));

  for (const layout of ["Scroll", "Pages"] as const) {
    await openSheet(page, song, layout);
    r.ok(
      `${layout}: one piano for every line`,
      (await page.locator(".sonata-sheet-side-piano").count()) ===
        (await page.locator("[data-sheet-line]").count()),
    );
    const notes = await noteBoxes(page, 0);
    let worst = 0;
    for (const note of notes.slice(0, 10)) {
      await page.mouse.move(note.x, note.y);
      await page.waitForTimeout(60);
      const key = await page
        .locator(
          '[data-sheet-line="0"] .sonata-sheet-side-piano [data-look="full"]',
        )
        .first()
        .boundingBox();
      // A black key stands on the edge above its line: half a step off.
      worst = Math.max(
        worst,
        key === null ? Infinity : Math.abs(key.y + key.height / 2 - note.y),
      );
    }
    await snap(page, OUT, layout);
    const space = await page
      .locator('[data-sheet-line="0"] .notehead')
      .first()
      .evaluate((n) => n.getBoundingClientRect().height);
    r.ok(
      `${layout}: a key is level with its note`,
      worst < space * 0.6,
      `${worst.toFixed(1)}px off at most, a notehead is ${space.toFixed(1)}px high`,
    );
    const left = (await noteBoxes(page, 0))[0]!.x;
    await setAids(page, { "Piano beside the staff": false });
    await page.waitForTimeout(1500);
    r.ok(
      `${layout}: without it the lines take its room`,
      (await page.locator(".sonata-sheet-side-piano").count()) === 0 &&
        (await noteBoxes(page, 0))[0]!.x < left,
    );
  }

  await r.finish();
});
