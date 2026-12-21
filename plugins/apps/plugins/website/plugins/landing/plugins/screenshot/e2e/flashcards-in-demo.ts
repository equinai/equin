/**
 * Flashcards runs in the demo on the browser worker
 * (research/2026-12-11-apps-website-flashcards-in-demo.md).
 *
 * On the homepage's live demo (`/about`), it:
 *
 *  1. opens the launcher inside the embed and picks Flashcards: Home lists
 *     Demo's three decks (`website/demos/workspace`'s `demoFlashcards`);
 *  2. plays a Toki Pona round: a card draws (a Toki Pona face), reveals,
 *     and the Ask bubble says asking needs the computer; a few answers are
 *     recorded by the worker;
 *  3. plays a World flags round: its first card asks a flag (the deck's
 *     default Show), drawn as an image at a real size, and revealed names
 *     the country and its capital;
 *
 * and asserts, throughout, the demo's rule (`internal/page-origin.ts`): no
 * page-origin `/api/…` request from inside the demo, no page socket, no page
 * or console error, and every third-party host reached is declared.
 *
 *   ./equin run plugins/apps/plugins/website/plugins/landing/plugins/screenshot/e2e/flashcards-in-demo.ts [--out /tmp/demo-flashcards] [--site --composition website] [--headed]
 */
import type { Locator, Page, WebSocket } from "playwright";
import { pickFromLauncher } from "@plugins/apps-core/plugins/app-launcher/e2e";
import { externalHosts } from "@plugins/apps/plugins/website/plugins/demos/plugins/workspace/e2e";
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

const OUT = arg("out") ?? "/tmp/demo-flashcards";
/** Drive the standalone website's live demo (the `website` composition) instead of main's `/about`. */
const SITE = flag("site");

const DECKS = ["Portuguese for Lisbon", "Toki Pona", "World flags"];
/** How long an app swap, a worker read or a round's start gets. */
const RENDER_TIMEOUT_MS = 30_000;
const CARD = ".fc-card";
const HOME_MARKER = '[data-app-embed="flashcards"] .fc-deck';

function embedRoot(page: Page): Locator {
  return page.locator("[data-app-embed]").first();
}
async function deckNames(page: Page): Promise<string[]> {
  return await embedRoot(page)
    .locator(".fc-deck")
    .evaluateAll((els) => els.map((el) => el.getAttribute("data-name") ?? ""));
}

await withBrowser(async (h) => {
  const r = report(
    `demo: Flashcards on the browser worker${SITE ? " (the website's live demo)" : ""}`,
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
  const play = async (deck: string): Promise<void> => {
    await embedRoot(page)
      .locator(`.fc-deck[data-name="${deck}"] .fc-play`)
      .first()
      .click();
    await page.locator(CARD).first().waitFor({ timeout: RENDER_TIMEOUT_MS });
  };
  const reveal = async (): Promise<void> => {
    await page.keyboard.press("Space");
    await page
      .locator(`${CARD}[data-revealed]`)
      .first()
      .waitFor({ timeout: RENDER_TIMEOUT_MS });
  };
  const backHome = async (): Promise<void> => {
    page.off("websocket", onSocket);
    await page.goto(pathUrl(demoPath("/flashcards")));
    await enterDemo(page, { marker: HOME_MARKER });
    page.on("websocket", onSocket);
  };

  // ── 1. launcher → Flashcards: Demo's three decks ────────────────────────
  r.ok(
    "the launcher offers Flashcards",
    await pickFromLauncher(embedRoot(page), /^\s*Flashcards\s*$/),
  );
  await renders(
    "Home lists Demo's three decks",
    async () => (await deckNames(page)).sort(),
    (names) => JSON.stringify(names) === JSON.stringify(DECKS),
  );
  await renders(
    "each deck offers Play",
    () => embedRoot(page).locator(".fc-deck .fc-play").count(),
    (n) => n === DECKS.length,
  );
  r.ok("the page stays on the demo", onDemoPage(page.url()), page.url());
  await snap(page, OUT, "1-home");

  // ── 2. a Toki Pona round: drawn, revealed, answered; Ask says why not ───
  await play("Toki Pona");
  await renders(
    "the card draws its Toki Pona face",
    () => page.locator(`${CARD} .fc-tp-face`).count(),
    (n) => n > 0,
  );
  await reveal();
  const ask = page.locator(".fc-ask-btn").first();
  r.eq(
    "the Ask bubble is drawn disabled",
    await ask.getAttribute("aria-disabled"),
    "true",
  );
  r.ok(
    "it says asking needs the computer",
    /^Asking about a card isn't available/.test(
      (await ask.getAttribute("title")) ?? "",
    ),
    (await ask.getAttribute("title")) ?? undefined,
  );
  await snap(page, OUT, "2-toki-pona-revealed");
  const segsBefore = await page.locator(".fc-segs i[data-state]").count();
  await page.keyboard.press("3");
  for (let i = 0; i < 2; i++) {
    await page
      .locator(`${CARD}:not([data-revealed])`)
      .first()
      .waitFor({ timeout: RENDER_TIMEOUT_MS });
    await reveal();
    await page.keyboard.press("3");
  }
  await renders(
    "the worker records the answers (the progress segments fill)",
    () => page.locator(".fc-segs i[data-state]").count(),
    (n) => n >= segsBefore + 3,
  );

  // ── 3. a World flags round: a flag asked, then country and capital ─────
  await backHome();
  await play("World flags");
  await renders(
    "the question is a flag, drawn at a real size",
    () =>
      page
        .locator(`${CARD}:not([data-revealed]) img.fc-image`)
        .evaluateAll((imgs) =>
          imgs.some(
            (img) =>
              (img as HTMLImageElement).complete &&
              img.getBoundingClientRect().width > 100,
          ),
        ),
    (drawn) => drawn,
  );
  await snap(page, OUT, "3-flag-question");
  await reveal();
  await renders(
    "revealed, the card names the country and its capital",
    () => page.locator(`${CARD}[data-revealed] .fc-text`).count(),
    (n) => n >= 2,
  );
  await snap(page, OUT, "3-flag-revealed");

  // ── assertions ──────────────────────────────────────────────────────────
  page.off("websocket", onSocket);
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
