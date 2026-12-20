/**
 * The Library opens where the reader left it when they come back from a song,
 * in the same document (no reload):
 *
 *  1. scroll the Library down, open a song from a row on screen, press the
 *     player's "Back to Library": every painted frame that draws the Library
 *     is at the saved offset (never at the top first), and the row that was
 *     first on screen is where it was;
 *  2. the same with the browser's Back button;
 *  3. the reader's scroll after the return is theirs: it moves, and is what
 *     the next return restores.
 *
 * In a grouped Library (its default: by source) every frame that lists the
 * groups also holds their rows' room: a group the reader had read is read
 * again from the list's first render (data-view keeps which were read with
 * the place), so the list is never drawn as bare headers — shorter than the
 * saved offset, with the groups above it left unread. A group paged past its
 * first page holds that room too (how far it grew is kept with the place), so
 * `--by` may land deep in a large group; the rows shown after such a return
 * are checked by data-view's `e2e/grown-section-return.ts`.
 *
 * The offset is kept by auto-scroll's `useScrollAcrossReload` (a kept scroller
 * restores whenever it mounts with a saved entry); nothing in the Library or
 * its back button declares it.
 *
 *   ./equin run plugins/apps/plugins/sonata/plugins/library/e2e/library-scroll-return.ts [--by 1500] [--view <library view id>]
 */
import type { Page } from "playwright";
import {
  arg,
  numArg,
  pathUrl,
  report,
  withBrowser,
} from "@plugins/framework/plugins/tooling/plugins/e2e-harness/e2e";
import type { E2eScript } from "@plugins/framework/plugins/tooling/plugins/e2e-harness/core";
import {
  installPaintedFramesOnPage,
  type PaintedFramesWindow,
} from "@plugins/primitives/plugins/dom/plugins/after-layout/e2e";

export const e2e = {
  kind: "test",
  target: "build",
  // Opening a song from its row can start it, which records a play.
  writes: true,
  run: {
    manual: ["timing"],
    why: "Samples the Library's offset on every painted frame of a pane swap in a real browser, and needs a library taller than the window: frame timing on a loaded host can make it flaky.",
  },
} satisfies E2eScript;

const BACK = 'button[aria-label="Back to Library"]';
/** A group header of the list (data-view's `dv.group-chevron` part). */
const GROUP = '[data-part="dv.group-chevron"]';
const by = numArg("by", 1500);
/** The Library view to scroll (its id in sonata.library, e.g. `all`: a windowed table). */
const view = arg("view");

interface Place {
  /** The scroller's keep key (`data-scroll-kept`): the same after a remount. */
  key: string;
  scrollTop: number;
  /** The first row fully on screen, and its top in the viewport. */
  row: string;
  rowTop: number;
  /** The group headers the scroller draws (0: the view is not grouped). */
  groups: number;
}

interface Frame {
  /** Since the return was asked, ms. */
  at: number;
  scrollTop: number;
  /** How far the content lets the scroller go. */
  reach: number;
  rowTop: number | null;
  groups: number;
}

/** The Library's main scroller: the kept one with the most to scroll. */
async function place(page: Page): Promise<Place> {
  return page.evaluate((groupMark) => {
    const scrollers = [
      ...document.querySelectorAll<HTMLElement>(
        "[data-scroller][data-scroll-kept]",
      ),
    ].filter((el) => el.querySelector("[data-row-key]") !== null);
    const sc = scrollers.sort(
      (a, b) =>
        b.scrollHeight - b.clientHeight - (a.scrollHeight - a.clientHeight),
    )[0];
    if (!sc) throw new Error("no kept scroller draws the Library's rows");
    const top = sc.getBoundingClientRect().top;
    const row = [...sc.querySelectorAll<HTMLElement>("[data-row-key]")].find(
      (r) => r.getBoundingClientRect().top >= top + 60,
    );
    if (!row) throw new Error("no Library row on screen");
    return {
      key: sc.getAttribute("data-scroll-kept")!,
      scrollTop: sc.scrollTop,
      row: row.getAttribute("data-row-key")!,
      rowTop: row.getBoundingClientRect().top,
      groups: sc.querySelectorAll(groupMark).length,
    };
  }, GROUP);
}

/**
 * Ask for the return (`how`), then every painted frame for `ms` in which the
 * Library's scroller (by its keep key) is drawn.
 */
async function framesOfReturn(
  page: Page,
  how: "button" | "history",
  at: Place,
  ms: number,
): Promise<Frame[]> {
  return page.evaluate(
    ({ how, key, row, ms, back, groupMark }) =>
      new Promise<Frame[]>((resolve) => {
        const frames: Frame[] = [];
        const t0 = performance.now();
        const measure = () => {
          const sc = [
            ...document.querySelectorAll<HTMLElement>("[data-scroll-kept]"),
          ].find((el) => el.getAttribute("data-scroll-kept") === key);
          if (!sc) return { now: performance.now(), frame: null };
          const r = [
            ...sc.querySelectorAll<HTMLElement>("[data-row-key]"),
          ].find((el) => el.getAttribute("data-row-key") === row);
          return {
            now: performance.now(),
            frame: {
              at: Math.round(performance.now() - t0),
              scrollTop: sc.scrollTop,
              reach: sc.scrollHeight - sc.clientHeight,
              rowTop: r ? r.getBoundingClientRect().top : null,
              groups: sc.querySelectorAll(groupMark).length,
            },
          };
        };
        const stop = (
          window as unknown as PaintedFramesWindow
        ).__equinPaintedFrames.watch(measure, ({ now, frame }) => {
          if (frame) frames.push(frame);
          if (now - t0 >= ms) {
            stop();
            resolve(frames);
          }
        });
        if (how === "button")
          document.querySelector<HTMLElement>(back)!.click();
        else window.history.back();
      }),
    { how, key: at.key, row: at.row, ms, back: BACK, groupMark: GROUP },
  );
}

