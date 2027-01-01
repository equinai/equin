// The printed sheet follows the music, on a piece written here whose first bars
// repeat: the band goes along the line, the sheet scrolls to the next one and
// back for the repeat, a click seeks, an A–B loop stays in its bars; in Pages
// the next page comes down over the lines already played, never over the one
// being played. Then the two places to set the layout agree, and a hidden track
// leaves the sheet.
//
// Usage:
//   ./equin run plugins/apps/plugins/sonata/plugins/notation/e2e/sheet-follow.ts \
//     [--out <prefix>] [--headed]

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
  deleteSong,
  importMusicXml,
  longestOff,
  openSection,
  pianoPiece,
  pickLayout,
  sheetReady,
  visits,
  watchSheet,
  wentBack,
} from "./internal/songs";

export const e2e = {
  kind: "test",
  target: "build",
  writes: true,
  run: "auto",
} satisfies E2eScript;

const OUT = arg("out", "/tmp/sonata-sheet-follow");
/** Where a line comes to rest: this far from the top, or this share of a low
 *  stage. And what it may be off by (px). */
const READING = { px: 70, share: 0.08 };
const SLACK = 4;
/** The longest a smooth scroll may keep the new line off the screen (ms). */
const SCROLL_MS = 800;

await withBrowser(async (h) => {
  const { page } = await h.session({
    colorScheme: "dark",
    viewport: { width: 1400, height: 900 },
  });
  const r = report("sheet music follows the music");
  const title = `Sheet follow ${Date.now()}`;
  const song = await importMusicXml(
    page,
    pianoPiece({ title, bars: 44, repeat: 8 }),
  );
  onBeforeFinish(() => deleteSong(song));

  await page.goto(pathUrl(`/sonata/song/${song};lens=notation`));
  await sheetReady(page);
  await pickLayout(page, "Scroll");
  r.ok(
    "the title is printed at the head",
    (await page.locator(".sonata-sheet-title").innerText()) === title,
  );
  const atRest = (await watchSheet(page, 300)).at(-1)!;
  r.ok(
    "the band is on the first notes before playing",
    atRest.line === 0 && atRest.scrollTop === 0,
    JSON.stringify(atRest),
  );

  // ── Scroll ────────────────────────────────────────────────────────────────
  const play = () =>
    page.getByRole("button", { name: "Play", exact: true }).click();
  const pause = () =>
    page.getByRole("button", { name: "Pause", exact: true }).click();
  await play();
  const scrolled = await watchSheet(page, 15_000);
  const lit = await page.evaluate(() =>
    [...document.querySelectorAll<SVGElement>(".note")].some(
      (n) => n.style.fill !== "",
    ),
  );
  await snap(page, OUT, "1-scroll");
  await pause();
  const lines = visits(scrolled);
  r.ok(
    "the music goes on to the next line, and back for the repeat",
    lines.length > 3 && lines[1] === 1 && lines.lastIndexOf(0) > 0,
    lines.join(" "),
  );
  const hidden = longestOff(scrolled);
  r.ok(
    "the line played is on screen, but for the scroll to it",
    hidden < SCROLL_MS,
    `${Math.round(hidden)} ms off`,
  );
  const rest = scrolled.at(-1)!;
  const reading = Math.min(READING.px, rest.stageHeight * READING.share);
  r.ok(
    "the line played comes to rest near the top",
    Math.abs(rest.top - reading) < SLACK && rest.scrollTop > 0,
    `${rest.top}px`,
  );
  r.ok("the notes sounding are coloured", lit);

  // ── Seek ──────────────────────────────────────────────────────────────────
  const clickLine = async (line: number, share: number) => {
    const box = await page
      .locator(`[data-sheet-line="${line}"] .notehead`)
      .first()
      .evaluate((n) => {
        const svg = n.closest("svg")!.getBoundingClientRect();
        return { x: svg.left, y: svg.top, w: svg.width, h: svg.height };
      });
    await page.mouse.click(box.x + box.w * share, box.y + box.h / 2);
    await page.waitForTimeout(400);
  };
  const bandX = () =>
    page
      .locator(".sonata-sheet-band")
      .evaluate((n) => n.getBoundingClientRect().x);
  await clickLine(rest.line!, 0.35);
  const early = await bandX();
  await clickLine(rest.line!, 0.8);
  const late = await bandX();
  r.ok("a click moves the playhead there", late > early + 200);

  // ── The reader's place is kept ────────────────────────────────────────────
  const top = () =>
    page.locator(".sonata-sheet-stage").evaluate((n) => n.scrollTop);
  const firstSeen = () =>
    page.evaluate(() => {
      const stage = document
        .querySelector(".sonata-sheet-stage")!
        .getBoundingClientRect();
      const line = [...document.querySelectorAll("[data-sheet-line]")].find(
        (n) => n.getBoundingClientRect().bottom > stage.top + 1,
      )!;
      const label = line.querySelector(".mNum")?.textContent?.trim();
      return {
        bar: Number(label),
        top: line.getBoundingClientRect().top - stage.top,
      };
    });
  await clickLine(rest.line!, 0.2);
  // With the wheel: the scroller's owner undoes a scroll nobody made.
  const wheel = async (by: number) => {
    await page.mouse.move(500, 500);
    await page.mouse.wheel(0, by);
    await page.waitForTimeout(400);
  };
  await wheel(900);
  const readAt = await top();
  const band = page.getByRole("switch", { name: "Band on the notes to play" });
  await band.click();
  await page.waitForTimeout(300);
  r.ok("switching an aid does not scroll the sheet", (await top()) === readAt);
  await band.click();
  const read = await firstSeen();
  await page.getByRole("button", { name: "More", exact: true }).first().click();
  await page.waitForTimeout(1500);
  await sheetReady(page);
  const reread = await firstSeen();
  r.ok(
    "larger notes keep the bars being read",
    Math.abs(reread.bar - read.bar) <= 3 && (await top()) !== 0,
    `bar ${read.bar} → ${reread.bar}`,
  );
  await page
    .getByRole("button", { name: "Fewer", exact: true })
    .first()
    .click();
  await page.waitForTimeout(1500);

  // ── Loop: a few bars of the first line ────────────────────────────────────
  await wheel(-20_000);
  await page.locator('[data-sheet-line="0"]').waitFor();
  await clickLine(0, 0.6);
  await page.keyboard.press("]");
  await clickLine(0, 0.3);
  await page.keyboard.press("[");
  await play();
  const looped = await watchSheet(page, 5000);
  await pause();
  r.ok(
    "an A–B loop goes round on its line",
    visits(looped).join() === "0" && wentBack(looped) >= 2,
    `lines ${visits(looped).join(" ")}, back ${wentBack(looped)} times`,
  );
  await page.keyboard.press("l");

  // ── Pages, chosen in the Sheet display section ────────────────────────────
  await pickLayout(page, "Pages");
  await clickLine(0, 0.2);
  await play();
  const paged = await watchSheet(page, 24_000);
  await snap(page, OUT, "2-pages");
  await pause();
  const coming = paged.filter((l) => l.down > 0 && !l.leaving);
  r.ok(
    "the next page comes down over the last line of a page",
    coming.length > 0,
    `${coming.length} frames`,
  );
  const covered = coming.filter((l) => l.down > l.top + SLACK);
  r.ok(
    "it never covers the line being played",
    covered.length === 0,
    JSON.stringify(covered[0] ?? null),
  );
  const pages = paged.map((l) => l.page).filter((p, i, a) => p !== a[i - 1]);
  r.ok("the page turns", pages.join(" ").startsWith("1 2"), pages.join(" "));
  r.ok(
    "the line played is on the open page",
    paged.every((l) => l.line !== null),
  );

  const next = page.getByRole("button", { name: "Next page", exact: true });
  const number = () =>
    page
      .locator('[data-page="open"]')
      .evaluate((n) => Number((n as HTMLElement).dataset.pageNumber));
  const before = await number();
  await page.mouse.move(500, 500);
  await next.click();
  r.ok("the pager opens the next page", (await number()) === before + 1);

  // ── A hidden track ────────────────────────────────────────────────────────
  const staves = () =>
    page
      .locator('[data-page="open"] [data-sheet-line] svg')
      .first()
      .evaluate((n) => n.getBoundingClientRect().height);
  const both = await staves();
  await openSection(page, "Tracks");
  const hide = page.getByRole("button", { name: "Hide track", exact: true });
  await hide.last().click();
  await page.waitForTimeout(1500);
  await sheetReady(page);
  r.ok("a hidden track leaves the sheet", (await staves()) < both * 0.75);
  await hide.first().click();
  await page.getByText("Every track is hidden.").waitFor({ timeout: 5000 });
  r.ok("with every track hidden the sheet says so", true);

  await r.finish();
});
