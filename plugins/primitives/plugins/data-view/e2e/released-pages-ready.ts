// A page of a long list released off screen (its rows dropped, a placeholder
// keeping their room) does not hold the screen-ready wait; one scrolled back
// into view does, until its rows are drawn.
//
// Read-only. Needs a list long enough to release pages (30+ pages).
//
//   ./equin run plugins/primitives/plugins/data-view/e2e/released-pages-ready.ts \
//     [--path agents/all-conversations] [--max-steps 200]
import {
  arg,
  boot,
  numArg,
  pathUrl,
  report,
  withBrowser,
} from "@plugins/framework/plugins/tooling/plugins/e2e-harness/e2e";
import type { E2eScript } from "@plugins/framework/plugins/tooling/plugins/e2e-harness/core";
import {
  busyRegions,
  waitForNotBusy,
} from "@plugins/framework/plugins/tooling/plugins/e2e-harness/plugins/page-ready/core";

export const e2e = {
  kind: "test",
  target: "build",
  writes: false,
  run: {
    manual: ["arguments", "heavy"],
    why: "Needs a list of 30+ pages and scrolls it until it releases some.",
  },
} satisfies E2eScript;

const ROW = "[data-row-key]:not([data-page-placeholder])";
const MAX_STEPS = numArg("max-steps", 200);
/** Longer than any read here takes, far below the wait's own deadline. */
const WAIT_MS = 15_000;

await withBrowser(async (h) => {
  const r = report("data-view: a released page off screen is not loading");
  const { page } = await h.session();
  await boot(page, pathUrl(arg("path") ?? "agents/all-conversations"), {
    marker: ROW,
    timeoutMs: 120_000,
    settleMs: 1500,
  });
  // The scroller of the page's main list: the widest around any row.
  await page.evaluate((sel) => {
    const found = new Set<HTMLElement>();
    for (const row of document.querySelectorAll(sel)) {
      let el = row.parentElement;
      for (; el !== null; el = el.parentElement)
        if (
          /auto|scroll/.test(getComputedStyle(el).overflowY) &&
          el.scrollHeight > el.clientHeight
        )
          break;
      if (el !== null) found.add(el);
    }
    const widest = [...found].sort((a, b) => b.clientWidth - a.clientWidth)[0];
    if (widest === undefined) throw new Error("no scroller around the rows");
    widest.setAttribute("data-e2e-scroller", "");
  }, ROW);
  const read = () =>
    page.evaluate((sel) => {
      const sc = document.querySelector<HTMLElement>("[data-e2e-scroller]")!;
      const box = sc.getBoundingClientRect();
      const inView = (el: Element) => {
        const b = el.getBoundingClientRect();
        return b.height > 0 && b.bottom > box.top && b.top < box.bottom;
      };
      const placeholders = [...sc.querySelectorAll("[data-page-placeholder]")];
      const above = placeholders
        .map((el) => el.getBoundingClientRect())
        .filter((b) => b.bottom <= box.top)
        .at(-1);
      return {
        x: box.left + box.width / 2,
        y: box.top + box.height / 2,
        height: box.height,
        released: placeholders.length,
        releasedOnScreen: placeholders.filter(inView).length,
        rowsOnScreen: [...sc.querySelectorAll(sel)].filter(inView).length,
        // How far up the middle of the nearest released page above is.
        toReleased:
          above === undefined
            ? null
            : box.top + box.height / 2 - (above.top + above.bottom) / 2,
      };
    }, ROW);

  let at = await read();
  await page.mouse.move(at.x, at.y);
  let steps = 0;
  for (; steps < MAX_STEPS && at.toReleased === null; steps++) {
    await page.mouse.wheel(0, at.height * 0.8);
    // Long enough for the page on screen to settle and be read.
    await page.waitForTimeout(400);
    at = await read();
  }
  r.ok(
    "scrolling down released a page above",
    at.toReleased !== null,
    `${steps} step(s), ${JSON.stringify(at)}`,
  );
  if (at.toReleased === null) return;

  let started = performance.now();
  const off = await waitForNotBusy(page, { timeoutMs: WAIT_MS });
  const offMs = Math.round(performance.now() - started);
  console.log(`released pages off screen: wait ended after ${offMs} ms`);
  at = await read();
  r.ok(
    `with ${at.released} released page(s) off screen, the wait settles`,
    off.ok && at.released > 0 && at.releasedOnScreen === 0,
    `${offMs} ms, ${JSON.stringify(off)}, ${JSON.stringify(at)}`,
  );
  if (at.toReleased === null) return;

  await page.mouse.wheel(0, -at.toReleased);
  // Two frames: the wheel is delivered and painted. The list reads the page
  // again only once its rows have held still for 250 ms.
  await page.evaluate(
    () =>
      new Promise<void>((done) =>
        requestAnimationFrame(() => requestAnimationFrame(() => done())),
      ),
  );
  const back = await read();
  const busy = await busyRegions(page);
  r.ok(
    "a released page scrolled back into view holds the wait",
    back.releasedOnScreen > 0 && busy.some((b) => b.includes("deferred")),
    `${JSON.stringify(busy)}, ${JSON.stringify(back)}`,
  );
  started = performance.now();
  const drawn = await waitForNotBusy(page, { timeoutMs: WAIT_MS });
  const drawnMs = Math.round(performance.now() - started);
  console.log(`scrolled back into view: wait ended after ${drawnMs} ms`);
  const end = await read();
  r.ok(
    "and the wait ends once its rows are drawn",
    drawn.ok && end.releasedOnScreen === 0 && end.rowsOnScreen > 0,
    `${drawnMs} ms, ${JSON.stringify(drawn)}, ${JSON.stringify(end)}`,
  );
});
