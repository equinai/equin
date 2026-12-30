/**
 * Filing an Inbox song under a tag, from its row: both labels of the button
 * ("Add a tag…", and "Tag instead…" on a song with a suggested artist) open
 * the tag picker by click and by Enter, and picking a tag files the song. Each
 * filed song is put back in the inbox with the tags it had.
 *
 *   ./equin run plugins/apps/plugins/jukebox/plugins/inbox/e2e/file-under-tag.ts [--out <prefix>]
 */
import type { Page } from "playwright";
import {
  arg,
  openDeployDb,
  pageFetch,
  pathUrl,
  report,
  snap,
  withBrowser,
} from "@plugins/framework/plugins/tooling/plugins/e2e-harness/e2e";
import type { E2eScript } from "@plugins/framework/plugins/tooling/plugins/e2e-harness/core";

export const e2e = {
  kind: "test",
  target: "build",
  writes: true,
  run: {
    manual: ["stateful"],
    why: "Needs an inbox with a song of each kind (with and without a suggested artist) and a tag; files them and puts them back.",
  },
} satisfies E2eScript;

const OUT = arg("out", "/tmp/jukebox-file-under-tag");
const PICKER = "[data-tag-picker]";
const LABELS = ["Add a tag…", "Tag instead…"] as const;
const OPENS = ["click", "Enter"] as const;

type SongRow = { tags: string[]; inbox: boolean };

/** The first row carrying a button labelled `label`, scrolled to if needed. */
async function rowWith(page: Page, label: string) {
  const row = page
    .locator("[data-row-key]")
    .filter({ has: page.getByRole("button", { name: label, exact: true }) })
    .first();
  await page.mouse.move(700, 600);
  for (let i = 0; i < 60 && (await row.count()) === 0; i++) {
    await page.mouse.wheel(0, 500);
    await page.waitForTimeout(150);
  }
  return row;
}

await withBrowser(async (h) => {
  const r = report("jukebox — file an inbox song under a tag");
  const db = openDeployDb();
  const readSong = async (id: string): Promise<SongRow> => {
    const [song] = await db.query<SongRow>(
      "SELECT tags, inbox FROM jukebox_songs WHERE id = $1",
      [id],
    );
    if (song === undefined) throw new Error(`no song ${id}`);
    return song;
  };

  const { page } = await h.session({ viewport: { width: 1400, height: 900 } });
  for (const label of LABELS) {
    for (const how of OPENS) {
      const name = `"${label}" by ${how}`;
      await page.goto(pathUrl("/jukebox/inbox"));
      await page
        .getByRole("button", { name: /^(Add a tag|Tag instead)…$/ })
        .first()
        .waitFor();
      const row = await rowWith(page, label);
      const id = await row.getAttribute("data-row-key");
      if (id === null) throw new Error(`no inbox row offers "${label}"`);
      const before = await readSong(id);

      const button = page
        .locator(`[data-row-key="${id}"]`)
        .getByRole("button", { name: label, exact: true });
      if (how === "click") {
        await button.click();
      } else {
        await button.focus();
        await page.keyboard.press("Enter");
      }
      const picker = page.locator(PICKER);
      const opened = await picker.waitFor({ timeout: 5_000 }).then(
        () => true,
        () => false,
      );
      r.ok(`${name} opens the picker`, opened);
      if (!opened) continue;
      await page.waitForTimeout(300);
      await snap(page, OUT, `${LABELS.indexOf(label)}-${how}`);

      try {
        // Awaited before anything else, so the restore never races the pick.
        const filed = page.waitForResponse(
          (res) =>
            res.request().method() === "PATCH" &&
            res.url().endsWith(`/api/jukebox/songs/${id}`),
        );
        const tag = picker.locator("[data-tree-row]").first();
        if (how === "click") {
          await tag.click();
        } else {
          await page.keyboard.press("ArrowDown");
          await page.keyboard.press("Enter");
        }
        await filed;
        await picker.waitFor({ state: "hidden" });
        await page
          .locator(`[data-row-key="${id}"]`)
          .waitFor({ state: "detached" });
        const after = await readSong(id);
        r.ok(
          `${name}: picking a tag files the song under it`,
          !after.inbox && after.tags.length > 0,
          JSON.stringify(after),
        );
      } finally {
        const back = await pageFetch(page, `/api/jukebox/songs/${id}`, {
          method: "PATCH",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ tags: before.tags, inbox: before.inbox }),
        });
        if (!back.ok) throw new Error(`restoring ${id}: ${back.status}`);
      }
    }
  }
  await page.close();
});
