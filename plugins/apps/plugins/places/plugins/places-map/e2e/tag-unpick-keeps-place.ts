// The tag sidebar stays where the reader scrolled it: a tag picked, the tree
// scrolled, the tag unpicked, and the row pressed is still under the pointer
// (task-1798712642-6o9lxj: the tree went back to its offset at the pick, as
// the filter is part of the pane's address and so of the key its offset is
// kept under). The pressed row may move only by what the tree cannot scroll:
// the tag box leaving the header takes the tree up with it, and at the top
// there is nothing left to scroll back.
//
// Needs the saved tags of the build's database, enough to scroll the tree.
//
// Usage:
//   ./equin run plugins/apps/plugins/places/plugins/places-map/e2e/tag-unpick-keeps-place.ts
//
// Exits non-zero on the first broken expectation. Writes nothing: the filter
// is a draft in the URL.

import {
  pathUrl,
  withBrowser,
} from "@plugins/framework/plugins/tooling/plugins/e2e-harness/e2e";
import type { E2eScript } from "@plugins/framework/plugins/tooling/plugins/e2e-harness/core";

export const e2e = {
  kind: "test",
  target: "build",
  writes: false,
  run: {
    manual: ["stateful"],
    why: "Needs enough saved place tags to scroll the sidebar's tree.",
  },
} satisfies E2eScript;

const TREE = "[data-tag-picker]";

await withBrowser(async (h) => {
  const { page } = await h.session({ viewport: { width: 1440, height: 650 } });
  await page.goto(pathUrl("/places"));
  await page
    .locator(`${TREE} [data-tree-id]`)
    .first()
    .waitFor({ timeout: 30_000 });
  await page.waitForTimeout(1500);

  const read = () =>
    page.evaluate((tree) => {
      const picker = document.querySelector(tree)!;
      const s = picker.closest<HTMLElement>("[data-scroll-owned]")!;
      const box = s.getBoundingClientRect();
      return {
        at: s.scrollTop,
        max: s.scrollHeight - s.clientHeight,
        top: box.top,
        bottom: box.bottom,
        left: box.left,
        rows: [...picker.querySelectorAll("[data-tree-id]")].map((el) => {
          const r = el.getBoundingClientRect();
          return {
            id: el.getAttribute("data-tree-id")!,
            y: r.top,
            h: r.height,
          };
        }),
      };
    }, TREE);
  const wheelTo = async (want: number) => {
    const s = await read();
    await page.mouse.move(s.left + 100, (s.top + s.bottom) / 2);
    await page.mouse.wheel(0, want - s.at);
    await page.waitForTimeout(500);
  };
  /** Press a row; how far it moved on screen, and the header's change. */
  const press = async (id: string) => {
    const before = await read();
    const row = before.rows.find((r) => r.id === id)!;
    await page.mouse.click(before.left + 100, row.y + row.h / 2);
    await page.waitForTimeout(700);
    const after = await read();
    return {
      moved: after.rows.find((r) => r.id === id)!.y - row.y,
      // What the header took the tree up by, past what it had scrolled.
      excused: Math.max(0, before.top - after.top - before.at),
      from: before.at,
      to: after.at,
    };
  };

  const { max } = await read();
  if (max < 200)
    throw new Error(`the tag tree scrolls by ${max} px only: too few tags`);
  // Where the tree is scrolled between the pick and the unpick.
  for (const by of [0, 60, -60, -999]) {
    await wheelTo(100);
    const s = await read();
    // A row that stays in view through every scroll below.
    const row = s.rows.find((r) => r.y >= s.top + 170)!;
    const picked = await press(row.id);
    if (Math.abs(picked.moved) > 1)
      throw new Error(`picked: the row moved ${picked.moved} px`);
    if (by !== 0) await wheelTo(Math.max(0, picked.to + by));
    const now = await read();
    const at = now.rows.find((r) => r.id === row.id)!;
    if (at.y < now.top || at.y + at.h > now.bottom)
      throw new Error(`scrolled by ${by}: the picked row left the view`);
    const un = await press(row.id);
    if (Math.abs(un.moved) > un.excused + 1)
      throw new Error(
        `scrolled by ${by}, unpicked: the row moved ${un.moved} px (scrollTop ${un.from} → ${un.to}, ${un.excused} px excused)`,
      );
    console.log(
      `✓ scrolled by ${by}, unpicked: moved ${un.moved} px (${un.excused} excused)`,
    );
  }
});
