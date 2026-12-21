/**
 * Image Studio runs in the demo on the browser worker
 * (research/2026-12-10-global-image-studio-in-browser-demo.md, Part 2).
 *
 * On the homepage's live demo (`/about`), it:
 *
 *  1. opens the launcher inside the embed and picks Image Studio: the gallery
 *     lists exactly Demo's images (`website/demos/workspace`'s
 *     `story/core/internal/images.ts`, `DEMO_IMAGES`), read from the worker;
 *  2. shows the prompt bar whole — its model chip naming a catalog model,
 *     the Generate button — with its field and Generate disabled, the field
 *     saying generating needs the computer (the conversation composer's
 *     unavailable send); no connect screen;
 *  3. opens a picture in the viewer: its bytes load (an on-read blob of the
 *     snapshot, fetched the first time), and Remix says why it cannot run;
 *  4. reloads the page: the gallery lists the same images.
 *
 * And asserts, throughout, the demo's rule (`internal/page-origin.ts`): no
 * page-origin `/api/…` request issued from inside the demo, no page socket,
 * no page or console error, and every request to another origin goes to a
 * host a scoped plugin declares.
 *
 * `--site` drives the standalone website's live demo (a build of the
 * `website` composition) instead of main's `/about`.
 *
 *   ./equin run plugins/apps/plugins/website/plugins/landing/plugins/screenshot/e2e/image-studio-in-demo.ts [--out /tmp/demo-images] [--site --composition website] [--headed]
 */
import type { Locator, Page, WebSocket } from "playwright";
import { pickFromLauncher } from "@plugins/apps-core/plugins/app-launcher/e2e";
import { externalHosts } from "@plugins/apps/plugins/website/plugins/demos/plugins/workspace/e2e";
import { DEMO_IMAGES } from "@plugins/apps/plugins/website/plugins/demos/plugins/workspace/plugins/story/core";
import {
  arg,
  flag,
  pathUrl,
  report,
  snap,
  tapSharedWorkerRequests,
  withBrowser,
} from "@plugins/framework/plugins/tooling/plugins/e2e-harness/e2e";
import {
  waitFor,
  waitForNetworkIdle,
  type Settled,
} from "@plugins/framework/plugins/tooling/plugins/e2e-harness/plugins/page-ready/core";
import {
  AGENT_MANAGER_LOCATION,
  bootDemo,
  demoPath,
  enterDemo,
  MARKER,
  onDemoPage,
} from "./internal/demo-pages";
import { watchPageOrigin } from "./internal/page-origin";
import type { E2eScript } from "@plugins/framework/plugins/tooling/plugins/e2e-harness/core";

export const e2e = {
  kind: "test",
  target: "build",
  writes: false,
  run: "auto",
} satisfies E2eScript;

const OUT = arg("out") ?? "/tmp/demo-images";
/** Drive the standalone website's live demo (the `website` composition) instead of main's `/about`. */
const SITE = flag("site");

/** Demo's images, by id, newest send first (the gallery's order). */
const IMAGE_IDS: readonly string[] = [...DEMO_IMAGES.sends]
  .sort((a, b) => a.sentAgoMs - b.sentAgoMs)
  .flatMap((send) =>
    send.variants.flatMap((v) => v.images.map((image) => image.id)),
  );
/** The picture opened in the viewer: the newest one. */
const OPENED = IMAGE_IDS[0]!;

/** How long an app swap, a worker read or a picture's load gets. */
const RENDER_TIMEOUT_MS = 30_000;
/** What shows once the gallery has drawn its tiles in the demo. */
const GALLERY_MARKER = '[data-app-embed="image-studio"] [data-row-key]';

function embedRoot(page: Page): Locator {
  return page.locator("[data-app-embed]").first();
}
/** The tiles the gallery draws, by image id. */
async function tileIds(page: Page): Promise<string[]> {
  return await embedRoot(page)
    .locator("[data-row-key]:not([data-page-placeholder])")
    .evaluateAll((els) =>
      els.map((el) => el.getAttribute("data-row-key") ?? ""),
    );
}

