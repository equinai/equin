// The Piano roll display section, on a piece in D major with a C natural: each
// switch off and on, the master switch, both kept over a reload, a sign explained
// when pointed at, and the lane still dragged over one.
//
// Usage:
//   ./equin run plugins/apps/plugins/sonata/plugins/piano-roll/plugins/marks/e2e/roll-marks.ts \
//     [--out <prefix>] [--headed]

import {
  arg,
  onBeforeFinish,
  pathUrl,
  report,
  snap,
  withBrowser,
} from "@plugins/framework/plugins/tooling/plugins/e2e-harness/e2e";
import type { E2eScript } from "@plugins/framework/plugins/tooling/plugins/e2e-harness/core";
import {
  aidSwitch,
  deleteSong,
  importMusicXml,
  openSection,
  pianoPiece,
} from "@plugins/apps/plugins/sonata/plugins/notation/e2e";

export const e2e = {
  kind: "test",
  target: "build",
  writes: true,
  run: "auto",
} satisfies E2eScript;

const OUT = arg("out", "/tmp/sonata-roll-marks");
const MARKS = [
  "Key signature",
  "Notes outside the key",
  "Explain the signs",
] as const;

await withBrowser(async (h) => {
  const { page } = await h.session({
    colorScheme: "dark",
    viewport: { width: 1400, height: 900 },
  });
  const r = report("Roll marks");
  const song = await importMusicXml(
    page,
    pianoPiece({
      title: `Roll marks ${Date.now()}`,
      bars: 16,
      repeat: 1,
      sharps: 2,
    })
      .replace(/(<measure number="1">.*?)<alter>1<\/alter>/s, "$1")
      .replace(
        '<measure number="9">',
        '<measure number="9"><attributes><key><fifths>0</fifths></key></attributes>',
      ),
  );
  onBeforeFinish(() => deleteSong(song));

  const staff = page.locator("[data-key-staff]");
  const outside = page.locator("[data-outside-key]");
  const tip = page.locator("[data-sign-tip]");
  const sheetMarks = aidSwitch(page, "Sheet marks");
  const set = async (label: string, on: boolean) => {
    const control = aidSwitch(page, label);
    await control.waitFor();
    if ((await control.getAttribute("aria-checked")) !== String(on))
      await control.click();
    await page
      .locator(`[role="switch"][aria-checked="${on}"]`)
      .and(control)
      .waitFor({ timeout: 5000 });
  };
  const open = async () => {
    await page.goto(pathUrl(`/sonata/song/${song};lens=piano-roll`));
    await page.locator("canvas").first().waitFor({ timeout: 90_000 });
    await openSection(page, "Piano roll display");
  };

  await open();
  await set("Sheet marks", true);
  for (const label of MARKS) await set(label, true);
  await outside.first().waitFor({ timeout: 10_000 });
  r.ok(
    "the staff has the signature's two sharps",
    (await staff.getAttribute("data-key-staff")) === "2",
  );
  const count = await outside.count();
  r.ok("the C natural is marked, with its repeat", count >= 1 && count <= 2);
  r.ok(
    "only the signs the piece has none of are said to be missing",
    (await page.getByText("Not in this song").count()) === 6,
  );
  await snap(page, OUT, "on");

  // ── Pointing at a sign ──────────────────────────────────────────────────
  const at = async () => {
    const box = (await outside.first().boundingBox())!;
    return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
  };
  let p = await at();
  await page.mouse.move(p.x, p.y);
  await tip.waitFor({ timeout: 3000 });
  r.ok(
    "the natural says its name and which key to play",
    /Natural.*Play C, the white key, and not C♯/s.test(await tip.innerText()),
    await tip.innerText(),
  );
  await snap(page, OUT, "explained");
  const signature = (await staff.boundingBox())!;
  await page.mouse.move(signature.x + 10, signature.y + 10);
  await page.waitForTimeout(200);
  r.ok(
    "the signature says which letters are sharp",
    /every F and C/.test(await tip.innerText()),
  );
  await page.mouse.move(p.x - 150, p.y + 60);
  r.ok("beside every sign nothing is said", (await tip.count()) === 0);

  // ── Dragging over a sign scrubs ─────────────────────────────────────────
  await page.mouse.move(p.x, p.y);
  await page.mouse.down();
  await page.mouse.move(p.x, p.y + 60, { steps: 6 });
  r.ok("nothing is said while dragging", (await tip.count()) === 0);
  await page.waitForTimeout(200);
  await page.mouse.up();
  await page.waitForTimeout(800);
  const dragged = (await at()).y - p.y;
  r.ok(
    "the lane follows a drag begun on a sign",
    dragged > 40,
    `${Math.round(dragged)} px`,
  );

  // Pressed and let go in place: after a drag the lane may coast the sign away.
  const still = await at();
  await page.mouse.move(still.x, still.y);
  await tip.waitFor();
  await page.mouse.down();
  await tip.waitFor({ state: "detached" });
  await page.mouse.up();
  await page.waitForTimeout(300);
  r.ok(
    "let go on a sign, it is explained without moving again",
    (await tip.count()) === 1 && /Natural/.test(await tip.innerText()),
  );

  // ── The key changes under a still pointer ───────────────────────────────
  await page.mouse.move(signature.x + 10, signature.y + 10);
  await tip.waitFor();
  const inForce = () => staff.getAttribute("data-key-staff");
  let steps = 0;
  while ((await inForce()) === "2" && steps < 14) {
    await page.keyboard.press("ArrowRight");
    await page.waitForTimeout(250);
    steps++;
  }
  r.ok(
    "past bar 9 the staff is empty, and so its words say",
    (await inForce()) === "0" &&
      /No sharps or flats/i.test(await tip.innerText()),
    `${await inForce()} after ${steps} bars: ${await tip.innerText()}`,
  );
  for (let i = 0; i <= steps; i++) {
    await page.keyboard.press("ArrowLeft");
    await page.waitForTimeout(100);
  }
  await page.mouse.move(p.x - 150, p.y + 60);
  await page.waitForTimeout(600);

  // ── The switches ────────────────────────────────────────────────────────
  await set("Key signature", false);
  await staff.waitFor({ state: "detached" });
  r.ok(
    "Key signature takes the staff away, and only it",
    (await outside.count()) > 0,
  );
  await set("Key signature", true);
  await staff.waitFor();
  await set("Notes outside the key", false);
  await outside.first().waitFor({ state: "detached" });
  r.ok(
    "Notes outside the key takes the accidentals away",
    (await staff.count()) === 1,
  );
  await set("Notes outside the key", true);
  await outside.first().waitFor();
  await set("Explain the signs", false);
  p = await at();
  await page.mouse.move(p.x, p.y);
  await page.waitForTimeout(300);
  r.ok("Explain the signs takes the words away", (await tip.count()) === 0);

  await set("Sheet marks", false);
  await staff.waitFor({ state: "detached" });
  r.ok(
    "the master switch takes every mark away and keeps the choices",
    (await outside.count()) === 0 &&
      (await aidSwitch(page, "Key signature").getAttribute("aria-checked")) ===
        "true",
  );
  await snap(page, OUT, "off");
  await page.waitForTimeout(600);
  await open();
  await sheetMarks.waitFor();
  r.ok(
    "the switches are kept over a reload",
    (await sheetMarks.getAttribute("aria-checked")) === "false" &&
      (await aidSwitch(page, "Explain the signs").getAttribute(
        "aria-checked",
      )) === "false" &&
      (await staff.count()) === 0,
  );
  await set("Sheet marks", true);
  for (const label of MARKS) await set(label, true);
  await r.finish();
});
