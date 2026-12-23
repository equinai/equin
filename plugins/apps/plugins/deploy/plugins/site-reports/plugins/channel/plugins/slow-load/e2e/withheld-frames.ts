/**
 * A page whose content is ready while the browser draws no frame says so: its
 * slow-page-load report is phase `no-frame`; one whose own thread held the
 * paint back stays `first-paint`, with the time it was held.
 *
 * A visible page with no frames cannot be asked of a windowless browser
 * directly, so a view transition whose update never settles, started before the
 * content commit, holds rendering (Chromium lets go after 4 s) while the thread
 * stays free. The automated browsers' reports are dropped at the intake.
 *
 *   ./equin build --composition website
 *   ./equin run plugins/apps/plugins/deploy/plugins/site-reports/plugins/channel/plugins/slow-load/e2e/withheld-frames.ts --composition website
 */
import type { Page, Request } from "playwright";
import {
  pathUrl,
  report,
  withBrowser,
} from "@plugins/framework/plugins/tooling/plugins/e2e-harness/e2e";
import { waitFor } from "@plugins/framework/plugins/tooling/plugins/e2e-harness/plugins/page-ready/core";
import type { E2eScript } from "@plugins/framework/plugins/tooling/plugins/e2e-harness/core";
import { SlowPageLoadPayloadSchema, type SlowPageLoadPayload } from "../core";

export const e2e = {
  kind: "test",
  target: { composition: "website" },
  writes: true,
  run: {
    manual: ["external-effects", "timing"],
    why: "Judges a page load by its frame timing; its reports are counted as drops.",
  },
} satisfies E2eScript;

/** Loads the page and returns the slow load it files. */
async function slowLoadOf(page: Page): Promise<SlowPageLoadPayload> {
  let filed: SlowPageLoadPayload | undefined;
  page.on("request", (req: Request) => {
    if (new URL(req.url()).pathname !== "/api/site-reports") return;
    const body = JSON.parse(req.postData() ?? "{}") as {
      reports?: { kind: string; message: string; data: unknown }[];
    };
    for (const r of body.reports ?? []) {
      if (r.kind !== "slow-page-load") continue;
      console.log(r.message);
      filed = SlowPageLoadPayloadSchema.parse(r.data);
    }
  });
  // A page with little work after its content: the hold is most of its wait.
  await page.goto(pathUrl("/privacy"), { waitUntil: "commit" });
  const sent = await waitFor(
    () => Promise.resolve(filed),
    (p) => p !== undefined,
    { timeoutMs: 40_000 },
  );
  if (sent.value === undefined) throw new Error("no slow-page-load was filed");
  return sent.value;
}

/** Holds the page's first paint back: its frames, or its own thread. */
async function holdPaint(
  page: Page,
  hold: "no-frames" | "busy-thread",
): Promise<void> {
  await page.addInitScript((how) => {
    const mark = performance.mark.bind(performance);
    performance.mark = (name, options) => {
      // Before the content: a transition first draws what the page shows.
      if (how === "no-frames" && name === "boot:module-eval") {
        const held = document.startViewTransition(() => new Promise(() => {}));
        // Let go by its timeout, which rejects both.
        void Promise.allSettled([
          held.ready,
          held.updateCallbackDone,
          held.finished,
        ]);
      }
      if (how === "busy-thread" && name === "boot:route-content-commit") {
        const until = performance.now() + 4_000;
        while (performance.now() < until);
      }
      return mark(name, options);
    };
  }, hold);
}

await withBrowser(async (h) => {
  const r = report("slow-load: a frame the browser withheld");
  const [withheld, busy] = await Promise.all([
    h.session({ label: "withheld" }),
    h.session({ label: "busy" }),
  ]);
  await holdPaint(withheld.page, "no-frames");
  await holdPaint(busy.page, "busy-thread");
  const [a, b] = await Promise.all([
    slowLoadOf(withheld.page),
    slowLoadOf(busy.page),
  ]);
  const seen = (p: SlowPageLoadPayload) => JSON.stringify(p.split?.frameless);

  r.eq("frames withheld by the browser: phase", a.phase, "no-frame");
  r.ok(
    "most of the stretch had the thread free",
    (a.split?.frameless?.freeMs ?? 0) > 2_000,
    seen(a),
  );
  r.eq("the page's own thread busy: phase", b.phase, "first-paint");
  r.ok(
    "the stretch is put down to the thread",
    (b.split?.frameless?.threadMs ?? 0) > 3_500 &&
      (b.split?.frameless?.freeMs ?? Infinity) < 1_000,
    seen(b),
  );
  await r.finish();
});
