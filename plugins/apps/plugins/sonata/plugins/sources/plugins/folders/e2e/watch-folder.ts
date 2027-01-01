// A watched folder follows its song files live: a score written into it becomes
// a song, an unreadable one is named in the library with the reason (and leaves
// once dismissed), a deleted one is flagged on its song. Runs over a folder of
// its own, added and removed through the library's settings gear.
//
// Usage:
//   ./equin run plugins/apps/plugins/sonata/plugins/sources/plugins/folders/e2e/watch-folder.ts \
//     [--mxl <file>] [--out <prefix>] [--headed]
//
// --mxl: a compressed score to import twice through the "+" menu as well: both
// imports must open the same song (left in the library).

import { mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { E2eScript } from "@plugins/framework/plugins/tooling/plugins/e2e-harness/core";
import {
  arg,
  onBeforeFinish,
  openDeployDb,
  pathUrl,
  report,
  snap,
  withBrowser,
} from "@plugins/framework/plugins/tooling/plugins/e2e-harness/e2e";

export const e2e = {
  kind: "test",
  target: "build",
  writes: true,
  run: "auto",
} satisfies E2eScript;

const OUT = arg("out", join(tmpdir(), "sonata-watch-folder"));
const WAIT = { timeout: 30_000 };

const score = (title: string) =>
  `<?xml version="1.0"?><score-partwise><work><work-title>${title}</work-title></work><part-list><score-part id="P1"><part-name>Piano</part-name></score-part></part-list><part id="P1"><measure number="1"><attributes><divisions>1</divisions><time><beats>4</beats><beat-type>4</beat-type></time></attributes><note><pitch><step>C</step><octave>4</octave></pitch><duration>4</duration></note></measure></part></score-partwise>`;

await withBrowser(async (h) => {
  const { page } = await h.session({ colorScheme: "dark" });
  const r = report("a watched folder");
  const stamp = Date.now();
  const title = `Watched score ${stamp}`;
  const dir = realpathSync(mkdtempSync(join(tmpdir(), "sonata-watched-")));
  const good = join(dir, `good-${stamp}.musicxml`);
  const broken = `broken-${stamp}.mxl`;
  const db = openDeployDb();

  // The harness puts the folder list back itself, once the browser is closed.
  onBeforeFinish(async () => {
    await db.query("delete from sonata_songs where title = $1", [title]);
    rmSync(dir, { recursive: true });
  });

  await page.goto(pathUrl("/sonata"));
  await page.getByRole("button", { name: "Sonata settings" }).click(WAIT);
  const input = page.getByPlaceholder(/Add a folder/);
  await input.fill(dir);
  await input.press("Enter");
  await page
    .getByText(/Watching · 0 songs/)
    .first()
    .waitFor(WAIT);
  await page.keyboard.press("Escape");

  writeFileSync(good, score(title));
  writeFileSync(join(dir, broken), "PK\u0003\u0004 half a download");

  const notice = page.getByText(broken);
  await notice.waitFor(WAIT);
  r.ok("an unreadable file is named in the library", true);
  await snap(page, OUT, "1-refused");

  const files = () =>
    db.query(
      `select f.source_missing from sonata_songs s
         join sonata_songs_ext_file f on f.parent_id = s.id
        where s.title = $1`,
      [title],
    ) as Promise<{ source_missing: boolean }[]>;
  await page.getByPlaceholder("Search…").first().fill(title);
  await page.getByText(title).first().waitFor(WAIT);
  r.ok(
    "a score written into the folder is one song",
    (await files()).length === 1,
  );

  rmSync(good);
  await page.getByText("File missing").first().waitFor(WAIT);
  const after = await files();
  r.ok(
    "a deleted file leaves its song, flagged",
    after.length === 1 && after[0]!.source_missing,
  );
  await snap(page, OUT, "2-missing");

  await notice
    .locator("xpath=ancestor::*[.//button[normalize-space()='Dismiss']][1]")
    .getByRole("button", { name: "Dismiss", exact: true })
    .click();
  await notice.waitFor({ state: "detached", ...WAIT });
  r.ok("a dismissed file leaves the notice", true);

  const mxl = arg("mxl");
  if (mxl !== undefined) {
    const opened: string[] = [];
    for (let i = 0; i < 2; i++) {
      await page.goto(pathUrl("/sonata"));
      await page.getByRole("button", { name: "Add", exact: true }).click(WAIT);
      const chooser = page.waitForEvent("filechooser", WAIT);
      await page.getByText("Import MusicXML").click(WAIT);
      await (await chooser).setFiles(mxl);
      await page.waitForURL(/\/sonata\/song\//, WAIT);
      opened.push(new URL(page.url()).pathname);
    }
    r.ok(
      `a compressed score opens one song (${opened[0]})`,
      opened[0] === opened[1],
    );
  }
  await r.finish();
});
