/**
 * The live demo where the browser cannot start the host's frame-serving Service
 * Worker (`/artifacts/<host>/frames-sw.js`) — the visitor's network dropping
 * its script (report-1794609421-fk1a49), and each way we could serve a bad one.
 *
 * Each case answers the script's requests its own way, in a fresh context:
 *
 *  - `dropped`: every request fails, as on a lost network;
 *  - `once`: only the first one fails;
 *  - `stalled`: it is never answered;
 *  - `missing`: a 404;
 *  - `html`: a page in place of the script;
 *  - `throws`: a script that throws as it evaluates;
 *  - `served`: the build's own script (the control).
 *
 * In every case the demo boots (the Agent Manager renders), with no unhandled
 * rejection. Then a prototype's canvas either shows its document (`once`,
 * `served`) or says why it cannot; and the failure reaches the page's server
 * as what it is: `FrameWorkerUnreachable` for the visitor's network,
 * `FrameWorkerLate` for a script that never came, an uncaught
 * `FrameWorkerError` for ours.
 *
 * Manual only — nothing runs this automatically.
 *   ./equin run plugins/apps/plugins/website/plugins/landing/plugins/screenshot/e2e/frames-refused.ts [--case dropped] [--out /tmp/demo-frames-refused] [--headed]
 */
import type { Route } from "playwright";
import {
  arg,
  pathUrl,
  report,
  snap,
  withBrowser,
} from "@plugins/framework/plugins/tooling/plugins/e2e-harness/e2e";
import { waitFor } from "@plugins/framework/plugins/tooling/plugins/e2e-harness/plugins/page-ready/core";
import { pickFromLauncher } from "@plugins/apps-core/plugins/app-launcher/e2e";
import { canvasFrameSelector } from "@plugins/apps/plugins/prototypes/plugins/canvas/core";
import {
  AGENT_MANAGER_LOCATION,
  bootDemo,
  demoPath,
  embedRoot,
  MARKER,
  RENDER_TIMEOUT_MS,
} from "./internal/demo-pages";
import type { E2eScript } from "@plugins/framework/plugins/tooling/plugins/e2e-harness/core";

export const e2e = {
  kind: "test",
  target: "build",
  writes: false,
  run: {
    manual: ["external-effects"],
    why: "It breaks the demo's Service Worker script on purpose, so the deploy it opens files real reports.",
  },
} satisfies E2eScript;

const OUT = arg("out") ?? "/tmp/demo-frames-refused";
const PROTOTYPE = "Family Recipes";

interface Case {
  /** Answers the `n`th request (from 1) for the script. */
  answer(route: Route, n: number): Promise<void>;
  /** What the page's server hears, or null when frames are served. */
  reported:
    "FrameWorkerUnreachable" | "FrameWorkerLate" | "FrameWorkerError" | null;
}

const CASES: Record<string, Case> = {
  served: { answer: (route) => route.continue(), reported: null },
  dropped: {
    answer: (route) => route.abort("connectionreset"),
    reported: "FrameWorkerUnreachable",
  },
  once: {
    answer: (route, n) =>
      n === 1 ? route.abort("connectionreset") : route.continue(),
    reported: null,
  },
  stalled: {
    answer: () => Promise.resolve(),
    reported: "FrameWorkerLate",
  },
  missing: {
    answer: (route) => route.fulfill({ status: 404, body: "not found" }),
    reported: "FrameWorkerError",
  },
  html: {
    answer: (route) =>
      route.fulfill({ contentType: "text/html", body: "<p>not a script</p>" }),
    reported: "FrameWorkerError",
  },
  throws: {
    answer: (route) =>
      route.fulfill({
        contentType: "text/javascript",
        body: 'throw new Error("broken frames-sw");',
      }),
    reported: "FrameWorkerError",
  },
};

const only = arg("case");
if (only !== undefined && !(only in CASES))
  throw new Error(`--case ${only}: one of ${Object.keys(CASES).join(", ")}`);

