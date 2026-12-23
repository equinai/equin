// Verifies the DataView toolbar's `searchYield: first` (data-view token group)
// on the Tasks list, whose toolbar holds a views strip and a search field: as
// the row narrows, the search shrinks to `searchWidthMin` before the strip
// folds into its chip, and widening the row draws the same form at the same
// width (the fold counts the room the search can still give). At the default
// (`never`) the search never changes width.
//
//   ./equin run plugins/primitives/plugins/data-view/e2e/search-yield.ts
import {
  pathUrl,
  report,
  withBrowser,
} from "@plugins/framework/plugins/tooling/plugins/e2e-harness/e2e";
import type { E2eScript } from "@plugins/framework/plugins/tooling/plugins/e2e-harness/core";

export const e2e = {
  kind: "test",
  target: "build",
  writes: false,
  run: "auto",
} satisfies E2eScript;

const LEAST = 110;

await withBrowser(async (h) => {
  const r = report("DataView search yields first");
  const { page } = await h.session({ viewport: { width: 1400, height: 900 } });
  await page.goto(pathUrl("/agents/tasks"));
  await page.locator('[data-part="dv.search"]').first().waitFor();
  await page.waitForTimeout(1500);

  const sweep = (yields: boolean) =>
    page.evaluate(
      async ({ yields, least }) => {
        const row = document.querySelector<HTMLElement>(
          '[data-part="dv.toolbar-rows"]',
        )!;
        const search = row.querySelector('[data-part="dv.search"]')!;
        if (yields) {
          row.style.setProperty("--search-yield", "first");
          row.style.setProperty("--search-width-min", `${least}px`);
        }
        const widths: number[] = [];
        for (let w = row.getBoundingClientRect().width; w > 560; w -= 20)
          widths.push(w);
        const read = async (w: number) => {
          row.style.maxWidth = `${w}px`;
          // The chips grow in when the strip unfolds; the widths settle after.
          // At the default the search moves with nothing: no wait for them.
          await new Promise((res) => setTimeout(res, yields ? 450 : 80));
          return {
            w,
            folded: row.querySelector("[inert]") !== null,
            search: search.getBoundingClientRect().width,
          };
        };
        const down = [];
        for (const w of widths) down.push(await read(w));
        const up = [];
        for (const w of [...widths].reverse()) up.unshift(await read(w));
        row.removeAttribute("style");
        return { down, up };
      },
      { yields, least: LEAST },
    );

  const fixed = await sweep(false);
  const lane = fixed.down[0]!.search;
  r.ok(
    "never: the search keeps its lane at every width",
    [...fixed.down, ...fixed.up].every((s) => Math.abs(s.search - lane) < 0.5),
  );

  const { down, up } = await sweep(true);
  const lastStrip = down.filter((s) => !s.folded).at(-1);
  r.ok(
    "first: the search gives most of its room before the strip folds",
    // One 20px step short of the floor at most: the sweep's own grain.
    lastStrip !== undefined && lastStrip.search < LEAST + 21,
    JSON.stringify(lastStrip),
  );
  r.ok(
    "first: the search never goes under its floor",
    [...down, ...up].every((s) => s.search >= LEAST - 0.5),
  );
  const moved = down.filter((s, i) => {
    const back = up[i]!;
    return s.folded !== back.folded || Math.abs(s.search - back.search) > 1;
  });
  r.ok(
    "first: widening draws what narrowing drew at each width",
    moved.length === 0,
    moved.map((s) => `${s.w}px`).join(", "),
  );
});
