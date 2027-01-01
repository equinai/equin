// Pointing at the signs, words and lines of a sheet, in Scroll and in Pages: each
// is explained in a box over the line, the notes by it still light and are named
// under its words, a notehead and an unknown word are left alone, and the switch
// takes it all away. Then the pointer swept along the notes, signs included.
//
// Usage:
//   ./equin run plugins/apps/plugins/sonata/plugins/notation/plugins/symbols/e2e/symbols.ts \
//     [--out <prefix>] [--headed]

import type { Locator } from "playwright";
import {
  arg,
  onBeforeFinish,
  report,
  snap,
  withBrowser,
} from "@plugins/framework/plugins/tooling/plugins/e2e-harness/e2e";
import type { E2eScript } from "@plugins/framework/plugins/tooling/plugins/e2e-harness/core";
import {
  deleteSong,
  importMusicXml,
  noteBoxes,
  openSheet,
  setAids,
} from "@plugins/apps/plugins/sonata/plugins/notation/e2e";

export const e2e = {
  kind: "test",
  target: "build",
  writes: true,
  run: "auto",
} satisfies E2eScript;

const OUT = arg("out", "/tmp/sonata-symbols");

/** Two staves with one of most signs, over enough bars for a few lines. */
function signsPiece(title: string): string {
  const note = (
    step: string,
    octave: number,
    length: 1 | 2 | 8,
    staff: number,
    { alter = 0, inside = "", notations = "" } = {},
  ) =>
    `<note><pitch><step>${step}</step>${alter ? `<alter>${alter}</alter>` : ""}<octave>${octave}</octave></pitch><duration>${length}</duration><voice>${staff}</voice><type>${{ 1: "eighth", 2: "quarter", 8: "whole" }[length]}</type>${inside}<staff>${staff}</staff>${notations && `<notations>${notations}</notations>`}</note>`;
  const said = (type: string, staff = 1, place = "above") =>
    `<direction placement="${place}"><direction-type>${type}</direction-type><staff>${staff}</staff></direction>`;
  const back = `<backup><duration>8</duration></backup>`;
  const low = note("C", 3, 8, 2);
  const bars = [
    `<attributes><divisions>2</divisions><key><fifths>2</fifths></key><time><beats>4</beats><beat-type>4</beat-type></time><staves>2</staves><clef number="1"><sign>G</sign><line>2</line></clef><clef number="2"><sign>F</sign><line>4</line></clef></attributes>` +
      said("<words>Andante con pedale</words>") +
      said("<dynamics><mf/></dynamics>", 1, "below") +
      note("B", 4, 2, 1, {
        notations: `<articulations><staccato/></articulations>`,
      }) +
      note("G", 4, 2, 1, {
        alter: 1,
        inside: "<accidental>sharp</accidental>",
      }) +
      `<note><rest/><duration>2</duration><voice>1</voice><type>quarter</type><staff>1</staff></note>` +
      note("A", 4, 2, 1, { notations: "<fermata/>" }) +
      back +
      said(`<pedal type="start" line="yes"/>`, 2, "below") +
      low +
      said(`<pedal type="stop" line="yes"/>`, 2, "below"),
    said("<words>two voices</words>") +
      said(`<wedge type="crescendo"/>`, 1, "below") +
      note("B", 4, 2, 1, { notations: `<slur type="start" number="1"/>` }) +
      note("A", 4, 2, 1) +
      note("G", 4, 2, 1) +
      note("B", 4, 2, 1, { notations: `<slur type="stop" number="1"/>` }) +
      said(`<wedge type="stop"/>`, 1, "below") +
      back +
      low,
    said(`<octave-shift type="down" size="8"/>`) +
      note("B", 5, 2, 1) +
      note("A", 5, 2, 1) +
      note("G", 5, 2, 1) +
      note("B", 5, 2, 1) +
      said(`<octave-shift type="stop" size="8"/>`) +
      back +
      low,
    ...Array.from(
      { length: 21 },
      (_, i) =>
        Array.from({ length: 8 }, (_, n) =>
          note("GAB"[(i + n) % 3]!, 4, 1, 1),
        ).join("") +
        back +
        low,
    ),
  ];
  return `<?xml version="1.0" encoding="UTF-8"?>
<score-partwise version="4.0"><work><work-title>${title}</work-title></work><part-list><score-part id="P1"><part-name>Piano</part-name></score-part></part-list><part id="P1">${bars
    .map((b, i) => `<measure number="${i + 1}">${b}</measure>`)
    .join("")}</part></score-partwise>`;
}

