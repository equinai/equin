// The signs written on the notes and around them: what each switch of theirs takes
// away, that it takes nothing else, and what each sign says when pointed at.
//
// Usage:
//   ./equin run plugins/apps/plugins/sonata/plugins/piano-roll/plugins/marks/e2e/score-marks.ts \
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
} from "@plugins/apps/plugins/sonata/plugins/notation/e2e";

export const e2e = {
  kind: "test",
  target: "build",
  writes: true,
  run: "auto",
} satisfies E2eScript;

const OUT = arg("out", "/tmp/sonata-score-marks");

/** What each switch draws. */
const DRAWS = {
  Loudness: "[data-roll-dynamic], [data-roll-hairpin], [data-level-now]",
  Slurs: "[data-roll-slur]",
  Articulation: "[data-roll-articulation]",
  Ornaments: "[data-roll-ornament], [data-roll-grace], [data-roll-fermata]",
  "Tempo words": "[data-roll-tempo]",
} as const;
const LABELS = Object.keys(DRAWS) as (keyof typeof DRAWS)[];

const note = (pitch: string, voice: number, notations = "") =>
  `<note><pitch><step>${pitch[0]}</step><octave>${pitch[1]}</octave></pitch><duration>2</duration><voice>${voice}</voice><type>quarter</type>${notations && `<notations>${notations}</notations>`}</note>`;
const says = (type: string) =>
  `<direction><direction-type>${type}</direction-type></direction>`;
const slur = (type: "start" | "stop", number: number) =>
  `<slur type="${type}" number="${number}"/>`;

const piece = (title: string) => `<?xml version="1.0" encoding="UTF-8"?>
<score-partwise version="4.0"><work><work-title>${title}</work-title></work><part-list><score-part id="P1"><part-name>Piano</part-name></score-part></part-list><part id="P1">
<measure number="1"><attributes><divisions>2</divisions><key><fifths>0</fifths></key><time><beats>4</beats><beat-type>4</beat-type></time><clef><sign>G</sign><line>2</line></clef></attributes>
${says("<words>Moderato</words>")}${says("<dynamics><p/></dynamics>")}${says('<wedge type="crescendo"/>')}
${note("C5", 1, slur("start", 1) + slur("start", 2))}${note("E5", 1, slur("stop", 2) + "<articulations><staccato/></articulations>")}${note("G5", 1, "<ornaments><trill-mark/></ornaments>")}${note("E5", 1, slur("stop", 1) + "<articulations><accent/></articulations>")}
<backup><duration>8</duration></backup>${note("C4", 2)}${note("D4", 2)}${note("E4", 2)}${note("F4", 2)}</measure>
<measure number="2">${says('<wedge type="stop"/>')}${says("<dynamics><f/></dynamics>")}
${note("D5", 1)}<note><grace slash="yes"/><pitch><step>B</step><octave>4</octave></pitch><voice>1</voice><type>eighth</type></note>${note("C5", 1)}${note("E5", 1)}${note("C5", 1, '<fermata type="upright"/>')}</measure>
</part></score-partwise>`;

await withBrowser(async (h) => {
  const { page } = await h.session({
    colorScheme: "dark",
    viewport: { width: 1400, height: 1100 },
  });
  const r = report("Score marks");
  const song = await importMusicXml(page, piece(`Score marks ${Date.now()}`));
  onBeforeFinish(() => deleteSong(song));
  await page.goto(pathUrl(`/sonata/song/${song};lens=piano-roll`));
  await page.locator("canvas").first().waitFor({ timeout: 90_000 });
  await openSection(page, "Piano roll display");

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
  const count = (label: keyof typeof DRAWS) =>
    page.locator(DRAWS[label]).count();
  const counts = async () => Promise.all(LABELS.map(count));

  await set("Sheet marks", true);
  for (const label of [...LABELS, "Second voice", "Explain the signs"])
    await set(label, true);
  // Past the empty bar every song opens with.
  await page.keyboard.press("ArrowRight");
  await page.locator(DRAWS.Articulation).first().waitFor({ timeout: 10_000 });
  await page.waitForTimeout(600);
  const all = await counts();
  LABELS.forEach((label, i) => r.ok(`${label} is drawn`, all[i]! > 0));
  r.ok(
    "the long slur is drawn further out than the one inside it",
    (await page
      .locator("[data-roll-slur]")
      .evaluateAll((els) =>
        els.map((e) => e.getAttribute("data-roll-slur")).sort(),
      )
      .then((d) => d.join())) === "0,1",
  );
  await snap(page, OUT, "on");

  for (const label of LABELS) {
    await set(label, false);
    await page
      .locator(DRAWS[label])
      .first()
      .waitFor({ state: "detached", timeout: 5000 });
    const left = await counts();
    r.ok(
      `${label} off takes its own signs away and no other`,
      LABELS.every((l, i) => left[i] === (l === label ? 0 : all[i])),
      left.join(),
    );
    await set(label, true);
    await page.locator(DRAWS[label]).first().waitFor({ timeout: 5000 });
  }

  // ── Each says what it is ────────────────────────────────────────────────
  const tip = page.locator("[data-sign-tip]");
  for (const [selector, name] of [
    ['[data-roll-dynamic="p"]', /soft/i],
    ["[data-roll-hairpin]", /crescendo/i],
    ['[data-roll-articulation="staccato"]', /staccato/i],
    ['[data-roll-articulation="accent"]', /accent/i],
    ["[data-roll-ornament]", /trill/i],
    ["[data-roll-tempo]", /moderate/i],
  ] as const) {
    const box = (await page.locator(selector).first().boundingBox())!;
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    await page.waitForTimeout(250);
    const words = (await tip.count()) ? await tip.innerText() : "";
    r.ok(`${selector} is explained`, name.test(words), words);
  }
  // A lane without room for the column has no loudness, and no gap for it.
  await page.setViewportSize({ width: 420, height: 800 });
  await page.waitForTimeout(800);
  r.ok(
    "on a phone's width loudness is left out and slurs stay",
    (await count("Loudness")) === 0 && (await count("Slurs")) > 0,
  );
  await snap(page, OUT, "phone");
  await r.finish();
});
