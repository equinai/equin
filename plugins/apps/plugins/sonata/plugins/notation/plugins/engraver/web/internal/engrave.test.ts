import { beforeAll, describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import type {
  PrintedScore,
  Score,
} from "@plugins/apps/plugins/sonata/plugins/score/core";
import { transposeScore } from "@plugins/apps/plugins/sonata/plugins/theory/core";
import type { PlacedNote, Sheet, SheetSystem } from "../../core";
import { markBounds } from "../../core/marks";
import { linkScore, type ScoreLink } from "../../core/link-score";
import { keyAt, naturalMidi, staffSpot } from "../../core/staff-pitch";
import { Engraver } from "./engrave";

// The engraver on documents written here: Verovio really runs. The Score side
// is written out by hand in each case, as the MusicXML importer reads it (the
// importer itself is the musicxml plugin's, not importable from here).

// --- Documents -----------------------------------------------------------------

const DIV = 4; // a sixteenth is 1
const ATTRS = `<divisions>${DIV}</divisions><key><fifths>1</fifths></key><time><beats>4</beats><beat-type>4</beat-type></time>`;
const TWO_STAVES = `<attributes>${ATTRS}<staves>2</staves><clef number="1"><sign>G</sign><line>2</line></clef><clef number="2"><sign>F</sign><line>4</line></clef></attributes>`;
const ONE_STAFF = `<attributes>${ATTRS}<clef><sign>G</sign><line>2</line></clef></attributes>`;

const TYPES: Readonly<Record<number, string>> = {
  1: "<type>16th</type>",
  2: "<type>eighth</type>",
  4: "<type>quarter</type>",
  8: "<type>half</type>",
  12: "<type>half</type><dot/>",
  16: "<type>whole</type>",
};

interface NoteOptions {
  staff?: number;
  voice?: number;
  /** Inside the note, before its pitch: `<grace/>`, `<chord/>`, `<cue/>`. */
  lead?: string;
  tie?: "start" | "stop";
  notations?: string;
  size?: string;
}

/** "F#5" for a length in divisions. */
function note(name: string, length: number, o: NoteOptions = {}): string {
  const m = /^([A-G])(#|b)?(\d)$/.exec(name)!;
  const alter =
    m[2] === undefined ? "" : `<alter>${m[2] === "#" ? 1 : -1}</alter>`;
  const grace = o.lead?.includes("<grace");
  const tie = o.tie ? `<tie type="${o.tie}"/>` : "";
  const notations =
    (o.tie ? `<tied type="${o.tie}"/>` : "") + (o.notations ?? "");
  const type = grace ? "<type>eighth</type>" : TYPES[length]!;
  return `<note>${o.lead ?? ""}<pitch><step>${m[1]}</step>${alter}<octave>${m[3]}</octave></pitch>${
    grace ? "" : `<duration>${length}</duration>`
  }${tie}<voice>${o.voice ?? 1}</voice>${o.size ? type.replace("<type>", `<type size="${o.size}">`) : type}<staff>${o.staff ?? 1}</staff>${
    notations ? `<notations>${notations}</notations>` : ""
  }</note>`;
}
const rest = (length: number, staff = 1, voice = 1): string =>
  `<note><rest/><duration>${length}</duration><voice>${voice}</voice>${TYPES[length]!}<staff>${staff}</staff></note>`;
const back = (length: number): string =>
  `<backup><duration>${length}</duration></backup>`;

function document(measures: string[], attrs: string[] = []): string {
  return `<?xml version="1.0" encoding="UTF-8"?>
<score-partwise version="4.0"><part-list><score-part id="P1"><part-name>Piano</part-name><part-abbreviation>Pno.</part-abbreviation></score-part></part-list><part id="P1">${measures
    .map((m, i) => `<measure number="${i + 1}"${attrs[i] ?? ""}>${m}</measure>`)
    .join("")}</part></score-partwise>`;
}

/** `[pitch, start, duration]` rows on one track, as Score notes. */
type Row = readonly [pitch: number, start: number, duration: number];
/**
 * Notes of `track` printed on `staff`: by default the one its id ends with, or
 * none ("chords").
 */
function scoreNotes(
  track: string,
  rows: readonly Row[],
  staff = Number(/\d$/.exec(track)?.[0]) || undefined,
): Score["notes"] {
  return rows.map(([pitch, start, duration], i) => ({
    id: `${track}-${i}`,
    pitch,
    start,
    duration,
    velocity: 80,
    track,
    staff,
  }));
}

const passes = (...p: [measure: number, startBeat: number][]) =>
  p.map(([measure, startBeat]) => ({ measure, startBeat }));

// --- Engraving -----------------------------------------------------------------

let engraver: Engraver;
beforeAll(async () => {
  const font = (name: string) =>
    new Uint8Array(
      readFileSync(new URL(`./fonts/${name}`, import.meta.url).pathname),
    );
  engraver = await Engraver.start(
    {
      music: font("leland.otf"),
      text: ["Edwin-Roman", "Edwin-Italic", "Edwin-Bold", "Edwin-BdIta"].map(
        (f) => font(`${f}.otf`),
      ),
    },
    "test",
  );
});

function run<T>(steps: Generator<void, T>): T {
  for (;;) {
    const s = steps.next();
    if (s.done) return s.value;
  }
}

function engrave(xml: string, transpose = 0, width = 20_000): Sheet {
  run(engraver.open(xml, transpose));
  return run(engraver.engrave(width));
}

function link(
  xml: string,
  printed: Pick<PrintedScore, "passes" | "staffTracks">,
  notes: Score["notes"],
): { sheet: Sheet; link: ScoreLink } {
  const sheet = engrave(xml);
  return {
    sheet,
    link: linkScore(
      sheet.content,
      { ...printed, xml, title: null, composer: null, transpose: 0 },
      { notes },
    ),
  };
}

const placed = (sheet: Sheet): PlacedNote[] =>
  sheet.systems.flatMap((s) => s.notes);

/** Every printed note is played, every played note printed. */
function expectWhole(l: ScoreLink): void {
  expect(l.unplayed).toEqual([]);
  expect(l.unprinted).toEqual([]);
}

// --- Cases ---------------------------------------------------------------------

describe("the link from played beats to printed notes", () => {
  test("a pickup, a repeat and two endings: a repeated bar is printed once, played twice", () => {
    const xml = document(
      [
        ONE_STAFF + note("D5", 4),
        `<barline location="left"><repeat direction="forward"/></barline>${note("G5", 16)}`,
        `<barline location="left"><ending number="1" type="start"/></barline>${note("A5", 16)}<barline location="right"><ending number="1" type="stop"/><repeat direction="backward"/></barline>`,
        `<barline location="left"><ending number="2" type="start"/></barline>${note("B5", 16)}<barline location="right"><ending number="2" type="stop"/></barline>`,
      ],
      [' implicit="yes"'],
    );
    const { sheet, link: l } = link(
      xml,
      {
        passes: passes([0, 0], [1, 1], [2, 5], [1, 9], [3, 13]),
        staffTracks: ["P1"],
      },
      scoreNotes("P1", [
        [74, 0, 1],
        [79, 1, 4],
        [81, 5, 4],
        [79, 9, 4],
        [83, 13, 4],
      ]),
    );
    expect(sheet.content.bars.map((b) => b.index)).toEqual([0, 1, 2, 3]);
    expect(sheet.content.notes).toHaveLength(4);
    expectWhole(l);
    const g = (id: string) =>
      l.strikes.get(id)!.map((s) => [s.note.id, s.pass]);
    expect(g("P1-1")[0]![0]).toBe(g("P1-3")[0]![0]!);
    expect([g("P1-1")[0]![1], g("P1-3")[0]![1]]).toEqual([1, 3]);
  });

  test("a tie across the barline is one Score note and two noteheads, each lit in its turn", () => {
    const xml = document([
      ONE_STAFF + rest(12) + note("G4", 4, { tie: "start" }),
      note("G4", 4, { tie: "stop" }) + rest(12),
    ]);
    const { link: l } = link(
      xml,
      { passes: passes([0, 0], [1, 4]), staffTracks: ["P1"] },
      scoreNotes("P1", [[67, 3, 2]]),
    );
    expectWhole(l);
    expect(
      l.strikes.get("P1-0")!.map((s) => [s.start, s.end, s.note.tied]),
    ).toEqual([
      [3, 4, false],
      [4, 5, true],
    ]);
  });

  test("a headless copy leaves the Score note to the note one sees", () => {
    const NO_HEAD = "<notehead>none</notehead>";
    const withHead = (xml: string) =>
      xml.replace("<staff>", `${NO_HEAD}<staff>`);
    const { sheet, link: l } = link(
      document([
        ONE_STAFF +
          withHead(note("C4", 4)) +
          rest(12) +
          back(16) +
          note("C4", 16, { voice: 2 }),
      ]),
      { passes: passes([0, 0]), staffTracks: ["P1"] },
      scoreNotes("P1", [[60, 0, 4]]),
    );
    expect(sheet.content.notes.map((n) => n.headless).sort()).toEqual([
      false,
      true,
    ]);
    expect([...l.strikes.values()].flat().map((s) => s.note.headless)).toEqual([
      false,
    ]);
    expect(l.unplayed).toEqual([]);
  });

  test("grace notes and arpeggios move no onset; a grace note lights nothing", () => {
    const arpeggio = { notations: "<arpeggiate/>" };
    const xml = document([
      ONE_STAFF +
        note("F#5", 0, { lead: "<grace/>" }) +
        note("G4", 4, arpeggio) +
        note("B4", 4, { ...arpeggio, lead: "<chord/>" }) +
        note("A5", 0, { lead: '<grace slash="yes"/>' }) +
        note("G5", 12),
    ]);
    const { sheet, link: l } = link(
      xml,
      { passes: passes([0, 0]), staffTracks: ["P1"] },
      scoreNotes("P1", [
        [67, 0, 1],
        [71, 0, 1],
        [79, 1, 3],
      ]),
    );
    expectWhole(l);
    expect(sheet.content.notes.map((n) => [n.midi, n.beat, n.grace])).toEqual([
      [78, 0, true],
      [67, 0, false],
      [71, 0, false],
      [81, 1, true],
      [79, 1, false],
    ]);
  });

  test("small notes play; a real cue, also small, does not", () => {
    const xml = document([
      ONE_STAFF +
        note("G4", 4, { size: "cue" }) +
        note("A4", 4, { lead: "<cue/>" }) +
        note("B4", 8),
    ]);
    const { sheet, link: l } = link(
      xml,
      { passes: passes([0, 0]), staffTracks: ["P1"] },
      scoreNotes("P1", [
        [67, 0, 1],
        [71, 2, 2],
      ]),
    );
    expect(sheet.content.notes.map((n) => n.cue)).toEqual([true, true, false]);
    expectWhole(l);
    expect([...l.strikes.keys()].sort()).toEqual(["P1-0", "P1-1"]);
  });

  test("two voices in unison take a Score note each; a restrike under a tie is its own", () => {
    const xml = document([
      ONE_STAFF +
        note("G4", 8) +
        note("B4", 4, { tie: "start" }) +
        note("B4", 4, { tie: "stop" }) +
        back(16) +
        note("G4", 4, { voice: 2 }) +
        rest(8, 1, 2) +
        note("B4", 4, { voice: 2 }),
    ]);
    const { link: l } = link(
      xml,
      { passes: passes([0, 0]), staffTracks: ["P1"] },
      scoreNotes("P1", [
        [67, 0, 1],
        [67, 0, 2],
        [71, 2, 2],
        [71, 3, 1],
      ]),
    );
    expectWhole(l);
    const beats = (id: string) => l.strikes.get(id)!.map((s) => s.note.beats);
    expect(beats("P1-0")).toEqual([1]);
    expect(beats("P1-1")).toEqual([2]);
    expect(beats("P1-2")).toEqual([1, 1]);
    expect(l.strikes.get("P1-3")!.map((s) => s.note.tied)).toEqual([false]);
  });

  test("a hand's note printed on the other staff is linked there, and stays that hand's", () => {
    const xml = document([
      TWO_STAVES +
        note("G4", 8) +
        note("G3", 8, { staff: 2 }) +
        back(16) +
        rest(16, 2, 5),
    ]);
    const { sheet, link: l } = link(
      xml,
      { passes: passes([0, 0]), staffTracks: ["P1-s1", "P1-s2"] },
      [
        ...scoreNotes("P1-s1", [[67, 0, 2]]),
        ...scoreNotes("P1-s1", [[55, 2, 2]], 2).map((n) => ({
          ...n,
          id: "crossed",
        })),
      ],
    );
    expectWhole(l);
    expect(placed(sheet).map((n) => [n.note.staff, n.note.homeStaff])).toEqual([
      [1, 1],
      [2, 1],
    ]);
  });

  test("a multi-measure rest stands for its bars", () => {
    const whole = `<note><rest measure="yes"/><duration>16</duration></note>`;
    const xml = document([
      `${ONE_STAFF}<attributes><measure-style><multiple-rest>3</multiple-rest></measure-style></attributes>${whole}`,
      whole,
      whole,
      note("G4", 16),
    ]);
    const { sheet, link: l } = link(
      xml,
      {
        passes: passes([0, 0], [1, 4], [2, 8], [3, 12]),
        staffTracks: ["P1"],
      },
      scoreNotes("P1", [[67, 12, 4]]),
    );
    expect(sheet.content.bars.map((b) => [b.index, b.span])).toEqual([
      [0, 3],
      [3, 1],
    ]);
    expectWhole(l);
  });

  test("a change of divisions does not move the bars after it", () => {
    const xml = document([
      ONE_STAFF + note("G4", 16),
      `<attributes><divisions>8</divisions></attributes>` +
        `<note><pitch><step>A</step><octave>4</octave></pitch><duration>8</duration><voice>1</voice><type>quarter</type></note>` +
        `<note><pitch><step>B</step><octave>4</octave></pitch><duration>24</duration><voice>1</voice><type>half</type><dot/></note>`,
    ]);
    const { link: l } = link(
      xml,
      { passes: passes([0, 0], [1, 4]), staffTracks: ["P1"] },
      scoreNotes("P1", [
        [67, 0, 4],
        [69, 4, 1],
        [71, 5, 3],
      ]),
    );
    expectWhole(l);
  });

  test("a rest one part has alone hides no bar of the other", () => {
    const whole = `<note><rest measure="yes"/><duration>16</duration></note>`;
    const part = (id: string, measures: string[]) =>
      `<part id="${id}">${measures
        .map((m, i) => `<measure number="${i + 1}">${m}</measure>`)
        .join("")}</part>`;
    const resting = `<attributes><measure-style><multiple-rest>2</multiple-rest></measure-style></attributes>${whole}`;
    const xml = `<score-partwise version="4.0"><part-list><score-part id="P1"><part-name/></score-part><score-part id="P2"><part-name/></score-part></part-list>${part(
      "P1",
      [ONE_STAFF + note("C4", 16), note("D4", 16), note("E4", 16)],
    )}${part("P2", [ONE_STAFF + resting, whole, note("G4", 16)])}</score-partwise>`;
    const { sheet, link: l } = link(
      xml,
      {
        passes: passes([0, 0], [1, 4], [2, 8]),
        staffTracks: ["P1", "P2"],
      },
      [
        ...scoreNotes("P1", [
          [60, 0, 4],
          [62, 4, 4],
          [64, 8, 4],
        ]),
        ...scoreNotes("P2", [[67, 8, 4]]),
      ],
    );
    expect(sheet.content.bars.map((b) => b.span)).toEqual([1, 1, 1]);
    expectWhole(l);
  });

  test("text in CDATA and single-quoted attributes survive the rewriting", () => {
    const words = `<direction><direction-type><words font-family='a "b"'><![CDATA[a & b < c]]></words></direction-type></direction>`;
    const { sheet } = link(
      document([
        ONE_STAFF + words + note("G4", 16),
        `<attributes><divisions>8</divisions></attributes>` +
          note("A4", 16).replace("whole", "half"),
      ]),
      { passes: passes([0, 0], [1, 4]), staffTracks: ["P1"] },
      [],
    );
    expect(sheet.content.notes.map((n) => n.midi)).toEqual([67, 69]);
  });

  test("a tablature staff beside a normal one", () => {
    const tab = `<attributes>${ATTRS}<staves>2</staves><clef number="1"><sign>G</sign><line>2</line></clef><clef number="2"><sign>TAB</sign><line>5</line></clef><staff-details number="2"><staff-lines>6</staff-lines></staff-details></attributes>`;
    const fret = `<technical><string>1</string><fret>3</fret></technical>`;
    const { sheet } = link(
      document([
        tab +
          note("G4", 16) +
          back(16) +
          note("G4", 16, { staff: 2, voice: 5, notations: fret }),
      ]),
      { passes: passes([0, 0]), staffTracks: ["P1-s1", "P1-s2"] },
      [],
    );
    expect(sheet.systems.flatMap((s) => s.staves)).toHaveLength(2);
  });

  test("what does not match is named, on both sides", () => {
    const xml = document([ONE_STAFF + note("G4", 8) + note("A4", 8)]);
    const { link: l } = link(
      xml,
      { passes: passes([0, 0]), staffTracks: ["P1"] },
      [
        ...scoreNotes("P1", [
          [67, 0, 2],
          [70, 2, 2],
        ]),
        ...scoreNotes("chords", [[60, 0, 4]]),
      ],
    );
    expect(l.unplayed.map((s) => s.note.midi)).toEqual([69]);
    // Not the voiced chord's: no staff prints that track.
    expect(l.unprinted.map((n) => n.pitch)).toEqual([70]);
  });
});

describe("pitch and place", () => {
  const scale = document([
    ONE_STAFF + note("F#4", 4) + note("F4", 4) + note("F4", 4) + note("Bb4", 4),
  ]);

  test("transposing moves the notes as the Score's and the key signature with them", () => {
    const score: Score = {
      meta: { key: { tonic: "G", mode: "major" } },
      tracks: [{ id: "P1" }],
      tempoMap: [{ beat: 0, bpm: 120 }],
      timeSigMap: [{ beat: 0, numerator: 4, denominator: 4 }],
      notes: scoreNotes("P1", [
        [66, 0, 1],
        [65, 1, 1],
        [65, 2, 1],
        [70, 3, 1],
      ]),
      annotations: [],
      pedalEvents: [],
    };
    for (const transpose of [-12, -5, -1, 0, 2, 7, 12]) {
      const sheet = engrave(scale, transpose);
      const printed = {
        xml: scale,
        title: null,
        composer: null,
        transpose,
        passes: passes([0, 0]),
        staffTracks: ["P1"],
      };
      expectWhole(
        linkScore(sheet.content, printed, transposeScore(score, transpose)),
      );
      if (transpose === 2)
        expect(sheet.systems[0]!.staves[0]!.keys[0]!.fifths).toBe(3);
    }
  });

  test("a note reads as its place on the staff, and the key that alters it", () => {
    const [fSharp, f, , bFlat] = placed(engrave(scale));
    expect(fSharp!.note.midi).toBe(66);
    expect(fSharp!.written).toBe(fSharp!.note.diatonic);
    expect(fSharp!.keyed).toBe(1);
    expect(f!.keyed).toBe(0);
    expect(naturalMidi(f!.written) + f!.note.alter).toBe(65);
    expect(bFlat!.note.midi).toBe(70);
  });

  test("an octave sign: the written place is an octave off the sounding note", () => {
    const shift = (type: string) =>
      `<direction placement="above"><direction-type><octave-shift type="${type}" size="8"/></direction-type></direction>`;
    const sheet = engrave(
      document([
        ONE_STAFF +
          note("G4", 4) +
          shift("down") +
          note("G6", 4) +
          note("A6", 4) +
          shift("stop") +
          note("A4", 4),
      ]),
    );
    expect(placed(sheet).map((n) => n.note.midi)).toEqual([67, 91, 93, 69]);
    expect(placed(sheet).map((n) => n.note.diatonic - n.written)).toEqual([
      0, 7, 7, 0,
    ]);
    const system = sheet.systems[0]!;
    const staff = system.staves[0]!;
    const [, high, higher] = system.notes;
    const between = (high!.x + high!.w + higher!.x) / 2;
    expect(staffSpot(system, staff, between, high!.y)!.midi).toBe(91);
  });

  test("a transposing instrument sounds off its written pitch", () => {
    const xml = document([
      `<attributes>${ATTRS}<clef><sign>G</sign><line>2</line></clef><transpose><diatonic>-1</diatonic><chromatic>-2</chromatic></transpose></attributes>${note("C5", 16)}`,
    ]);
    expect(engrave(xml).content.notes[0]!.midi).toBe(70);
  });

  test("a bare place on the staff sounds by the clef, the key and the bar's accidentals", () => {
    const sheet = engrave(scale);
    const system = sheet.systems[0]!;
    const staff = system.staves[0]!;
    const [fSharp, f, next, last] = system.notes;
    expect(keyAt(system, staff, 0)).toBe(1);
    const spot = (x: number) => staffSpot(system, staff, x, fSharp!.y)!;
    expect(spot(fSharp!.x - 1)).toMatchObject({ midi: 66, reason: "key" });
    expect(spot(next!.x + 1)).toMatchObject({
      midi: 65,
      reason: "accidental",
      octaveShift: 0,
    });
    expect(f!.y).toBe(fSharp!.y);
    expect(spot(last!.x + 1).midi).toBe(65);
    // The top line of a treble staff.
    expect(staffSpot(system, staff, 0, staff.top)!.midi).toBe(78);
  });

  test("a tie carries its accidental over the barline for its own note only", () => {
    const sheet = engrave(
      document([
        ONE_STAFF + note("C#5", 16, { tie: "start" }),
        note("C#5", 8, { tie: "stop" }) + note("A4", 8),
      ]),
    );
    const system = sheet.systems[0]!;
    const [, tied, after] = system.notes;
    const spot = (x: number) =>
      staffSpot(system, system.staves[0]!, x, tied!.y)!.midi;
    expect(spot(tied!.x + tied!.w / 2)).toBe(73);
    expect(spot(after!.x)).toBe(72);
  });
});

describe("the systems", () => {
  const long = document(
    Array.from(
      { length: 24 },
      (_, i) =>
        (i === 0 ? TWO_STAVES : "") +
        [note("G4", 4), note("A4", 4), note("B4", 4), note("C5", 4)].join("") +
        back(16) +
        note("G2", 16, { staff: 2, voice: 5 }),
    ),
  );

  test("a narrower line makes more systems of the same notes", () => {
    const wide = engrave(long, 0, 30_000);
    const narrow = run(engraver.engrave(12_000));
    expect(narrow.systems.length).toBeGreaterThan(wide.systems.length);
    expect(narrow.content).toBe(wide.content);
    for (const sheet of [wide, narrow]) {
      expect(placed(sheet)).toHaveLength(24 * 5);
      expect(sheet.systems.flatMap((s) => s.bars.map((b) => b.bar))).toEqual(
        Array.from({ length: 24 }, (_, i) => i),
      );
    }
  });

  test("the geometry agrees with itself", () => {
    const inside = (s: SheetSystem) => {
      expect(s.staves.map((x) => x.staff)).toEqual([1, 2]);
      for (const staff of s.staves) {
        expect(staff.bottom - staff.top).toBe(720);
        expect(staff.top).toBeGreaterThan(s.top);
        expect(staff.bottom).toBeLessThan(s.top + s.height);
      }
      for (const n of s.notes) {
        expect(n.x).toBeGreaterThan(s.musicX - 1);
        const bar = s.bars.find((b) => b.bar === n.note.bar)!;
        expect(n.x).toBeGreaterThan(bar.x0);
        expect(n.x + n.w).toBeLessThan(bar.x1);
        expect(n.written).toBe(n.note.diatonic);
      }
    };
    engrave(long).systems.forEach(inside);
  });

  test("markup: glyphs resolve, notes keep their ids, two sheets share no glyph id", () => {
    const first = engrave(long);
    const second = run(engraver.engrave(14_000));
    const ids = (s: Sheet) =>
      new Set([...s.glyphs.matchAll(/ id="([^"]+)"/g)].map((m) => m[1]!));
    for (const sheet of [first, second]) {
      for (const system of sheet.systems) {
        for (const m of system.markup.matchAll(/href="#([^"]+)"/g))
          expect(ids(sheet).has(m[1]!)).toBe(true);
        for (const n of system.notes)
          expect(system.markup).toContain(`id="${n.note.id}"`);
      }
    }
    expect([...ids(first)].filter((id) => ids(second).has(id))).toEqual([]);
  });

  test("a chord symbol's accidentals are signs the text font has", () => {
    const symbol = (step: string, alter: number) =>
      `<harmony><root><root-step>${step}</root-step><root-alter>${alter}</root-alter></root><kind>major</kind></harmony>`;
    const sheet = engrave(
      document([
        ONE_STAFF +
          symbol("E", -1) +
          note("G4", 8) +
          symbol("F", 1) +
          note("A4", 8),
      ]),
    );
    const signs = [...sheet.systems[0]!.markup].filter(
      (c) => c >= "\uE000" && c <= "\uF8FF",
    );
    expect(signs).toEqual(["\uED60", "\uED62"]);
  });

  test("the space between a tempo's word and its metronome mark is kept", () => {
    const tempo = `<direction placement="above"><direction-type><words>Lento</words></direction-type><direction-type><metronome><beat-unit>quarter</beat-unit><per-minute>50</per-minute></metronome></direction-type></direction>`;
    const sheet = engrave(document([ONE_STAFF + tempo + note("G4", 16)]));
    expect(sheet.systems[0]!.markup).toMatch(/Lento\u00a0/);
  });

  test("no instrument name before the lines, and text stays escaped", () => {
    const words = `<direction><direction-type><words>a &lt;b&gt; &amp; c</words></direction-type></direction>`;
    const sheet = engrave(document([ONE_STAFF + words + note("G4", 16)]));
    const markup = sheet.systems[0]!.markup;
    expect(markup).not.toContain("Piano");
    expect(markup).toContain("&lt;b&gt; &amp; c");
  });
});

describe("staves left out", () => {
  const show = (xml: string, hidden: number[]): Sheet => {
    run(engraver.open(xml, 0));
    return run(engraver.engrave(20_000, hidden));
  };
  const played = (sheet: Sheet) => placed(sheet).map((n) => n.note.midi);
  const slur = (type: string) => ({
    notations: `<slur type="${type}" number="1"/>`,
  });
  const tempo = `<direction placement="above"><direction-type><words>Lento</words></direction-type><direction-type><metronome><beat-unit>quarter</beat-unit><per-minute>50</per-minute></metronome></direction-type><staff>1</staff></direction>`;
  // A right hand, and a left hand whose third and fourth notes climb to the
  // upper staff.
  const crossing = document([
    TWO_STAVES +
      tempo +
      note("G5", 8, slur("start")) +
      note("A5", 8, slur("stop")) +
      back(16) +
      note("C3", 4, { staff: 2, voice: 5 }) +
      note("G3", 4, { staff: 2, voice: 5 }) +
      note("E4", 4, { staff: 1, voice: 5 }) +
      note("G4", 4, { staff: 1, voice: 5 }),
    note("G5", 16) + back(16) + note("C3", 16, { staff: 2, voice: 5 }),
  ]);

  test("the staff that stays keeps its number, its notes and their place in time", () => {
    const both = show(crossing, []);
    const lower = run(engraver.engrave(20_000, [1]));
    const system = lower.systems[0]!;
    expect(system.staves.map((s) => s.staff)).toEqual([2]);
    expect(system.height).toBeLessThan(both.systems[0]!.height);
    expect(played(lower)).toEqual([48, 55, 48]);
    expect(lower.content).toBe(both.content);
    expect(system.bars).toHaveLength(2);
    expect(system.markup).toContain("Lento");
    expect(system.markup).not.toMatch(/class="slur/);
  });

  test("a note printed on the staff that stays stays, whatever voice it is of", () => {
    const upper = show(crossing, [2]);
    expect(upper.systems[0]!.staves.map((s) => s.staff)).toEqual([1]);
    expect(played(upper).sort()).toEqual([64, 67, 79, 79, 81]);
    const x = (midi: number) =>
      placed(upper).find((n) => n.note.midi === midi)!.x;
    // Beat 3: the climbing voice's first upper note, under the right hand's second.
    expect(Math.abs(x(64) - x(81))).toBeLessThan(200);
    expect(x(67)).toBeGreaterThan(x(64));
    expect(upper.systems[0]!.markup).toMatch(/class="slur/);
  });

  test("a chord across both staves keeps the half that is shown", () => {
    const xml = document([
      TWO_STAVES +
        note("G5", 16) +
        back(16) +
        note("C3", 16, { staff: 2, voice: 5 }) +
        note("E4", 16, { staff: 1, voice: 5, lead: "<chord/>" }),
    ]);
    expect(played(show(xml, [1]))).toEqual([48]);
    expect(played(show(xml, [2])).sort()).toEqual([64, 79]);
  });

  test("beams, tuplets and grace notes of a hidden staff leave nothing behind", () => {
    const beam = (type: string) => `<beam number="1">${type}</beam>`;
    const eighth = (name: string, type: string, staff: number) =>
      note(name, 2, { staff, voice: 5 }).replace(
        "<notations>",
        `${beam(type)}<notations>`,
      );
    // Three quarters in the time of two.
    const triplet = (step: string, type: string) =>
      `<note><pitch><step>${step}</step><octave>${type === "start" ? 4 : 3}</octave></pitch><duration>8</duration><voice>5</voice><type>quarter</type><time-modification><actual-notes>3</actual-notes><normal-notes>2</normal-notes></time-modification><staff>${type === "start" ? 1 : 2}</staff><notations>${type === "" ? "" : `<tuplet type="${type}" number="1"/>`}</notations></note>`;
    const xml = document([
      TWO_STAVES +
        note("G5", 16) +
        back(16) +
        note("A3", 0, { lead: "<grace/>", staff: 2, voice: 5 }) +
        eighth("E4", "begin", 1) +
        eighth("C3", "end", 2) +
        eighth("D3", "begin", 2) +
        eighth("E3", "end", 2) +
        note("G3", 8, { staff: 2, voice: 5 }),
      // Divided by 12 here, so a third of a half note is a whole number.
      `<attributes><divisions>12</divisions></attributes>${note("G5", 16).replace("<duration>16<", "<duration>48<")}${back(48)}${triplet("F", "start")}${triplet("E", "")}${triplet("D", "stop")}<note><rest/><duration>24</duration><voice>5</voice><type>half</type><staff>2</staff></note>`,
    ]);
    const upper = show(xml, [2]);
    expect(played(upper).sort()).toEqual([64, 65, 79, 79]);
    expect(upper.systems[0]!.markup).not.toMatch(/class="(rest|graceGrp)/);
  });

  test("the chord symbols over a hidden staff go over the one that stays, once", () => {
    const chord = (step: string, staff: number) =>
      `<harmony><root><root-step>${step}</root-step></root><kind>major</kind><staff>${staff}</staff></harmony>`;
    const xml = document([
      TWO_STAVES +
        chord("C", 1) +
        note("G5", 8) +
        chord("D", 1) +
        note("A5", 8) +
        back(16) +
        chord("C", 2) +
        note("C3", 16, { staff: 2, voice: 5 }),
    ]);
    const harms = (sheet: Sheet) =>
      sheet.systems[0]!.markup.match(/class="harm/g)?.length ?? 0;
    expect(harms(show(xml, []))).toBe(3);
    expect(harms(show(xml, [1]))).toBe(2);
    expect(harms(show(xml, [2]))).toBe(2);
  });

  test("showing them again is the sheet there was", () => {
    const before = show(crossing, []);
    run(engraver.engrave(20_000, [2]));
    const after = run(engraver.engrave(20_000));
    expect(played(after)).toEqual(played(before));
    expect(after.systems[0]!.height).toBe(before.systems[0]!.height);
  });

  test("two parts: hiding one keeps the other's staves", () => {
    const part = (id: string, body: string) =>
      `<part id="${id}"><measure number="1">${body}</measure></part>`;
    const xml = `<?xml version="1.0"?><score-partwise version="4.0"><part-list><score-part id="P1"><part-name>A</part-name></score-part><score-part id="P2"><part-name>B</part-name></score-part></part-list>${part("P1", ONE_STAFF + note("G5", 16))}${part("P2", TWO_STAVES + note("E4", 16) + back(16) + note("C3", 16, { staff: 2, voice: 5 }))}</score-partwise>`;
    const sheet = show(xml, [1, 3]);
    expect(sheet.systems[0]!.staves.map((s) => s.staff)).toEqual([2]);
    expect(played(sheet)).toEqual([64]);
  });
});

test("a document Verovio cannot read fails by name", () => {
  expect(() => run(engraver.open("<nonsense/>", 0))).toThrow(
    /cannot read this MusicXML/,
  );
});

describe("the signs, words and lines of a system", () => {
  const direction = (type: string, staff = 1, place = "above") =>
    `<direction placement="${place}"><direction-type>${type}</direction-type><staff>${staff}</staff></direction>`;
  const marksOf = (...measures: string[]) => {
    const [system] = engrave(document(measures)).systems;
    return { system: system!, marks: system!.marks };
  };

  test("each is found by what it is, with its text and its note", () => {
    const { system, marks } = marksOf(
      TWO_STAVES +
        direction("<words>con pedale &amp; dolce</words>") +
        direction("<dynamics><mf/></dynamics>", 1, "below") +
        note("F#5", 4, {
          notations:
            "<technical><fingering>3</fingering></technical><articulations><staccato/></articulations>",
        }) +
        note("G#5", 4).replace(
          "<staff>",
          "<accidental>sharp</accidental><staff>",
        ) +
        rest(8) +
        back(16) +
        note("C3", 16, { staff: 2, voice: 2 }),
      `<barline location="left"><repeat direction="forward"/></barline>${note("G5", 16)}<barline location="right"><repeat direction="backward"/></barline>`,
    );
    const kinds = new Set(marks.map((m) => m.kind));
    for (const kind of [
      "brace",
      "clef",
      "key",
      "meter",
      "words",
      "dynamic",
      "fingering",
      "articulation",
      "accidental",
      "rest",
      "repeat-start",
      "repeat-end",
    ] as const)
      expect(kinds).toContain(kind);
    const one = (kind: (typeof marks)[number]["kind"]) =>
      marks.find((m) => m.kind === kind)!;
    expect(one("words").text).toBe("con pedale & dolce");
    expect(one("meter").text).toBe("4/4");
    expect(one("dynamic").glyphs).toEqual(["E52D"]);
    expect(one("fingering").text).toBe("3");
    const sharp = system.notes.find(
      (n) => n.note.id === one("accidental").note,
    )!;
    expect(sharp.note).toMatchObject({ diatonic: 39, alter: 1 });
    // To the left of its head, at its height.
    const [box] = one("accidental").boxes;
    expect(box!.x1).toBeLessThanOrEqual(sharp.x);
    expect(box!.y0 < sharp.y && sharp.y < box!.y1).toBe(true);
  });

  test("words on two lines are two boxes, with a space between", () => {
    const words = marksOf(
      ONE_STAFF + direction("<words>Allegro\nassai</words>") + note("G5", 16),
    ).marks.find((m) => m.kind === "words")!;
    expect(words.text).toBe("Allegro assai");
    const [first, second] = words.boxes;
    expect(second!.y0).toBeGreaterThan(first!.y0);
    expect(second!.x0).toBe(first!.x0);
  });

  test("words are as wide as they are set", () => {
    const width = (words: string) => {
      const box = marksOf(
        ONE_STAFF + direction(`<words>${words}</words>`) + note("G5", 16),
      ).marks.find((m) => m.kind === "words")!.boxes[0]!;
      return box.x1 - box.x0;
    };
    const one = width("m");
    expect(one).toBeGreaterThan(0);
    expect(width("mm")).toBeCloseTo(2 * one, 3);
    expect(width("i")).toBeLessThan(one / 2);
  });

  test("a hairpin opens towards the louder side, an arpeggio stands upright", () => {
    const wedge = (type: string) =>
      direction(`<wedge type="${type}"/>`, 1, "below");
    const rolled = "<arpeggiate/>";
    const { marks } = marksOf(
      ONE_STAFF +
        wedge("crescendo") +
        note("G4", 8) +
        wedge("stop") +
        note("E4", 8, { notations: rolled }) +
        note("G4", 8, { lead: "<chord/>", notations: rolled }),
      wedge("diminuendo") + note("G4", 8) + note("G4", 8) + wedge("stop"),
    );
    const kinds = marks.map((m) => m.kind);
    expect(kinds).toContain("crescendo");
    expect(kinds).toContain("diminuendo");
    const roll = markBounds(marks.find((m) => m.kind === "arpeggio")!);
    expect(roll.y1 - roll.y0).toBeGreaterThan(roll.x1 - roll.x0);
  });
});
