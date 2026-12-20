/**
 * The extension's Jukebox section end to end: Chromium with this checkout's
 * built shell loaded unpacked, a tab on a YouTube watch URL inside an album
 * (a stand-in page — only its URL matters), then the popup opened as a page
 * of its own.
 *
 *   ./equin run plugins/companions/plugins/browser-extension/plugins/jukebox/e2e/save-probe.ts [--watch] [--out <dir>] [--video-url <a YouTube watch URL with a list=>]
 *
 * Asks YouTube for real, through equin's server: oEmbed for the video's
 * title, yt-dlp for the album's videos. Saves into this deploy's Jukebox and
 * takes everything it saved out again.
 *
 * Asserts: the section offers the song with a title read from YouTube; Save
 * puts it in the Inbox; Open in Jukebox opens the Inbox with the song in it;
 * the list is read, its videos save in one go and Undo takes them out; a new
 * popup shows the song as already in the Jukebox, and the list marks it and
 * leaves it out; Remove takes the song out.
 */
import { mkdir, mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  arg,
  browserDisplay,
  pathUrl,
  report,
  targetNamespace,
} from "@plugins/framework/plugins/tooling/plugins/e2e-harness/e2e";
import { ensureDepViaCli } from "@plugins/infra/plugins/deps/deps";
import { launchPersistentChromium } from "@plugins/infra/plugins/deps/plugins/playwright-browser/deps";
import { chromium } from "@plugins/infra/plugins/safe-fetch/plugins/browser-fetch/deps";
import { EXTENSION_ID } from "@plugins/companions/plugins/browser-extension/core";
import {
  browserExtensionRoot,
  SHELL_FOLDER,
} from "@plugins/companions/plugins/browser-extension/data-dirs";
import type { E2eScript } from "@plugins/framework/plugins/tooling/plugins/e2e-harness/core";

export const e2e = {
  kind: "test",
  target: "build",
  writes: true,
  run: {
    manual: ["native-helper", "external-effects"],
    why: "Loads this checkout's built browser extension unpacked into Chromium, and asks YouTube (oEmbed, a playlist read) for a real album.",
  },
} satisfies E2eScript;

/** An album's first track, as YouTube links it. */
const WATCH_URL = arg(
  "video-url",
  "https://www.youtube.com/watch?v=kG_2eWVZ1Uc&list=OLAK5uy_lPVTkpP2UwUckxuQ7c-mU41CBjeI6pZR0&index=1",
);
const TIMEOUT_MS = 60_000;
/** The first playlist read installs yt-dlp. */
const LIST_TIMEOUT_MS = 180_000;

const out = arg("out", "");
const r = report("browser extension: save a YouTube song to the Jukebox");
const shell = join(browserExtensionRoot(targetNamespace()), SHELL_FOLDER);
console.log(`shell: ${shell}`);

