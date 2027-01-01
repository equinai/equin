/**
 * Jukebox in a narrow window (420px): the search panel spans the strip, a
 * row's actions stay inside it and can be clicked, and the opened sidebar's
 * brand row carries the toggle, which closes it, with no fill under the name.
 * The opened sidebar covers the results, and closing it from the keyboard keeps
 * the focus. At 720px the toggle and the field stay apart; at 1400px the search
 * stays centred on the content.
 *
 *   ./equin run plugins/apps/plugins/jukebox/plugins/library/e2e/narrow-search.ts [--out <prefix>] [--query <text>]
 */
import {
  arg,
  pathUrl,
  report,
  snap,
  withBrowser,
} from "@plugins/framework/plugins/tooling/plugins/e2e-harness/e2e";
import type { E2eScript } from "@plugins/framework/plugins/tooling/plugins/e2e-harness/core";

export const e2e = {
  kind: "test",
  target: "build",
  writes: false,
  run: {
    manual: ["stateful"],
    why: "Needs a library with songs matching the query.",
  },
} satisfies E2eScript;

const OUT = arg("out", "/tmp/jukebox-narrow-search");
const QUERY = arg("query", "love");

await withBrowser(async (h) => {
  const r = report("jukebox — the search and the sidebar in a narrow window");
  const { page } = await h.session({
    viewport: { width: 420, height: 850 },
    colorScheme: "dark",
  });
  const box = async (selector: string) => {
    const b = await page.locator(selector).first().boundingBox();
    if (b === null) throw new Error(`no box: ${selector}`);
    return b;
  };
  const field = page.locator("[data-part='top-search.field'] input");
  const search = async () => {
    await field.click();
    await field.fill(QUERY);
    await page.locator(".top-search-heading").first().waitFor();
    await page.waitForTimeout(600);
  };

  await page.goto(pathUrl("/jukebox"));
  await field.waitFor();
  await page.waitForTimeout(1500);
  await snap(page, OUT, "rest");
  await search();
  await snap(page, OUT, "search");
  const strip = await box(".top-strip");
  const panel = await box("[data-part='top-search.panel']");
  r.ok(
    "the panel spans the strip",
    strip.width - panel.width <= 16,
    JSON.stringify({ strip, panel }),
  );
  const toggleBox = await box(".top-strip-lead button");
  const fieldBox = await box("[data-part='top-search.field']");
  r.ok(
    "the toggle and the field do not overlap",
    toggleBox.x + toggleBox.width <= fieldBox.x,
    JSON.stringify({ toggleBox, fieldBox }),
  );
  const row = page.locator(".top-search-row[data-active]");
  const text = await box(".top-search-row[data-active] .top-search-text");
  const end = await box(".top-search-row[data-active] .top-search-end");
  r.ok(
    "the title has most of the row and ends before the actions",
    text.width >= 150 && text.x + text.width <= end.x,
    JSON.stringify({ text, end }),
  );
  const actions = await row.locator("button").evaluateAll((buttons) =>
    buttons.map((b) => {
      const at = b.getBoundingClientRect();
      const hit = document.elementFromPoint(
        at.x + at.width / 2,
        at.y + at.height / 2,
      );
      return { right: at.right, hit: hit !== null && b.contains(hit) };
    }),
  );
  r.ok(
    "the active row's actions are in the panel and take the click",
    actions.length > 0 &&
      actions.every((a) => a.hit && a.right <= panel.x + panel.width),
    JSON.stringify(actions),
  );

  // The sidebar peeking open over the results, still shown.
  await page.mouse.move(24, 300);
  await page.waitForTimeout(700);
  await snap(page, OUT, "search-sidebar");
  const over = await page.evaluate(
    () =>
      document
        .elementFromPoint(150, 300)
        ?.closest("[data-slot='sidebar-container']") != null,
  );
  r.ok("the opened sidebar covers the results", over);
  await page.mouse.move(400, 600);
  await page.waitForTimeout(700);

  await field.focus();
  await page.keyboard.press("Escape");
  await field.fill("");
  await page.keyboard.press("Escape");
  await page.locator(".top-strip-lead button").click();
  await page.waitForTimeout(800);
  await snap(page, OUT, "sidebar");
  const header = page.locator("[data-sidebar='header']");
  const name = header.locator("button").nth(1);
  const nameBox = await name.boundingBox();
  if (nameBox === null) throw new Error("no brand name box");
  await page.mouse.move(nameBox.x + 90, nameBox.y + nameBox.height / 2);
  await page.waitForTimeout(300);
  const fill = await name.evaluate(
    (el) => getComputedStyle(el).backgroundColor,
  );
  r.ok("no fill under the name", fill === "rgba(0, 0, 0, 0)", fill);
  const toggle = header.locator("[data-sidebar='trigger']");
  r.ok("the brand row has the toggle", await toggle.isVisible(), "");
  if (await toggle.isVisible()) {
    await toggle.click();
    await page.mouse.move(300, 500);
    await page.waitForTimeout(700);
    const closed = await box("[data-slot='sidebar-container']");
    r.ok("the toggle closes it", closed.width < 60, `${closed.width}`);
  }

  // The same toggle from the keyboard: the focus stays on a toggle.
  await page.mouse.move(400, 600);
  await page.locator(".top-strip-lead button").focus();
  await page.keyboard.press("Enter");
  await page.waitForTimeout(500);
  await toggle.focus();
  await page.keyboard.press("Enter");
  await page.waitForTimeout(700);
  const focused = await page.evaluate(
    () => document.activeElement?.closest(".top-strip-lead") != null,
  );
  const shut = await box("[data-slot='sidebar-container']");
  r.ok(
    "closed from the keyboard, the strip's toggle has the focus",
    focused && shut.width < 60,
    JSON.stringify({ focused, width: shut.width }),
  );

  await page.setViewportSize({ width: 720, height: 850 });
  await page.waitForTimeout(700);
  const midToggle = await box(".top-strip-lead button");
  const midField = await box("[data-part='top-search.field']");
  r.ok(
    "at 720px the toggle and the field do not overlap",
    midToggle.x + midToggle.width <= midField.x,
    JSON.stringify({ midToggle, midField }),
  );

  await page.mouse.move(700, 600);
  await page.setViewportSize({ width: 1400, height: 900 });
  await page.waitForTimeout(800);
  await snap(page, OUT, "wide-rest");
  await search();
  await snap(page, OUT, "wide");
  const main = await box(".top-strip");
  const wide = await box("[data-part='top-search.field']");
  r.ok(
    "wide, the field is centred on the content, 600px",
    Math.abs(main.x + main.width / 2 - (wide.x + wide.width / 2)) < 1 &&
      wide.width === 600,
    JSON.stringify({ main, wide }),
  );
  await r.finish();
});
