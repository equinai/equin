// What holds `waitForNotBusy`, in a real browser: a deferred section does not
// while it is off screen and does on screen, clipped by its own scroller; a
// loading one does.
//
// Drives small `data:` pages, so nothing here depends on an app's own screens.
//
//   ./equin run plugins/framework/plugins/tooling/plugins/e2e-harness/plugins/page-ready/e2e/deferred-sections.ts
import {
  report,
  withBrowser,
} from "@plugins/framework/plugins/tooling/plugins/e2e-harness/e2e";
import type { E2eScript } from "@plugins/framework/plugins/tooling/plugins/e2e-harness/core";
import { DEFERRED_ATTR } from "@plugins/primitives/plugins/dom/plugins/in-view/core";
import { busyRegions, waitForNotBusy } from "../core";

export const e2e = {
  kind: "test",
  target: "build",
  writes: false,
  run: "auto",
} satisfies E2eScript;

/**
 * A 300 px scroller in the middle of a taller window, `section` 2000 px down
 * it. What the scroller clips is still inside the window's own rectangle when
 * it is just below the scroller's edge (`gap`).
 */
const html = (section: string, gap = 2000) => `<!doctype html>
<div id="scroller" style="height:300px;overflow-y:auto">
  <p style="height:${String(gap)}px;margin:0">top</p>
  <div id="section" style="height:200px" ${section}></div>
</div>
<p>below the scroller</p>`;

await withBrowser(async (h) => {
  const r = report("page-ready: deferred is not loading");
  const { context } = await h.session({
    viewport: { width: 800, height: 900 },
  });
  const open = async (body: string) => {
    const page = await context.newPage();
    await page.goto(`data:text/html,${encodeURIComponent(body)}`);
    return page;
  };

  const off = await open(html(DEFERRED_ATTR));
  const settled = await waitForNotBusy(off, { timeoutMs: 5_000 });
  r.ok(
    "a deferred section off screen settles at once",
    settled.ok && settled.attempts === 1,
    JSON.stringify(settled),
  );

  const clipped = await open(html(DEFERRED_ATTR, 400));
  const hidden = await busyRegions(clipped);
  r.ok(
    "one its scroller clips is off screen, though inside the window",
    hidden.length === 0,
    JSON.stringify(hidden),
  );

  const loading = await open(html('aria-busy="true" aria-label="Chart"', 0));
  const held = await waitForNotBusy(loading, { timeoutMs: 1_000 });
  r.ok(
    "a loading section on screen holds the wait",
    !held.ok && held.value.join() === "Chart",
    JSON.stringify(held),
  );

  // Scrolled into view: deferred still (the app has not heard yet), then
  // loading, then drawn.
  await off.locator("#scroller").evaluate((el) => {
    el.scrollTop = el.scrollHeight;
  });
  const about = await busyRegions(off);
  r.ok(
    "scrolled into view, it holds the wait before the app has mounted it",
    about.length === 1,
    JSON.stringify(about),
  );
  await off.locator("#section").evaluate((el, attr) => {
    setTimeout(() => {
      el.removeAttribute(attr);
      el.setAttribute("aria-busy", "true");
    }, 300);
    setTimeout(() => {
      el.removeAttribute("aria-busy");
      el.textContent = "drawn";
    }, 1_200);
  }, DEFERRED_ATTR);
  const drawn = await waitForNotBusy(off, { timeoutMs: 10_000 });
  const text = await off.locator("#section").textContent();
  r.ok(
    "and the wait ends once it has drawn",
    drawn.ok && text === "drawn",
    `${JSON.stringify(drawn)} text=${String(text)}`,
  );
  await r.finish();
});
