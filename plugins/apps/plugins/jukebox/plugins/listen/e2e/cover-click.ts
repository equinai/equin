/**
 * A click on a shelf's cover starts the song without flashing the button's
 * loading look: every frame after the click is read for the spinner, the
 * dimming and the picture's box, and the time the click's write took is printed.
 * The play queue is put back as it was.
 *
 *   ./equin run plugins/apps/plugins/jukebox/plugins/listen/e2e/cover-click.ts
 */
import {
  openDeployDb,
  pathUrl,
  report,
  withBrowser,
} from "@plugins/framework/plugins/tooling/plugins/e2e-harness/e2e";
import type { E2eScript } from "@plugins/framework/plugins/tooling/plugins/e2e-harness/core";

export const e2e = {
  kind: "test",
  target: "build",
  writes: true,
  run: {
    manual: ["stateful"],
    why: "Needs a library with saved songs; starts the shared play queue and puts it back.",
  },
} satisfies E2eScript;

const CLICKS = 6;

type Playback = { queue: unknown; active: unknown };

await withBrowser(async (h) => {
  const r = report("jukebox — a click on a cover");
  const db = openDeployDb();
  const [before] = await db.query<Playback>(
    "SELECT queue, active FROM jukebox_playback",
  );
  const { page } = await h.session({ viewport: { width: 1400, height: 900 } });
  try {
    await page.goto(pathUrl("/jukebox"));
    const covers = page.locator('button[aria-label^="Play "]:has(img)');
    await covers.first().waitFor();
    await page.waitForTimeout(1500);
    for (let i = 0; i < CLICKS; i++) {
      const cover = covers.nth(i % 3);
      await cover.scrollIntoViewIfNeeded();
      // Every frame from the click until the button has been idle again.
      const seen = cover.evaluate(
        (el, ms) =>
          new Promise<{
            busyMs: number;
            shownMs: number;
            dimmed: boolean;
            moved: boolean;
          }>((done) => {
            const img = el.querySelector("img")!;
            const box = () => {
              const b = img.parentElement!.getBoundingClientRect();
              return `${b.left},${b.width},${b.height}`;
            };
            const rest = box();
            let from = 0;
            let busyMs = 0;
            let shownMs = 0;
            let shownFrom = 0;
            let dimmed = false;
            let moved = false;
            const frame = () => {
              const now = performance.now();
              if (el.hasAttribute("data-loading")) busyMs = now - from;
              if (el.querySelector(".animate-spin") !== null) {
                shownFrom ||= now;
                shownMs = now - shownFrom + 1;
              }
              if (getComputedStyle(el).opacity !== "1") dimmed = true;
              if (box() !== rest) moved = true;
              if (now - from < ms) requestAnimationFrame(frame);
              else done({ busyMs, shownMs, dimmed, moved });
            };
            el.addEventListener(
              "click",
              () => {
                from = performance.now();
                requestAnimationFrame(frame);
              },
              { once: true, capture: true },
            );
          }),
        600,
      );
      await cover.click();
      const look = await seen;
      const detail = JSON.stringify(look);
      r.ok(
        "no loading look for a quick write, never a flash of it for a slow one",
        look.shownMs === 0 || (look.busyMs > 120 && look.shownMs > 1),
        detail,
      );
      r.ok("the picture keeps its box", !look.moved, detail);
    }
  } finally {
    await page.close();
    if (before !== undefined) {
      await db.query(
        `UPDATE jukebox_playback
         SET queue = $1, active = $2, revision = revision + 1`,
        [JSON.stringify(before.queue), JSON.stringify(before.active)],
      );
    }
  }
});
