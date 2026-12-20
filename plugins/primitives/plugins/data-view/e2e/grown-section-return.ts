/**
 * A grouped live list returned to shows the rows the reader left — for a
 * section they had paged past its first page as for any other.
 *
 * A server-sectioned list (a live source grouped by a groupable column) reads
 * each section on its own, a page at a time. How far a section had grown is
 * kept with the place (`data-view.sections-read`), beside the scroller's
 * offset: mounted again, the section holds that room from its first render
 * and grows back to it. Before, a grown section restarted at its first page,
 * so the same offset was restored over a shorter list and showed rows further
 * on (task-1797771756-5ceb38: Jukebox's All songs, 70345 px left, 66527 px
 * back, the first row on screen another one).
 *
 * The run scrolls down a step at a time (so the sections on the way are read
 * and the long ones page), then returns twice and checks each time that the
 * list is no shorter than it was and the row that was first on screen is where
 * it was:
 *
 *  1. a reload (the scroller mounts again in a new document);
 *  2. with `--leave <css>`: an in-app leave — a click on that element, which
 *     must unmount the list — and the browser's Back.
 *
 * Read-only: it seeds nothing. Needs a grouped list with a section longer
 * than one page above `--by`.
 *
 *   ./equin run plugins/primitives/plugins/data-view/e2e/grown-section-return.ts \
 *     --path /jukebox/songs [--by 16000] [--leave '<css of an in-app link elsewhere>']
 */
import type { Page } from "playwright";
import {
  arg,
  numArg,
  report,
  requirePage,
  withBrowser,
} from "@plugins/framework/plugins/tooling/plugins/e2e-harness/e2e";
import type { E2eScript } from "@plugins/framework/plugins/tooling/plugins/e2e-harness/core";

export const e2e = {
  kind: "test",
  target: "build",
  writes: false,
  run: {
    manual: ["arguments"],
    why: "Needs --path to a grouped live list with a section longer than one page.",
  },
} satisfies E2eScript;

const PAGE = requirePage(
  "grown-section-return.ts --path <route> [--by <px>] [--leave <css>]",
);
const by = numArg("by", 16000);
const leave = arg("leave");
/** A group header of the list (data-view's `dv.group-chevron` part). */
const GROUP = '[data-part="dv.group-chevron"]';

interface Place {
  /** The scroller's keep key: the same after a remount. */
  key: string;
  scrollTop: number;
  /** The list's whole height. */
  height: number;
  /** The first row fully on screen, and its top in the viewport. */
  row: string;
  rowTop: number;
  groups: number;
  /** Each drawn group header's label and its top in the list, in order. */
  groupTops: [string, number][];
  /** Page placeholders drawn (a read still landing). */
  placeholders: number;
}

/** The list's scroller: the kept one drawing rows with the most to scroll. */
async function place(page: Page, key?: string): Promise<Place | null> {
  return page.evaluate(
    ({ groupMark, key }) => {
      const scrollers = [
        ...document.querySelectorAll<HTMLElement>(
          "[data-scroller][data-scroll-kept]",
        ),
      ].filter(
        (el) =>
          el.querySelector("[data-row-key]") !== null &&
          (key === undefined || el.getAttribute("data-scroll-kept") === key),
      );
      const sc = scrollers.sort(
        (a, b) =>
          b.scrollHeight - b.clientHeight - (a.scrollHeight - a.clientHeight),
      )[0];
      if (!sc) return null;
      const top = sc.getBoundingClientRect().top;
      const row = [
        ...sc.querySelectorAll<HTMLElement>(
          "[data-row-key]:not([data-page-placeholder])",
        ),
      ].find((r) => r.getBoundingClientRect().top >= top + 60);
      if (!row) return null;
      return {
        key: sc.getAttribute("data-scroll-kept")!,
        scrollTop: sc.scrollTop,
        height: sc.scrollHeight,
        row: row.getAttribute("data-row-key")!,
        rowTop: row.getBoundingClientRect().top,
        groups: sc.querySelectorAll(groupMark).length,
        groupTops: [...sc.querySelectorAll<HTMLElement>(groupMark)].map(
          (g): [string, number] => {
            const header = g.closest("button") ?? g.parentElement ?? g;
            return [
              (header.textContent ?? "").trim().slice(0, 24),
              Math.round(g.getBoundingClientRect().top - top + sc.scrollTop),
            ];
          },
        ),
        placeholders: sc.querySelectorAll("[data-page-placeholder]").length,
      };
    },
    { groupMark: GROUP, key },
  );
}

