// The pointer swept over the sheet, in Scroll and in Pages, on a piece in D major:
// from side to side at one height every moment answers in turn with the notes of
// both hands, the words stay above the line, and no step takes long. Then the
// note, line or space at the pointer's height, the key signature, each switch
// alone, and nothing while the music is not pointed at.
//
// Usage:
//   ./equin run plugins/apps/plugins/sonata/plugins/notation/plugins/hover/e2e/hover-sweep.ts \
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

const OUT = arg("out", "/tmp/sonata-hover-sweep");

await withBrowser(async (h) => {
  const { page } = await h.session({
    colorScheme: "dark",
    viewport: { width: 1400, height: 1000 },
  });
  const r = report("Hover sweep");
  const song = await importMusicXml(
    page,
    pianoPiece({
      title: `Hover sweep ${Date.now()}`,
      bars: 32,
      repeat: 4,
      sharps: 2,
    }),
  );
  onBeforeFinish(() => deleteSong(song));

  const tip = page.locator("[data-sheet-tip]");
  const coloured = (line: number) =>
    page
      .locator(`[data-sheet-line="${line}"]`)
      .first()
      .evaluate((el) =>
        [...el.querySelectorAll<SVGElement>(".note")]
          .filter((n) => n.style.fill !== "")
          .map((n) => n.id),
      );
  const words = async () =>
    (await tip.count()) === 0
      ? ""
      : (await tip.innerText()).replace(/\s+/g, " ").trim();

  for (const layout of ["Scroll", "Pages"] as const) {
    await openSheet(page, song, layout);
    // Either of them colours the notes being played, those at the start too.
    await setAids(page, {
      "Band on the notes to play": false,
      "Keyboard under each line": false,
    });
    const notes = await noteBoxes(page, 0);
    const line = (await page
      .locator('[data-sheet-line="0"] .sonata-sheet-line')
      .first()
      .boundingBox())!;

    // ── From side to side, between the staves ───────────────────────────────
    const middle = line.y + line.height / 2;
    const from = notes[0]!.x;
    const to = notes.at(-1)!.x;
    await page.evaluate(() => {
      const seen = ((window as unknown as { long: number[] }).long = []);
      new PerformanceObserver((list) =>
        seen.push(...(list.getEntries().map((e) => e.duration) as never[])),
      ).observe({ type: "longtask" });
    });
    const groups: string[] = [];
    let silent = 0;
    let over = 0;
    let left = -Infinity;
    let wentBack = 0;
    for (let x = from; x <= to; x += 5) {
      await page.mouse.move(x, middle);
      const ids = await coloured(0);
      if (ids.length === 0) silent++;
      const key = ids.join(" ");
      if (key !== groups.at(-1)) {
        groups.push(key);
        const first = Math.min(
          ...notes.filter((n) => ids.includes(n.id)).map((n) => n.x),
        );
        if (first < left) wentBack++;
        left = first;
      }
      const box = await tip.boundingBox();
      const heads = notes.filter((n) => ids.includes(n.id));
      if (
        box &&
        heads.some((n) => box.y + box.height > n.y - 4 && box.y < n.y + 4)
      )
        over++;
    }
    const moments = new Set(notes.map((n) => Math.round(n.x / 8))).size;
    r.ok(
      `${layout}: every moment of the line answers, in order`,
      silent === 0 && wentBack === 0 && groups.length >= moments * 0.9,
      `${groups.length} answers for about ${moments} moments, ${silent} silent, ${wentBack} back`,
    );
    r.ok(
      `${layout}: both hands light together`,
      groups.some((g) => g.split(" ").length >= 2),
    );
    r.ok(
      `${layout}: the words never cover the notes meant`,
      over === 0,
      `${over}`,
    );
    const long = await page.evaluate(
      () => (window as unknown as { long: number[] }).long,
    );
    r.ok(
      `${layout}: no step of the sweep holds the page`,
      Math.max(0, ...long) < 100,
      `longest task ${Math.round(Math.max(0, ...long))} ms`,
    );

    // ── At a note's height ──────────────────────────────────────────────────
    const below = notes.find((n) =>
      notes.some(
        (o) => o.id !== n.id && Math.abs(o.x - n.x) < 4 && o.y < n.y - 30,
      ),
    )!;
    await page.mouse.move(below.x, below.y);
    await page.waitForTimeout(150);
    const fills = await page.evaluate(
      (id) => document.getElementById(id)!.style.fill,
      below.id,
    );
    r.ok(
      `${layout}: the note at the pointer has its full colour`,
      fills !== "" && !fills.includes("mix"),
      fills,
    );
    await snap(page, OUT, `${layout}-note`);
    r.note(`${layout}: ${await words()}`);
    await page.mouse.move(below.x, below.y + 5);
    await page.waitForTimeout(150);
    r.ok(
      `${layout}: beside the notes, the line or the space is named`,
      /\b(line|space)\b/.test(await words()) &&
        (await page.locator("[data-sheet-spot]").count()) === 1,
      await words(),
    );
    await snap(page, OUT, `${layout}-space`);

    // ── The key signature, on every line ────────────────────────────────────
    const sign = await page
      .locator('[data-sheet-line="0"] .keySig use')
      .first()
      .boundingBox();
    await page.mouse.move(
      sign!.x + sign!.width / 2,
      sign!.y + sign!.height / 2,
    );
    await page.waitForTimeout(200);
    r.ok(
      `${layout}: the key signature is explained`,
      (await words()).endsWith("F♯ C♯ D major / B minor, 2 sharps"),
      await words(),
    );
    r.ok(
      `${layout}: its notes stand out on the other lines too`,
      (await coloured(1)).length > 0,
    );
    await snap(page, OUT, `${layout}-signature`);
    const bass = await page
      .locator('[data-sheet-line="0"] .keySig')
      .last()
      .locator("use")
      .first()
      .boundingBox();
    await page.mouse.move(bass!.x + 2, bass!.y + bass!.height / 2);
    await page.waitForTimeout(200);
    const box = await tip.boundingBox();
    r.ok(
      `${layout}: the bass signature is explained above the line too`,
      box !== null && box.y + box.height < sign!.y,
      JSON.stringify(box),
    );
    if (layout === "Pages") {
      // The pager is over the page: its button is pressed without the pointer.
      await page
        .getByRole("button", { name: "Next page", exact: true })
        .evaluate((b) => (b as HTMLElement).click());
      await page.waitForTimeout(900);
      r.ok(
        "Pages: a page turned takes the reading away",
        (await tip.count()) === 0 &&
          !(await page
            .locator('[data-page="open"] .note')
            .evaluateAll((all) =>
              (all as unknown as SVGElement[]).some(
                (n) => n.style.opacity !== "",
              ),
            )),
      );
      await page
        .getByRole("button", { name: "Previous page", exact: true })
        .evaluate((b) => (b as HTMLElement).click());
      await page.waitForTimeout(900);
    }

    // ── Each switch alone ───────────────────────────────────────────────────
    await setAids(page, {
      "Show notes played together": false,
      "Key signature’s notes": false,
    });
    await page.mouse.move(below.x, below.y);
    await page.waitForTimeout(150);
    r.ok(
      `${layout}: naming alone lights the one note`,
      (await coloured(0)).join() === below.id,
      await words(),
    );
    await setAids(page, { "Name notes, lines and spaces": false });
    await page.mouse.move(below.x, below.y);
    await page.waitForTimeout(150);
    r.ok(
      `${layout}: with all three off nothing answers`,
      (await coloured(0)).length === 0 && (await tip.count()) === 0,
    );
    await setAids(page, {
      "Show notes played together": true,
      "Key signature’s notes": true,
      "Name notes, lines and spaces": true,
    });
    await page.mouse.move(below.x, below.y);
    await page.waitForTimeout(100);
    const was = await tip.count();
    await page.mouse.move(5, 5);
    await page.waitForTimeout(100);
    r.ok(
      `${layout}: it goes with the pointer`,
      was === 1 && (await tip.count()) === 0,
    );
  }

  await r.finish();
});
