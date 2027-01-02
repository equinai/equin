/**
 * The activity panel's row tooltip and its bounded list, on the exhibits (fixed
 * ops, so nothing is written): the tooltip opens on hover and on the keyboard's
 * focus, keeps inside the window from the first row to the last, and a list
 * longer than half the window scrolls under its head.
 *
 *   ./equin run plugins/conversations/plugins/conversation-view/plugins/op-status/e2e/steps-tooltip.ts \
 *     [--theme <app-id>,…] [--color-scheme light,dark] [--width <px>,…] [--out /tmp/steps]
 *
 * Each option is a list; a scheme at a width is a session of its own (they
 * run at once), which goes through the themes in turn.
 */
import {
  arg,
  MAX_OPEN_PAGES,
  pathUrl,
  report,
  snap,
  usage,
  withBrowser,
} from "@plugins/framework/plugins/tooling/plugins/e2e-harness/e2e";
import type {
  Report,
  Session,
} from "@plugins/framework/plugins/tooling/plugins/e2e-harness/e2e";
import type { E2eScript } from "@plugins/framework/plugins/tooling/plugins/e2e-harness/core";

export const e2e = {
  kind: "test",
  target: "build",
  writes: false,
  run: "auto",
} satisfies E2eScript;

// The open one: the card it replaces stays mounted while it fades out.
const CARD = '[data-slot="tooltip-card"][data-open]:visible';
const HEIGHT = 800;

const list = (name: string, fallback: string) =>
  arg(name, fallback).split(",").filter(Boolean);

const sizes = list("color-scheme", "dark").length * list("width", "760").length;
if (sizes > MAX_OPEN_PAGES)
  usage(
    `${sizes} schemes × widths: a script may have ${MAX_OPEN_PAGES} pages open at once`,
  );

await withBrowser(async (h) => {
  const r = report("op-status: the steps tooltip and the bounded list");
  const runs = list("color-scheme", "dark").flatMap((name) =>
    list("width", "760").map(async (px) => {
      const scheme = name === "light" ? "light" : "dark";
      const width = Number(px);
      const { page } = await h.session({
        viewport: { width, height: HEIGHT },
        colorScheme: scheme,
        appColorScheme: scheme,
      });
      page.setDefaultTimeout(15_000);
      for (const theme of list("theme", "agent-manager"))
        await check(page, r, theme, scheme, width);
    }),
  );
  await Promise.all(runs);
  await r.finish();
});

async function check(
  page: Session["page"],
  r: Report,
  theme: string,
  scheme: "light" | "dark",
  width: number,
): Promise<void> {
  const name = `${theme}-${scheme}-${width}`;
  const out = `${arg("out", "/tmp/op-status-steps")}-${name}`;
  const ok = (label: string, pass: boolean, detail?: string) =>
    r.ok(`${name}: ${label}`, pass, detail);
  const open = async (exhibit: string) => {
    await page.goto(
      pathUrl(
        `/debug/exhibit-stage/op-status/${exhibit};width=${width};theme=${theme}`,
      ),
    );
    await page.locator("[data-row-key]").first().waitFor({ state: "visible" });
  };
  const card = page.locator(CARD);
  /** The one open card at rest, and whether it is whole inside the window. */
  const cardAtRest = async () => {
    await card.first().waitFor({ state: "visible" });
    await page.waitForTimeout(400);
    const box = await card.first().boundingBox();
    const whole =
      (await card.count()) === 1 &&
      box !== null &&
      box.x >= 0 &&
      box.y >= 0 &&
      box.x + box.width <= width &&
      box.y + box.height <= HEIGHT;
    return { whole, detail: JSON.stringify(box) };
  };

  await open("sections");
  const marks = page.locator(".op-track");
  const n = await marks.count();
  // The last row whole in the list before any scroll, whatever the scene holds.
  const panel = await page.locator(".part-card:has(.op-own)").boundingBox();
  if (panel === null) throw new Error("the panel is not drawn");
  const boxes = await Promise.all(
    Array.from({ length: n }, (_, i) => marks.nth(i).boundingBox()),
  );
  // Its foot fades out over the rows it cuts.
  const inView = boxes.filter(
    (b) => b !== null && b.y + b.height < panel.y + panel.height - 48,
  ).length;
  for (const i of [0, 1, inView - 1, n - 1]) {
    // With the wheel, over the list: a scroll no input asked for is undone.
    if (i === n - 1) {
      await marks.first().hover();
      await page.mouse.wheel(0, 5_000);
      await page.waitForTimeout(500);
      await page.mouse.move(0, HEIGHT - 1);
      await card.first().waitFor({ state: "hidden" });
      await snap(page, out, "scrolled");
    }
    await marks.nth(i).hover();
    const at = await cardAtRest();
    ok(
      `row ${i}: the hovered tooltip is whole in the window`,
      at.whole,
      at.detail,
    );
    await snap(page, out, `hover-${i}`);
    await page.mouse.move(0, HEIGHT - 1);
    await card.first().waitFor({ state: "hidden" });
  }

  // The first row the keyboard reaches, then the next: one card at a time.
  const rowFocused = () =>
    page.evaluate(
      () => document.activeElement?.hasAttribute("data-row-key") ?? false,
    );
  // The stage lies over the Debug app, whose sidebar's stops come first.
  for (let i = 0; i < 150 && !(await rowFocused()); i++)
    await page.keyboard.press("Tab");
  ok("Tab reaches a row", await rowFocused());
  const focused = await cardAtRest();
  ok(
    "its tooltip opens on focus, whole in the window",
    focused.whole,
    focused.detail,
  );
  const first = await card.first().innerText();
  await snap(page, out, "focus");
  await page.keyboard.press("ArrowDown");
  await cardAtRest();
  ok("the next row's replaces it", (await card.count()) === 1 && (await card.first().innerText()) !== first); // prettier-ignore

  await open("crowded");
  const height = await page.evaluate(() => {
    let el = document.querySelector("[data-row-key]")?.parentElement ?? null;
    while (el !== null && el.scrollHeight <= el.clientHeight + 1)
      el = el.parentElement;
    return el === null ? null : el.clientHeight;
  });
  ok(
    "a crowded list scrolls in at most half the window",
    height !== null && height <= HEIGHT / 2,
    `the scroller is ${height}px tall`,
  );
  await snap(page, out, "crowded");
}