/** The place once it holds still (same offset and height twice, nothing landing on screen). */
async function settledPlace(page: Page, key?: string): Promise<Place> {
  let prev: Place | null = null;
  for (let i = 0; i < 40; i++) {
    await page.waitForTimeout(500);
    const now = await place(page, key);
    if (
      now !== null &&
      prev !== null &&
      now.scrollTop === prev.scrollTop &&
      now.height === prev.height &&
      now.row === prev.row
    ) {
      return now;
    }
    prev = now;
  }
  if (prev === null) throw new Error("the list never drew a row on screen");
  return prev;
}

const fmt = (n: number) => (Math.round(n * 10) / 10).toString();

const r = report("data-view — a grouped list returned to shows the rows left");

await withBrowser(async (h) => {
  const { page } = await h.session({ viewport: { width: 1280, height: 800 } });
  await page.goto(PAGE);
  await page
    .locator("[data-row-key]")
    .first()
    .waitFor({ state: "attached", timeout: 60_000 });
  await page.waitForTimeout(3000);

  // Down a step at a time: every section on the way is sighted (read), and
  // one longer than a page pages as its end comes by.
  const box = page.viewportSize()!;
  await page.mouse.move(box.width / 2, box.height / 2);
  for (let moved = 0; moved < by; moved += 600) {
    await page.mouse.wheel(0, Math.min(600, by - moved));
    await page.waitForTimeout(250);
  }
  // Past the keep's save debounce, and the last page landing.
  const left = await settledPlace(page);
  r.ok(
    "the list is grouped and scrolled",
    left.groups > 0 && left.scrollTop > 200,
    `${left.groups} group headers drawn, scrollTop ${fmt(left.scrollTop)}, list ${fmt(left.height)} px`,
  );

  const returned = async (label: string) => {
    const back = await settledPlace(page, left.key);
    r.ok(
      `${label}: the scroller is at the saved offset`,
      Math.abs(back.scrollTop - left.scrollTop) <= 1,
      `${fmt(left.scrollTop)} left, ${fmt(back.scrollTop)} back`,
    );
    r.ok(
      // Longer is fine: a section BELOW the reader whose end is near the
      // screen may page once more on a mount (its footer sighted afresh).
      `${label}: the list is no shorter than it was (every section grown as far)`,
      back.height >= left.height - 4,
      `${fmt(left.height)} px left, ${fmt(back.height)} px back; group tops left ${JSON.stringify(left.groupTops)}, back ${JSON.stringify(back.groupTops)}`,
    );
    r.ok(
      `${label}: the row that was first on screen is where it was`,
      back.row === left.row && Math.abs(back.rowTop - left.rowTop) <= 2,
      `left ${left.row} at ${fmt(left.rowTop)}, back ${back.row} at ${fmt(back.rowTop)}`,
    );
  };

  // 1. A reload.
  await page.reload();
  await page
    .locator("[data-row-key]")
    .first()
    .waitFor({ state: "attached", timeout: 60_000 });
  await returned("1. reload");

  // 2. An in-app leave, then the browser's Back.
  if (leave !== undefined) {
    await page.locator(leave).first().click();
    await page.waitForTimeout(2500);
    const gone = await page.evaluate(
      (key) =>
        ![...document.querySelectorAll("[data-scroll-kept]")].some(
          (el) => el.getAttribute("data-scroll-kept") === key,
        ),
      left.key,
    );
    r.ok("2. in-app: the list unmounted while away", gone);
    await page.goBack();
    await returned("2. in-app leave, browser Back");
  }

  await page.close();
});

await r.finish();
