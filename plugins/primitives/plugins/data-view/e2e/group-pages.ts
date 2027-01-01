// A live list with more groups than one page (Jukebox's songs by artist): in
// every order of "Sort groups", the groups load a page at a time as the list's
// end is reached, each page below what was drawn, until every one was shown.
// Each order is read twice in a window that starts afresh: while its pages
// land, then from the top with all of them loaded — the same list both times.
//
//   ./equin run plugins/primitives/plugins/data-view/e2e/group-pages.ts --out "$EQUIN_SCRATCH/gp"
import {
  arg,
  pathUrl,
  report,
  snap,
  withBrowser,
} from "@plugins/framework/plugins/tooling/plugins/e2e-harness/e2e";
import type { E2eScript } from "@plugins/framework/plugins/tooling/plugins/e2e-harness/core";
import { compareGroups } from "@plugins/network/plugins/live/plugins/filter/core";
import type { Page } from "playwright";

export const e2e = {
  kind: "test",
  target: "build",
  // The grouping and its order are saved with the view; a run ends on Genre.
  writes: true,
  run: {
    manual: ["arguments"],
    why: "Needs more than 100 artists: the user's own songs, which a fresh deploy does not hold.",
  },
} satisfies E2eScript;

const out = arg("out", "/tmp/group-pages");

const row = (page: Page, name: string) =>
  page.getByRole("radio", { name, exact: true });
const tally = (page: Page) =>
  page.evaluate(
    () => document.querySelector("[data-part~='dv.tally']")?.textContent ?? "",
  );

async function open(page: Page) {
  await page.goto(pathUrl("/jukebox/songs"));
  await page
    .locator("[data-part~='dv.group-header']")
    .first()
    .waitFor({ timeout: 60_000 });
  await page.waitForTimeout(1500);
}

/** Picks rows of the Group by panel, then a direction; lets each be saved. */
async function choose(page: Page, names: readonly string[], turn?: string) {
  await page
    .getByRole("button", { name: /^Group by/ })
    .first()
    .click();
  for (const name of names) {
    await row(page, name).click();
    await page.waitForTimeout(800);
  }
  if (turn !== undefined) {
    await page.getByRole("button", { name: "Group order direction" }).click();
    await page.getByRole("menuitem", { name: turn, exact: true }).click();
    await page.waitForTimeout(800);
  }
  await page.keyboard.press("Escape");
  await page.waitForTimeout(1500);
}

/** Scrolls to the end, folding the sections met: the groups, as they came by. */
async function walk(page: Page): Promise<{ label: string; count: number }[]> {
  const seen = new Map<string, number>();
  await page.mouse.move(640, 500);
  for (let still = 0, steps = 0; still < 12 && steps < 600; steps++) {
    const met = await page.evaluate(() =>
      Array.from(
        document.querySelectorAll<HTMLElement>(
          "[data-part~='dv.group-header']",
        ),
      ).map((el) => {
        const fold = el.querySelector<HTMLElement>("[aria-expanded='true']");
        fold?.click();
        const text = (part: string) =>
          el.querySelector<HTMLElement>(`[data-part~='${part}']`)?.innerText ??
          "";
        return {
          folded: fold === null,
          label: text("dv.group-label"),
          count: Number(text("dv.group-count").replace(/\D/g, "")),
        };
      }),
    );
    const before = seen.size;
    for (const g of met) if (!seen.has(g.label)) seen.set(g.label, g.count);
    still = seen.size === before ? still + 1 : 0;
    // Sections just folded pull others up: read again before moving on.
    if (met.every((g) => g.folded)) await page.mouse.wheel(0, 400);
    await page.waitForTimeout(150);
  }
  return [...seen].map(([label, count]) => ({ label, count }));
}

const ORDERS = [
  { name: "Alphabetical", turn: "A → Z", order: ["value", "asc"] },
  { name: "Alphabetical", turn: "Z → A", order: ["value", "desc"] },
  { name: "Number of items", turn: "Most first", order: ["count", "desc"] },
  { name: "Number of items", turn: "Fewest first", order: ["count", "asc"] },
  // No number on screen says a group's total: only its pages are checked.
  { name: "Total plays", turn: "Largest first", order: null },
  { name: "Total plays", turn: "Smallest first", order: null },
] as const;

await withBrowser(async (h) => {
  const r = report("DataView group pages");
  const session = () =>
    h.session({ viewport: { width: 1280, height: 850 }, colorScheme: "dark" });

  {
    const { page } = await session();
    await open(page);
    await choose(page, ["Artist"]);
    await page.close();
  }
  let all: string | null = null;
  for (const { name, turn, order } of ORDERS) {
    const what = `${name}, ${turn}`;
    {
      const { page } = await session();
      await open(page);
      await choose(page, [name], turn);
      await page.close();
    }
    const { page } = await session();
    await open(page);
    const start = await tally(page);
    // 99 when "None" is among them: it is drawn once every group is there.
    r.ok(
      `${what}: starts with one page`,
      / (99|100)\+ groups/.test(start),
      start,
    );
    await snap(page, out, `${name}-${turn}`.replace(/\W+/g, "-").toLowerCase());
    const landing = await walk(page);
    const end = await tally(page);
    r.ok(
      `${what}: every group is shown`,
      landing.length > 100 && end.includes(`${landing.length} groups`),
      `${landing.length} shown — ${end}`,
    );
    const names = landing.map((g) => g.label);
    all ??= names.toSorted().join("\n");
    r.ok(`${what}: the same groups`, names.toSorted().join("\n") === all);
    if (order !== null) {
      // The last one is the artists' "None", which has no place in the order.
      const value = (i: number) => ({
        value: names[i]!,
        count: landing[i]!.count,
      });
      const at = names.findIndex(
        (_, i) =>
          i > 0 &&
          i < names.length - 1 &&
          compareGroups(value(i - 1), value(i), order) > 0,
      );
      r.ok(
        `${what}: in order across the pages`,
        at === -1,
        at === -1 ? "" : `${names[at - 1]} before ${names[at]}`,
      );
    }
    // By the wheel: the scroll owner puts back a bare `scrollTop` write, a
    // scroll no reader made.
    await page.mouse.wheel(0, -1_000_000);
    await page.waitForTimeout(800);
    const again = (await walk(page)).map((g) => g.label);
    const differs = again.findIndex((label, i) => label !== names[i]);
    r.ok(
      `${what}: no page landed above what was drawn`,
      differs === -1 && again.length === names.length,
      differs === -1
        ? `${again.length} then`
        : `at ${differs}: ${names.slice(differs - 2, differs + 3).join(" · ")} — then ${again.slice(differs - 2, differs + 3).join(" · ")}`,
    );
    await page.close();
  }

  const { page } = await session();
  await open(page);
  await choose(page, ["Alphabetical", "Genre"]);
  await r.finish();
});