const installed = await ensureDepViaCli(chromium, {
  stdio: "inherit",
  grant: null,
});
const profile = await mkdtemp(join(tmpdir(), "equin-extension-jukebox-"));
const context = await launchPersistentChromium(installed, profile, {
  signals: "playwright",
  headless: false,
  args: [
    ...(browserDisplay() === "window" ? [] : ["--headless=new"]),
    `--disable-extensions-except=${shell}`,
    `--load-extension=${shell}`,
  ],
});
try {
  await context.route("https://www.youtube.com/**", (route) =>
    route.fulfill({
      contentType: "text/html",
      body: "<!doctype html><title>A song - YouTube</title><h1>A song</h1>",
    }),
  );
  const tab = context.pages()[0] ?? (await context.newPage());
  await tab.goto(WATCH_URL);

  const openPopup = async () => {
    const popup = await context.newPage();
    await popup.setViewportSize({ width: 460, height: 900 });
    await popup.goto(`chrome-extension://${EXTENSION_ID}/popup.html`);
    return popup;
  };
  const shot = async (page: typeof tab, name: string) => {
    if (out === "") return;
    await mkdir(out, { recursive: true });
    await page.screenshot({ path: join(out, `${name}.png`) });
  };

  let popup = await openPopup();
  let panel = popup.frameLocator("iframe");

  // ── The list, before anything is saved ──
  const listTab = panel.getByRole("radio", { name: /^List · \d+$/ });
  await listTab.waitFor({ timeout: LIST_TIMEOUT_MS });
  const total = Number((await listTab.innerText()).replace(/\D+/g, ""));
  console.log(`the list holds ${total} video(s)`);
  r.ok("the list's videos are read from YouTube", total >= 1, String(total));
  await listTab.click();
  const saveList = panel.getByRole("button", {
    name: new RegExp(`^Save ${total} songs? to Inbox$`),
  });
  await saveList.waitFor({ timeout: TIMEOUT_MS });
  r.ok("every video of the list is offered", true);
  await shot(popup, "1-list");

  await saveList.click();
  await panel
    .getByText(new RegExp(`^${total} songs? saved to Inbox$`))
    .waitFor({ timeout: TIMEOUT_MS });
  r.eq(
    "every video of the list is now a song",
    await panel.getByText("In Jukebox", { exact: true }).count(),
    total,
  );
  await shot(popup, "2-list-saved");

  await panel.getByRole("button", { name: "Undo" }).click();
  await saveList.waitFor({ timeout: TIMEOUT_MS });
  r.eq(
    "Undo takes the list's songs out again",
    await panel.getByText("In Jukebox", { exact: true }).count(),
    0,
  );
  await panel.getByRole("radio", { name: "This song" }).click();

  // ── The song, not saved yet ──
  const save = panel.getByRole("button", { name: "Save to Inbox" });
  await save.waitFor({ timeout: TIMEOUT_MS });
  const title = await panel.getByLabel("Title").inputValue();
  const artist = await panel.getByLabel("Artist").inputValue();
  console.log(`offered: "${title}" by "${artist}"`);
  r.ok("the section offers the song, titled from YouTube", title !== "");
  r.ok(
    "the title is the song's, not the tab's stand-in",
    title !== "A song",
    title,
  );
  await shot(popup, "3-new-song");

  await save.click();
  await panel
    .getByText("Saved to Inbox", { exact: true })
    .waitFor({ timeout: TIMEOUT_MS });
  r.ok("Save puts the song in the Inbox", true);
  await shot(popup, "4-saved");

  // ── Open in Jukebox ──
  const opened = context.waitForEvent("page", { timeout: TIMEOUT_MS });
  await panel.getByRole("button", { name: "Open in Jukebox" }).click();
  const jukebox = await opened;
  await jukebox.waitForURL((url) => url.pathname.endsWith("/jukebox/inbox"), {
    timeout: TIMEOUT_MS,
  });
  r.eq(
    "Open in Jukebox opens this deploy's Inbox",
    new URL(jukebox.url()).origin,
    new URL(pathUrl("/")).origin,
  );
  await jukebox
    .getByText(title, { exact: true })
    .first()
    .waitFor({ timeout: TIMEOUT_MS });
  r.ok("the Inbox lists the song", true);
  await jukebox.close();

  // ── A new popup: already in the Jukebox ──
  await popup.close();
  popup = await openPopup();
  panel = popup.frameLocator("iframe");
  await panel
    .getByText("In your Jukebox", { exact: true })
    .waitFor({ timeout: TIMEOUT_MS });
  r.ok("a new popup shows the song as already in the Jukebox", true);
  await shot(popup, "5-already-saved");

  // ── The list again: the saved song is marked and left out ──
  await panel.getByRole("radio", { name: /^List · \d+$/ }).click();
  await panel
    .getByText("In Jukebox", { exact: true })
    .waitFor({ timeout: TIMEOUT_MS });
  r.eq(
    "the song already saved is marked in the list, once",
    await panel.getByText("In Jukebox", { exact: true }).count(),
    1,
  );
  await panel
    .getByRole("button", {
      name:
        total === 1
          ? "Every song is in your Jukebox"
          : new RegExp(`^Save ${total - 1} songs? to Inbox$`),
    })
    .waitFor({ timeout: TIMEOUT_MS });
  r.ok("the list offers only what is not saved yet", true);
  await shot(popup, "6-list-with-saved");

  // ── Remove the song ──
  await panel.getByRole("radio", { name: "This song" }).click();
  await panel.getByRole("button", { name: "Remove" }).click();
  await panel
    .getByRole("button", { name: "Save to Inbox" })
    .waitFor({ timeout: TIMEOUT_MS });
  r.ok("Remove takes the song out: it is offered again", true);
} finally {
  await context.close();
  await rm(profile, { recursive: true, force: true });
}
await r.finish();
