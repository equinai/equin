/**
 * Jukebox runs in the demo on the browser worker.
 *
 * On the homepage's live demo (`/about`), it:
 *
 *  1. opens the launcher inside the embed and picks Jukebox: Home draws;
 *  2. opens All songs: Demo's library is listed (`website/demos/workspace`'s
 *     `DEMO_JUKEBOX`);
 *  3. opens the Inbox and adds a song by its link: the worker asks YouTube's
 *     oEmbed for its title, and the song lands in the Inbox;
 *  4. plays a song, then another: YouTube's player holds the one clicked, and
 *     no other plays (the page's own Jukebox, where it has one). Last, after
 *     the demo's rule is asserted, since YouTube's frame loads hosts of its own;
 *
 * and asserts, up to the play, the demo's rule (`internal/page-origin.ts`): no
 * page-origin `/api/…` request from inside the demo, no page socket, no page
 * or console error, and every third-party host reached is declared.
 *
 *   ./equin run plugins/apps/plugins/website/plugins/landing/plugins/screenshot/e2e/jukebox-in-demo.ts [--out /tmp/demo-jukebox] [--site --composition website] [--headed]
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

const OUT = arg("out") ?? "/tmp/demo-jukebox";
/** Drive the standalone website's live demo (the `website` composition) instead of main's `/about`. */
const SITE = flag("site");

/** A YouTube video that is not in Demo's library (the first one ever uploaded). */
const NEW_SONG = {
  url: "https://www.youtube.com/watch?v=jNQXAC9IVRw",
  title: "Me at the zoo",
};
/** How long an app swap, a worker read or the player's start gets. */
const RENDER_TIMEOUT_MS = 30_000;
const APP_MARKER = '[data-app-embed="jukebox"]';

function embedRoot(page: Page): Locator {
  return page.locator("[data-app-embed]").first();
}

/** The video each of the page's YouTube players is playing (or buffering). */
async function playingVideos(page: Page): Promise<string[]> {
  const ids = await Promise.all(
    page
      .frames()
      .filter((f) => /^https:\/\/www\.youtube\.com\/embed/.test(f.url()))
      .map((f) =>
        f.evaluate(() => {
          const player = document.querySelector("#movie_player") as {
            getPlayerState?: () => number;
            getVideoData?: () => { video_id: string };
          } | null;
          const state = player?.getPlayerState?.();
          return state === 1 || state === 3
            ? (player?.getVideoData?.().video_id ?? null)
            : null;
        }),
      ),
  );
  return ids.filter((id) => id !== null);
}

await withBrowser(async (h) => {
  const r = report(
    `demo: Jukebox on the browser worker${SITE ? " (the website's live demo)" : ""}`,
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
  const text = (): Promise<string> => embedRoot(page).innerText();
  const open = async (route: string): Promise<void> => {
    page.off("websocket", onSocket);
    await page.goto(pathUrl(demoPath(route)));
    await enterDemo(page, { marker: APP_MARKER });
    page.on("websocket", onSocket);
  };

  // ── 1. launcher → Jukebox ───────────────────────────────────────────────
  r.ok(
    "the launcher offers Jukebox",
    await pickFromLauncher(embedRoot(page), /^\s*Jukebox\s*$/),
  );
  await renders("Home reads Demo's library", text, (t) =>
    /your library · 70 songs/i.test(t),
  );
  r.ok("the page stays on the demo", onDemoPage(page.url()), page.url());
  await waitForNetworkIdle(page);
  await snap(page, OUT, "1-home");

  // ── 2. All songs ────────────────────────────────────────────────────────
  await open("/jukebox/songs");
  await renders(
    "All songs lists the library",
    () => embedRoot(page).locator("[data-row-key]").count(),
    (n) => n >= 10,
  );
  await waitForNetworkIdle(page);
  await snap(page, OUT, "2-songs");

  // ── 3. the Inbox, and a song added by its link ──────────────────────────
  await open("/jukebox/inbox");
  await renders("the Inbox holds the unfiled songs", text, (t) =>
    t.includes("Radiohead - No Surprises"),
  );
  await embedRoot(page).getByLabel("Song link").fill(NEW_SONG.url);
  await embedRoot(page).getByRole("button", { name: "Add song" }).click();
  await renders(
    "a song added by its link lands in the Inbox, titled by YouTube",
    () =>
      embedRoot(page)
        .locator("[data-row-key]")
        .filter({ hasText: NEW_SONG.title })
        .count(),
    (n) => n === 1,
  );
  await waitForNetworkIdle(page);
  await snap(page, OUT, "3-inbox");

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

  // ── 4. a song plays through YouTube's embedded player ───────────────────
  // Asked of YouTube's own player: the bar names the demo's song whatever the
  // iframe holds, and a page around the demo may have a Jukebox of its own.
  const plays = async (title: string, videoId: string): Promise<void> => {
    // The cover's Play is the row's sibling, not its child: found by position.
    const rows = await embedRoot(page)
      .locator("[data-row-key]")
      .allInnerTexts();
    const at = rows.findIndex((row) => row.includes(title));
    if (at < 0) throw new Error(`no inbox row "${title}"`);
    await embedRoot(page).locator("[data-row-key]").nth(at).hover();
    await embedRoot(page)
      .locator('[data-contribution-id="apps.jukebox.inbox:play"] button')
      .nth(at)
      .click({ timeout: 5_000 });
    await renders(
      `"${title}" is the one video that plays`,
      () => playingVideos(page),
      (ids) => JSON.stringify(ids) === JSON.stringify([videoId]),
      15_000,
    );
  };
  await plays("Radiohead - No Surprises", "u5CVsCnxyXg");
  await plays("Joe Hisaishi - Merry-Go-Round of Life", "f7SS57LFPco");
  await snap(page, OUT, "4-playing");
  await r.finish();
});