const r = report(
  "website · the live demo without its frame-serving Service Worker",
);

/** How many cases boot a demo at once: each is a whole server in a worker. */
const AT_ONCE = 2;

await withBrowser(async (h) => {
  const left = Object.entries(CASES).filter(
    ([name]) => only === undefined || name === only,
  );
  const next = async (): Promise<void> => {
    const taken = left.shift();
    if (taken === undefined) return;
    const [name, { answer, reported }] = taken;
    const { context, page, captured } = await h.session({ label: name });
    try {
      let asked = 0;
      await context.route(/\/frames-sw\.js$/, (route) =>
        answer(route, ++asked),
      );
      const posted: string[] = [];
      page.on("request", (req) => {
        const body = req.postData();
        if (req.method() === "POST" && body !== null) posted.push(body);
      });
      const bootLines: string[] = [];
      page.on("console", (m) => {
        if (m.text().includes("[demo-scope]")) bootLines.push(m.text());
      });

      const from = Date.now();
      const booted = await bootDemo(
        page,
        pathUrl(demoPath(AGENT_MANAGER_LOCATION)),
        { marker: MARKER, timeoutMs: RENDER_TIMEOUT_MS },
      ).then(
        () => ({ ok: true, why: "" }),
        (err: unknown) => ({ ok: false, why: String(err).slice(0, 200) }),
      );
      r.ok(
        `${name}: the demo boots`,
        booted.ok,
        `${Date.now() - from} ms, script asked ${asked}×; ${booted.why}`,
      );
      await snap(page, OUT, `${name}-1-boot`, { allowBlank: true });
      for (const e of captured.pageErrors) r.note(`${name}: page error: ${e}`);
      for (const l of bootLines)
        r.note(`${name}: ${/frames [^;)]*/.exec(l)?.[0] ?? l.slice(0, 200)}`);
      r.ok(`${name}: the script was asked for`, asked > 0, String(asked));
      if (!booted.ok) return await next();

      await pickFromLauncher(embedRoot(page), /Prototypes/);
      await embedRoot(page)
        .locator("[data-row-key]")
        .filter({ hasText: PROTOTYPE })
        .first()
        .click();
      const canvas = page.locator(canvasFrameSelector({ letter: "A" })).first();
      await canvas.waitFor({ timeout: RENDER_TIMEOUT_MS });
      if (reported === null) {
        const cards = page
          .frameLocator(`${canvasFrameSelector()} iframe:not([aria-hidden])`)
          .locator(".card");
        const drawn = await waitFor(
          () => cards.count(),
          (n) => n > 0,
          { timeoutMs: RENDER_TIMEOUT_MS },
        );
        r.ok(
          `${name}: the prototype's document is served`,
          drawn.ok,
          `${drawn.value} cards`,
        );
      } else {
        const said = await waitFor(
          () => canvas.innerText(),
          (t) => /reload the page/i.test(t),
          { timeoutMs: RENDER_TIMEOUT_MS },
        );
        r.ok(
          `${name}: the canvas says its content could not load`,
          said.ok,
          said.value.slice(0, 300),
        );
        const heard = await waitFor(
          () =>
            Promise.resolve(posted.find((p) => p.includes(reported)) ?? null),
          (p) => p !== null,
          { timeoutMs: 15_000 },
        );
        r.ok(
          `${name}: reported as ${reported}`,
          heard.ok,
          (heard.value ?? posted.map((p) => p.slice(0, 200)).join(" | ")).slice(
            0,
            600,
          ),
        );
      }
      await snap(page, OUT, `${name}-2-canvas`, { allowBlank: true });
      // Ours is thrown to the page's error handler, on purpose.
      r.eq(
        `${name}: no page error but our own`,
        captured.pageErrors.filter(
          (e) =>
            !(reported === "FrameWorkerError" && e.includes("frame serving:")),
        ),
        [],
      );
    } finally {
      await context.close();
    }
    await next();
  };
  await Promise.all(Array.from({ length: AT_ONCE }, next));
});

await r.finish();
