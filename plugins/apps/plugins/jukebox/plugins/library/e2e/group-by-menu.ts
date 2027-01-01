/**
 * The Group by menu of Jukebox's song lists, driven on this build: Artist and
 * Genre are offered on All songs, a tag's page and the search, and only Genre
 * on an artist's own page; and All songs, grouped by artist then by nothing,
 * can be grouped by genre again.
 *
 *   ./equin run plugins/apps/plugins/jukebox/plugins/library/e2e/group-by-menu.ts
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
    why: "Needs a library with songs, an artist and a top-level tag; the grouping it picks is put back when it ends.",
  },
} satisfies E2eScript;

await withBrowser(async (h) => {
  const r = report("jukebox — the Group by menu");
  const db = openDeployDb();
  const [artist] = await db.query<{ id: string }>(
    "SELECT id FROM jukebox_artists ORDER BY id LIMIT 1",
  );
  const [tag] = await db.query<{ id: string }>(
    "SELECT id FROM jukebox_tags WHERE parent_id IS NULL ORDER BY id LIMIT 1",
  );
  if (artist === undefined || tag === undefined) {
    throw new Error("needs a library with an artist and a tag");
  }
  const { page } = await h.session({ viewport: { width: 1400, height: 900 } });
  const trigger = page.locator('[aria-label^="Group by"]').first();
  const choice = (name: string) =>
    page.getByRole("radio", { name, exact: true });

  for (const { path, byArtist } of [
    { path: `/jukebox/tag/${tag.id}`, byArtist: true },
    { path: "/jukebox/search;q=a", byArtist: true },
    { path: `/jukebox/artist/${artist.id}`, byArtist: false },
    { path: "/jukebox/songs", byArtist: true },
  ]) {
    await page.goto(pathUrl(path));
    await trigger.click();
    await choice("None").waitFor();
    r.ok(`${path} offers Genre`, (await choice("Genre").count()) === 1);
    r.ok(
      `${path} ${byArtist ? "offers" : "leaves out"} Artist`,
      (await choice("Artist").count()) === (byArtist ? 1 : 0),
    );
  }

  // All songs, its menu still open.
  for (const name of ["Artist", "None", "Genre"]) {
    await choice(name).click();
    await page
      .locator('[role="radio"][aria-checked="true"]', { hasText: name })
      .waitFor();
    r.ok(`All songs can be grouped by ${name}`, true);
  }
});