await withBrowser(async (h) => {
  const r = report(
    `demo: Image Studio on the browser worker${SITE ? " (the website's live demo)" : ""}`,
  );
  const worker = await tapSharedWorkerRequests(h.browser);
  const { page, captured } = await h.session({
    viewport: { width: 1440, height: 900 },
  });

  await bootDemo(page, pathUrl(demoPath(AGENT_MANAGER_LOCATION)), {
    marker: MARKER,
  });
  await waitForNetworkIdle(page);
  const origin = new URL(page.url()).origin;
  const declared = new Set(externalHosts.map((x) => x.host));

  const pageRequests = watchPageOrigin(page, r);
  const openedSockets: string[] = [];
  const onSocket = (ws: WebSocket): void => {
    openedSockets.push(new URL(ws.url()).pathname);
  };
  page.on("websocket", onSocket);

  const renders = async <T>(
    name: string,
    read: () => Promise<T>,
    ok: (value: T) => boolean,
    timeoutMs = RENDER_TIMEOUT_MS,
  ): Promise<Settled<T>> => {
    const settled = await waitFor(read, ok, { timeoutMs });
    r.ok(
      name,
      settled.ok,
      `${JSON.stringify(settled.value)} (waited ${settled.waitedMs} ms)`,
    );
    return settled;
  };
  const sameSet = (a: readonly string[], b: readonly string[]) =>
    a.length === b.length && a.every((x) => b.includes(x));

  // ── 1. launcher → Image Studio: the gallery DEMO_IMAGES predicts ────────
  r.ok(
    "the launcher offers Image Studio",
    await pickFromLauncher(embedRoot(page), /^\s*Image Studio\s*$/),
  );
  await renders(
    "the embed switches to Image Studio",
    () => embedRoot(page).getAttribute("data-app-embed"),
    (id) => id === "image-studio",
  );
  await renders(
    `the gallery lists DEMO_IMAGES' ${IMAGE_IDS.length} images`,
    () => tileIds(page),
    (ids) => sameSet(ids, IMAGE_IDS),
  );
  r.ok("the page stays on the demo", onDemoPage(page.url()), page.url());

  // ── 2. the prompt bar, disabled, says generating needs the computer ─────
  const field = embedRoot(page).getByRole("textbox", {
    name: "Describe a new image",
  });
  await renders(
    "the prompt bar is drawn",
    () => field.count(),
    (n) => n === 1,
  );
  r.ok("its field is disabled", await field.isDisabled());
  r.ok(
    "its field says generating needs the computer",
    /^Generating images isn't available/.test(
      (await field.getAttribute("placeholder")) ?? "",
    ),
    (await field.getAttribute("placeholder")) ?? undefined,
  );
  const generate = embedRoot(page).getByRole("button", { name: "Generate" });
  r.ok("Generate is disabled", await generate.isDisabled());
  const modelChip = embedRoot(page).getByRole("button", {
    name: /^Image model: /,
  });
  r.ok(
    "the model chip names a catalog model",
    (await modelChip.count()) === 1 &&
      !/: $/.test((await modelChip.getAttribute("aria-label")) ?? ""),
    (await modelChip.getAttribute("aria-label")) ?? undefined,
  );
  r.eq(
    "no connect screen",
    await embedRoot(page)
      .getByText(/^Connect /)
      .count(),
    0,
  );
  await snap(page, OUT, "1-gallery");

  // ── 3. a picture opens in the viewer, its bytes loaded ──────────────────
  await embedRoot(page)
    .locator(`[data-row-key="${OPENED}"] img`)
    .first()
    .click();
  const viewer = page.getByRole("dialog", { name: /^Image viewer:/ });
  await viewer.waitFor({ timeout: RENDER_TIMEOUT_MS });
  await renders(
    "the viewer draws the picture (its bytes loaded from the worker)",
    () =>
      viewer.locator("img").evaluateAll((imgs) =>
        imgs.some((img) => {
          const el = img as HTMLImageElement;
          return el.complete && el.naturalWidth > 0;
        }),
      ),
    (loaded) => loaded,
  );
  const remix = viewer.getByRole("button", { name: /^Remix/ }).first();
  r.ok("Remix is offered disabled", await remix.isDisabled());
  await remix.hover();
  await renders(
    "its tooltip says why: generating needs the computer",
    () => page.getByText(/^Remix: Generating images isn't available/).count(),
    (n) => n > 0,
  );
  await snap(page, OUT, "2-viewer");
  await page.keyboard.press("Escape");
  await viewer.waitFor({ state: "detached" });

  // ── 4. reload: the same gallery ─────────────────────────────────────────
  page.off("websocket", onSocket);
  await page.goto(pathUrl(demoPath("/images")));
  await enterDemo(page, { marker: GALLERY_MARKER });
  page.on("websocket", onSocket);
  await renders(
    "after a reload, the gallery lists the same images",
    () => tileIds(page),
    (ids) => sameSet(ids, IMAGE_IDS),
  );
  await snap(page, OUT, "3-reloaded");
  r.ok("the page stays on the demo", onDemoPage(page.url()), page.url());
  page.off("websocket", onSocket);

  // ── assertions ──────────────────────────────────────────────────────────
  await pageRequests.finish();
  r.eq("the page opened no socket of its own", openedSockets, []);
  const workerHosts = worker.requests
    .map((req) => new URL(req.url))
    .filter((url) => url.origin !== origin && url.protocol.startsWith("http"))
    .map((url) => url.host);
  const reached = [
    ...new Set([...pageRequests.offOrigin.map((o) => o.host), ...workerHosts]),
  ].sort();
  r.note(`third-party hosts reached: ${reached.join(", ") || "none"}`);
  r.eq(
    "every third-party host reached is declared (ExternalHosts.Declare)",
    reached.filter((host) => !declared.has(host)),
    [],
  );
  r.eq("no page errors", captured.pageErrors, []);
  r.eq("no console errors", captured.consoleErrors, []);
  await worker.stop();
  await r.finish();
});
