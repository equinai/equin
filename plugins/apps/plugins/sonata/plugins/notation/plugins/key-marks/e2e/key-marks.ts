// The two quiet marks, in Scroll and in Pages, on a piece in D major: the heads of
// the black keys' notes change colour and nothing else of them does, and the
// lines and spaces of F and C are tinted.
//
// Usage:
//   ./equin run plugins/apps/plugins/sonata/plugins/notation/plugins/key-marks/e2e/key-marks.ts \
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

const OUT = arg("out", "/tmp/sonata-key-marks");

await withBrowser(async (h) => {
  const { page } = await h.session({
    colorScheme: "dark",
    viewport: { width: 1400, height: 1000 },
  });
  const r = report("Key marks");
  const song = await importMusicXml(
    page,
    pianoPiece({
      title: `Key marks ${Date.now()}`,
      bars: 32,
      repeat: 4,
      sharps: 2,
    }),
  );
  onBeforeFinish(() => deleteSong(song));

  const marked = () =>
    page
      .locator('[data-sheet-line="0"]')
      .first()
      .evaluate((line) => {
        const notes = [...line.querySelectorAll<SVGElement>(".note")];
        const heads = notes.filter(
          (n) => n.querySelector<SVGElement>(".notehead")!.style.fill !== "",
        );
        return {
          notes: notes.length,
          heads: heads.length,
          whole: notes.filter((n) => n.style.fill !== "").length,
        };
      });
  const tint = page.locator('[data-sheet-line="0"] [data-sheet-tint]').first();
  for (const layout of ["Scroll", "Pages"] as const) {
    await openSheet(page, song, layout);
    // Either of them colours the notes being played, those at the start too.
    await setAids(page, {
      "Band on the notes to play": false,
      "Keyboard under each line": false,
    });
    await page.mouse.move(5, 5);
    r.ok(`${layout}: no mark at first`, (await marked()).heads === 0);
    await setAids(page, {
      "Mark black keys": true,
      "Tint the key signature’s lines": true,
    });
    await page.mouse.move(5, 5);
    await page.waitForTimeout(300);
    const on = await marked();
    r.ok(
      `${layout}: the heads on black keys are marked, two letters of seven`,
      on.heads > on.notes * 0.15 &&
        on.heads < on.notes * 0.45 &&
        on.whole === 0,
      JSON.stringify(on),
    );
    const rows = Number(await tint.getAttribute("data-sheet-tint"));
    r.ok(
      `${layout}: the lines and spaces of F and C are tinted on both staves`,
      rows >= 4 && rows <= 8,
      `${rows} rows`,
    );
    await snap(page, OUT, layout);
    await setAids(page, {
      "Mark black keys": false,
      "Tint the key signature’s lines": false,
    });
    r.ok(
      `${layout}: and go with their switches`,
      (await marked()).heads === 0 && (await tint.count()) === 0,
    );
  }

  await r.finish();
});