await withBrowser(async (h) => {
  const { page } = await h.session({
    colorScheme: "dark",
    viewport: { width: 1400, height: 1000 },
  });
  const r = report("Symbols explained");
  const song = await importMusicXml(page, signsPiece(`Symbols ${Date.now()}`));
  onBeforeFinish(() => deleteSong(song));

  const tip = page.locator("[data-sheet-tip]");
  const symbol = page.locator("[data-sheet-symbol]");
  const textOf = async (of: Locator) =>
    (await of.count()) === 0
      ? ""
      : (await of.innerText()).replace(/\s+/g, " ").trim();
  const lit = () =>
    page
      .locator(".sonata-sheet-line .note")
      .evaluateAll(
        (all) =>
          (all as unknown as SVGElement[]).filter((n) => n.style.fill !== "")
            .length,
      );

  for (const layout of ["Scroll", "Pages"] as const) {
    await openSheet(page, song, layout);
    // Either of them colours the notes being played, those at the start too.
    await setAids(page, {
      "Band on the notes to play": false,
      "Keyboard under each line": false,
    });
    const sheet = page.locator('[data-sheet-line="0"] .engraved').first();
    const boxOf = async (css: string) =>
      (await sheet.locator(css).first().boundingBox())!;
    const point = async (x: number, y: number) => {
      await page.mouse.move(x, y);
      await page.waitForTimeout(120);
    };

    /** Each sign: where it is, what part of it to point at, what it is called. */
    const middle = [0.5, 0.5] as const;
    const signs: readonly (readonly [
      string,
      readonly [number, number],
      RegExp,
    ])[] = [
      [".clef use", middle, /^Treble clef/],
      [".meterSig use", middle, /^Time signature 4\/4/],
      [
        ".keySig use",
        middle,
        /^Key signature Play every F and C, high or low, as a sharp/,
      ],
      [
        ".tempo text, .dir text",
        [0.2, 0.5],
        /^Andante At a walking pace.*con pedale Use the sustain pedal/,
      ],
      [".tempo text, .dir text", [0.9, 0.5], /con pedale/],
      [".dynam use", middle, /^mf, mezzo forte/],
      [".accid use", middle, /^Sharp Raises G/],
      [".artic use", middle, /^Staccato/],
      [".fermata use", middle, /^Fermata/],
      [".rest use", middle, /^Quarter rest/],
      [".pedal polyline", [0.5, 1], /^Pedal line/],
      [".hairpin polyline", middle, /^Crescendo/],
      [".octave path", [0.5, 0.5], /^8va, one octave higher/],
      [".grpSym path", middle, /^Brace/],
    ];
    for (const [css, [fx, fy], words] of signs) {
      const b = await boxOf(css);
      await point(b.x + b.width * fx, b.y + b.height * fy);
      const said = await textOf(symbol);
      r.ok(`${layout}: ${css} is explained`, words.test(said), said);
    }
    const line = (await page
      .locator('[data-sheet-line="0"] .sonata-sheet-line')
      .first()
      .boundingBox())!;

    // ── A sign by a note ────────────────────────────────────────────────────
    const dot = await boxOf(".artic use");
    await point(dot.x + dot.width / 2, dot.y + dot.height / 2);
    const both = await textOf(tip);
    r.ok(
      `${layout}: the notes by a sign are lit and named under its words`,
      (await lit()) === 2 && /^Staccato.*B4/.test(both),
      `${await lit()} lit, "${both}"`,
    );
    r.ok(
      `${layout}: the sign is tinted`,
      (await page.locator("[data-sheet-symbol-tint]").count()) === 1,
    );
    const box = (await tip.boundingBox())!;
    r.note(
      `${layout}: words end ${Math.round(line.y - box.y - box.height)} px over the line`,
    );
    await snap(page, OUT, `${layout}-staccato`);
    const words = await boxOf(".tempo text, .dir text");
    await point(words.x + words.width / 2, words.y + words.height / 2);
    await snap(page, OUT, `${layout}-words`);
    const key = await boxOf(".keySig use");
    await point(key.x + key.width / 2, key.y + key.height / 2);
    r.ok(
      `${layout}: the key signature still says its notes`,
      /F♯ C♯ D major \/ B minor, 2 sharps$/.test(await textOf(tip)),
      await textOf(tip),
    );
    await snap(page, OUT, `${layout}-key`);

    // ── What it leaves alone ────────────────────────────────────────────────
    const notes = await noteBoxes(page, 0);
    await point(notes[0]!.x, notes[0]!.y);
    r.ok(
      `${layout}: a notehead speaks for itself`,
      (await symbol.count()) === 0 && (await tip.count()) === 1,
      await textOf(tip),
    );
    const unknown = sheet.locator("text", { hasText: "two voices" }).first();
    const u = (await unknown.boundingBox())!;
    await point(u.x + u.width / 2, u.y + u.height / 2);
    r.ok(
      `${layout}: words without a known meaning get none`,
      (await symbol.count()) === 0,
      await textOf(symbol),
    );

    // ── Along the notes, between the staves, where the signs are ────────────
    const y = (await boxOf(".dynam use")).y + 5;
    let silent = 0;
    let steps = 0;
    for (let x = notes[0]!.x; x <= notes.at(-1)!.x; x += 5) {
      await page.mouse.move(x, y);
      steps++;
      if ((await lit()) === 0) silent++;
    }
    r.ok(
      `${layout}: no sign on the way puts the notes out`,
      silent === 0,
      `${silent} of ${steps} steps silent`,
    );

    // ── A line at the top of the stage, with no room over it ────────────────
    if (layout === "Scroll") {
      const second = page
        .locator('[data-sheet-line="1"] .sonata-sheet-line')
        .first();
      const stage = (await page.locator(".sonata-sheet-stage").boundingBox())!;
      // By the wheel: a scroll nobody made is taken back by the sheet.
      const wheel = async (by: number) => {
        await page.mouse.move(stage.x + 30, stage.y + stage.height / 2);
        await page.mouse.wheel(0, by);
        await page.waitForTimeout(600);
      };
      const away = (await second.boundingBox())!.y - stage.y;
      await wheel(away);
      const clef = (await second.locator(".clef use").first().boundingBox())!;
      await point(clef.x + clef.width / 2, clef.y + clef.height / 2);
      const [at, under] = [
        (await tip.boundingBox())!,
        (await second.boundingBox())!,
      ];
      r.ok(
        "Scroll: without room over the line, the words go under it",
        /^Treble clef/.test(await textOf(symbol)) &&
          at.y >= under.y + under.height,
        `tip at ${Math.round(at.y)}, line ends at ${Math.round(under.y + under.height)}`,
      );
      await snap(page, OUT, `${layout}-under`);
      await wheel(-away);
    }

    // ── The switch ──────────────────────────────────────────────────────────
    const d = await boxOf(".dynam use");
    await point(d.x + d.width / 2, d.y + d.height / 2);
    await snap(page, OUT, `${layout}-on`);
    await setAids(page, { "Explain signs and words": false });
    await point(d.x + d.width / 2, d.y + d.height / 2);
    await snap(page, OUT, `${layout}-off`);
    r.ok(
      `${layout}: switched off, only the notes answer`,
      (await symbol.count()) === 0 && (await lit()) > 0,
    );
    await setAids(page, {
      "Explain signs and words": true,
      "Show notes played together": false,
      "Key signature’s notes": false,
      "Name notes, lines and spaces": false,
    });
    await point(d.x + d.width / 2, d.y + d.height / 2);
    r.ok(
      `${layout}: alone, it explains and lights nothing`,
      (await symbol.count()) === 1 && (await lit()) === 0,
    );
    await setAids(page, {
      "Show notes played together": true,
      "Key signature’s notes": true,
      "Name notes, lines and spaces": true,
    });
  }

  await r.finish();
});
