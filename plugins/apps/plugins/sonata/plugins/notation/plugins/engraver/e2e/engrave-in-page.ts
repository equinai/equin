// Engraves MusicXML files in the browser, through the engraver's exhibit, and
// reports for each: how long the sheet took to open and to follow a new width,
// and the longest the page was blocked meanwhile. Then draws every line and
// compares the ink extent the worker computed with the browser's own getBBox().
//
// Usage:
//   ./equin run plugins/apps/plugins/sonata/plugins/notation/plugins/engraver/e2e/engrave-in-page.ts \
//     [--out <prefix>] <file.musicxml> [<file.musicxml> …]
//
// Files are arguments because real pieces are not ours to commit.

import { basename } from "node:path";
import {
  arg,
  pathUrl,
  report,
  usage,
  withBrowser,
} from "@plugins/framework/plugins/tooling/plugins/e2e-harness/e2e";
import type { E2eScript } from "@plugins/framework/plugins/tooling/plugins/e2e-harness/core";

export const e2e = {
  kind: "test",
  target: "build",
  writes: false,
  run: {
    manual: ["arguments", "timing"],
    why: "Engraves the MusicXML files it is given and bounds how long the page is blocked.",
  },
} satisfies E2eScript;

/** The longest the page may be blocked by opening or resizing a sheet. */
const MAX_BLOCK_MS = 200;
/** What the worker's extent may differ by from getBBox(), in sheet units (a staff space is 180). */
const MAX_EXTENT_ERROR = 90;
/** The room the worker leaves round the ink (`INK_ROOM` in read-svg.ts). */
const INK_ROOM = 70;

const files = process.argv.slice(2).filter((a) => /\.(musicxml|xml)$/.test(a));
if (files.length === 0)
  usage("engrave-in-page.ts [--out <prefix>] <file.musicxml> …");
const out = arg("out");

// The page-side recorder. `task` is the longest task the page ran (Chromium
// reports those over 50 ms), which the bound is on. `max` is the longest gap
// between timer ticks: it also grows when the machine is busy with other work
// (about 40 ms on an idle page), so it is printed, not bounded.
type Recorder = Window & {
  __gap?: { max: number; last: number; task: number };
  __resized?: boolean;
};

await withBrowser(async (h) => {
  const r = report("engrave in page");
  for (const file of files) {
    const name = basename(file).replace(/\.\w+$/, "");
    const { page, context } = await h.session({
      viewport: { width: 1200, height: 900 },
    });
    await page.goto(pathUrl("/debug/exhibit-stage/sonata-engraver/file"));
    const input = page.getByLabel("MusicXML file");
    await input.waitFor();
    await page.evaluate(() => {
      const w = window as Recorder;
      w.__gap = { max: 0, last: performance.now(), task: 0 };
      new PerformanceObserver((list) => {
        for (const e of list.getEntries())
          w.__gap!.task = Math.max(w.__gap!.task, e.duration);
      }).observe({ type: "longtask" });
      const tick = () => {
        const g = w.__gap!;
        const now = performance.now();
        g.max = Math.max(g.max, now - g.last);
        g.last = now;
        setTimeout(tick, 0);
      };
      tick();
    });
    // The page's own start is not the sheet's cost: wait for a quiet second.
    await page.waitForFunction(
      () => {
        const w = window as Recorder & { __quiet?: number };
        const g = w.__gap!;
        if (w.__quiet === undefined || g.max > 50) {
          w.__quiet = performance.now();
          g.max = 0;
        }
        return performance.now() - w.__quiet > 1000;
      },
      undefined,
      { timeout: 30_000 },
    );
    const settle = async (act: () => Promise<void>) => {
      await page.evaluate(() => {
        (window as Recorder).__gap = {
          max: 0,
          last: performance.now(),
          task: 0,
        };
      });
      const t = performance.now();
      await act();
      await page.locator('[data-sheet="ready"]').waitFor({ timeout: 60_000 });
      const ms = performance.now() - t;
      // One more frame, so drawing the lines counts, and the recorder hears of it.
      await page.evaluate(
        () =>
          new Promise((done) =>
            requestAnimationFrame(() => setTimeout(done, 100)),
          ),
      );
      const { task, max } = await page.evaluate(
        () => (window as Recorder).__gap!,
      );
      return {
        ms: Math.round(ms),
        blocked: Math.round(task),
        gap: Math.round(max),
      };
    };

    const opened = await settle(() => input.setInputFiles(file));
    // Recorded, not polled for: a small piece is through it in a few frames.
    await page.evaluate(() => {
      const sheet = document.querySelector<HTMLElement>("[data-sheet]")!;
      new MutationObserver(() => {
        if (sheet.dataset.sheet === "resizing")
          (window as Recorder).__resized = true;
      }).observe(sheet, { attributeFilter: ["data-sheet"] });
    });
    const resized = await settle(async () => {
      await page.setViewportSize({ width: 800, height: 900 });
      await page.waitForFunction(() => (window as Recorder).__resized === true);
    });
    console.log(
      `${name}: open ${opened.ms} ms (longest task ${opened.blocked}, gap ${opened.gap}), resize ${resized.ms} ms (longest task ${resized.blocked}, gap ${resized.gap})`,
    );
    r.ok(
      `${name}: the page is never blocked ${MAX_BLOCK_MS} ms`,
      Math.max(opened.blocked, resized.blocked) < MAX_BLOCK_MS,
      `open ${opened.blocked} ms, resize ${resized.blocked} ms`,
    );

    if (out !== undefined)
      await page.screenshot({ path: `${out}-${name}.png` });
    await page.getByLabel("Every line").check();
    const errors = await page.evaluate(async (room) => {
      await document.fonts.ready;
      return [
        ...document.querySelectorAll<SVGSVGElement>("svg.sonata-sheet-ink"),
      ].map((svg) => {
        const box = svg.querySelector<SVGGElement>("g.system")!.getBBox();
        const view = svg.viewBox.baseVal;
        // Positive: ink outside what the worker said.
        return Math.max(
          view.y + room - box.y,
          box.y + box.height - (view.y + view.height - room),
        );
      });
    }, INK_ROOM);
    const worst = Math.max(...errors);
    r.ok(
      `${name}: no ink outside its line's extent (${errors.length} lines)`,
      errors.length > 0 && worst <= MAX_EXTENT_ERROR,
      `worst ${Math.round(worst)} sheet units`,
    );
    await context.close();
  }
  await r.finish();
});
