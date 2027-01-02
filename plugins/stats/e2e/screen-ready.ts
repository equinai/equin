// The Stats page is ready to capture in an ordinary window: the charts on
// screen hold the wait, those below the fold (not mounted yet, `MountWhenNear`)
// do not; one scrolled into view holds it again until it has drawn.
//
//   ./equin run plugins/stats/e2e/screen-ready.ts [--viewport 1440x900]
import {
  arg,
  pathUrl,
  report,
  withBrowser,
} from "@plugins/framework/plugins/tooling/plugins/e2e-harness/e2e";
import type { E2eScript } from "@plugins/framework/plugins/tooling/plugins/e2e-harness/core";
import {
  ELEMENT_TIMEOUT_MS,
  waitForNotBusy,
  waitForScreenReady,
} from "@plugins/framework/plugins/tooling/plugins/e2e-harness/plugins/page-ready/core";

export const e2e = {
  kind: "test",
  target: "build",
  writes: false,
  run: "auto",
} satisfies E2eScript;

const [width = 1440, height = 900] = arg("viewport", "1440x900")
  .split("x")
  .map(Number);

await withBrowser(async (h) => {
  const r = report("stats: ready once what is on screen has settled");
  const { page } = await h.session({ viewport: { width, height } });
  const started = performance.now();
  await page.goto(pathUrl("agents/stats"), { waitUntil: "domcontentloaded" });
  const ready = await waitForScreenReady(page);
  const tookMs = Math.round(performance.now() - started);
  console.log(`ready after ${tookMs} ms at ${width}x${height}`);
  r.ok(
    "the screen settles before the deadline",
    ready.kind === "ready" && ready.stillBusy.length === 0,
    `${tookMs} ms at ${width}x${height}: ${JSON.stringify(ready)}`,
  );

  const deferred = page.locator("[data-deferred]");
  const before = await deferred.count();
  r.ok("sections below the fold are deferred", before > 0, `${before}`);
  if (before > 0) {
    const last = await deferred.last().elementHandle();
    if (last === null) throw new Error("the last deferred section left");
    const read = () =>
      last.evaluate((el) => ({
        top: Math.round(el.getBoundingClientRect().top),
        deferred: el.hasAttribute("data-deferred"),
        content: el.childElementCount,
      }));
    // By wheel: a script's own scroll is no reader input, so the page's scroll
    // owner puts it back. In rounds, since the sections passed mount and may
    // push the last one further down.
    await page.mouse.move(width / 2, height / 2);
    let settled = await waitForNotBusy(page, { timeoutMs: ELEMENT_TIMEOUT_MS });
    let state = await read();
    let rounds = 0;
    for (; rounds < 10 && settled.ok && state.top > height - 100; rounds++) {
      await page.mouse.wheel(0, state.top - height / 2);
      // The wheel is delivered and painted before it is judged.
      await page.waitForTimeout(100);
      settled = await waitForNotBusy(page, { timeoutMs: ELEMENT_TIMEOUT_MS });
      state = await read();
    }
    r.ok(
      "a section scrolled into view has drawn once the wait ends",
      settled.ok &&
        state.top <= height - 100 &&
        !state.deferred &&
        state.content > 0,
      `${rounds} wheel round(s), ${JSON.stringify(settled)}, ${JSON.stringify(state)}`,
    );
  }
  await r.finish();
});