const fmt = (n: number) => (Math.round(n * 10) / 10).toString();

const r = report("sonata — the Library opens where it was left on a return");

await withBrowser(async (h) => {
  const { page } = await h.session({
    viewport: { width: 1280, height: 800 },
  });
  await installPaintedFramesOnPage(page);
  await page.goto(
    pathUrl(view ? `/sonata;view.sonata.library=${view}` : "/sonata"),
  );
  await page
    .locator("[data-row-key]")
    .first()
    .waitFor({ state: "attached", timeout: 60_000 });
  await page.waitForTimeout(3000);

  const wheel = async (dy: number) => {
    const box = page.viewportSize()!;
    await page.mouse.move(box.width / 2, box.height / 2);
    await page.mouse.wheel(0, dy);
    // Past the keep's save debounce.
    await page.waitForTimeout(700);
  };
  /** Open the song of the row the reader looks at, in-app (its own link). */
  const openSong = async (at: Place) => {
    // The keep key holds quotes (its views): matched by value, not a selector.
    const row = await page.evaluateHandle(
      ({ key, row }) => {
        const sc = [
          ...document.querySelectorAll<HTMLElement>("[data-scroll-kept]"),
        ].find((el) => el.getAttribute("data-scroll-kept") === key);
        const el = [
          ...(sc?.querySelectorAll<HTMLElement>("[data-row-key]") ?? []),
        ].find((r) => r.getAttribute("data-row-key") === row);
        if (!el) throw new Error(`row ${row} is not drawn`);
        return el;
      },
      { key: at.key, row: at.row },
    );
    await row.click();
    await page.locator(BACK).first().waitFor({ timeout: 60_000 });
    // The player and the deferred plugin tier settle; the Library is gone.
    await page.waitForTimeout(2500);
  };
  const returned = async (
    label: string,
    how: "button" | "history",
    left: Place,
  ) => {
    const gone = await page.evaluate(
      (key) =>
        ![...document.querySelectorAll("[data-scroll-kept]")].some(
          (el) => el.getAttribute("data-scroll-kept") === key,
        ),
      left.key,
    );
    r.ok(`${label}: the Library unmounted while the song was open`, gone);
    const frames = await framesOfReturn(page, how, left, 3000);
    // Frames where the content already reaches the saved offset must be AT
    // it; before that (content still arriving) the scroller cannot be.
    // (An offset is fractional, a reach is whole pixels: one pixel of slack.)
    const reachable = frames.filter((f) => f.reach >= left.scrollTop - 1);
    const off = reachable.filter(
      (f) => Math.abs(f.scrollTop - left.scrollTop) > 1,
    );
    const last = frames.at(-1);
    r.ok(
      `${label}: every painted frame of the Library is at the saved offset`,
      reachable.length > 0 && off.length === 0,
      `saved ${fmt(left.scrollTop)}; ${frames.length} frames drew the Library (first at ${frames[0]?.at ?? "—"} ms), ${reachable.length} could reach it, ${off.length} elsewhere${
        off.length
          ? ` (${off
              .slice(0, 6)
              .map((f) => `${fmt(f.scrollTop)}@${f.at}ms`)
              .join(", ")})`
          : ""
      }`,
    );
    // A frame listing the groups without their rows' room is a list the
    // saved offset is not a place in.
    const listed = frames.filter((f) => f.groups > 0);
    const bare = listed.filter((f) => f.reach < left.scrollTop - 1);
    r.ok(
      `${label}: every painted frame listing the groups holds their rows' room`,
      left.groups === 0 || (listed.length > 0 && bare.length === 0),
      left.groups === 0
        ? "the view is not grouped: nothing to hold"
        : `${left.groups} groups when left; ${listed.length} frames listed them, ${bare.length} too short for the saved offset${
            bare.length
              ? ` (${bare
                  .slice(0, 6)
                  .map(
                    (f) =>
                      `${f.groups} groups, reach ${fmt(f.reach)}@${f.at}ms`,
                  )
                  .join("; ")})`
              : ""
          }`,
    );
    r.ok(
      `${label}: the row that was first on screen is where it was`,
      last !== undefined &&
        last.rowTop !== null &&
        Math.abs(last.rowTop - left.rowTop) <= 2,
      `row ${left.row}: ${fmt(left.rowTop)} before, ${last?.rowTop == null ? "not drawn" : fmt(last.rowTop)} after`,
    );
    r.ok(
      `${label}: the address is the Library's`,
      !new URL(page.url()).pathname.includes("/song/"),
      new URL(page.url()).pathname,
    );
  };

  await wheel(by);
  const left = await place(page);
  r.ok(
    "the Library scrolls: the wheel moved it away from its top",
    left.scrollTop > 200,
    `scrollTop ${fmt(left.scrollTop)} (a library shorter than the window cannot run this)`,
  );

  // 1. The player's own back button.
  await openSong(left);
  await returned("1. Back to Library", "button", left);

  // 3. The reader's scroll after a return is theirs, and is saved.
  await wheel(-300);
  const moved = await place(page);
  r.ok(
    "3. a wheel after the return moves the Library (the hold ended)",
    moved.scrollTop < left.scrollTop - 100,
    `${fmt(left.scrollTop)} → ${fmt(moved.scrollTop)}`,
  );

  // 2. The browser's Back, from the offset the reader moved to.
  await openSong(moved);
  await returned("2. browser Back", "history", moved);

  await page.close();
});

await r.finish();
