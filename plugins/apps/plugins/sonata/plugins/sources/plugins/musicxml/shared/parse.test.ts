import { describe, expect, test } from "bun:test";
import type {
  ChordAnnotation,
  Note,
} from "@plugins/apps/plugins/sonata/plugins/score/core";
import {
  MusicXmlParseError,
  compileMusicXml,
  deriveMusicXmlSongMeta,
  parseMusicXml,
  parseMusicXmlDocument,
} from "./parse";
import { PRESS_DELAY } from "./marks";

// --- Fixture builders --------------------------------------------------------

const DOCTYPE =
  '<?xml version="1.0" encoding="UTF-8" standalone="no"?>\n' +
  '<!DOCTYPE score-partwise PUBLIC "-//Recordare//DTD MusicXML 4.0 Partwise//EN" "http://www.musicxml.org/dtds/partwise.dtd">';

/** A one-part document; `measures` are the inner XML of each `<measure>`. */
function doc(
  measures: string[],
  opts: { header?: string; partName?: string } = {},
): string {
  return `${DOCTYPE}
<score-partwise version="4.0">
  ${opts.header ?? ""}
  <part-list><score-part id="P1"><part-name>${opts.partName ?? "Piano"}</part-name></score-part></part-list>
  <part id="P1">
    ${measures.map((m, i) => `<measure number="${i + 1}">${m}</measure>`).join("\n")}
  </part>
</score-partwise>`;
}

/** Divisions 4 (a sixteenth = 1), 4/4, C major. */
const ATTRS = `<attributes><divisions>4</divisions><key><fifths>0</fifths></key><time><beats>4</beats><beat-type>4</beat-type></time></attributes>`;

function note(
  step: string,
  octave: number,
  duration: number,
  extra = "",
  { alter, chord }: { alter?: number; chord?: boolean } = {},
): string {
  return `<note>${chord ? "<chord/>" : ""}<pitch><step>${step}</step>${
    alter === undefined ? "" : `<alter>${alter}</alter>`
  }<octave>${octave}</octave></pitch><duration>${duration}</duration>${extra}</note>`;
}

const rest = (duration: number) =>
  `<note><rest/><duration>${duration}</duration></note>`;

function harmony(root: string, kind: string, extra = ""): string {
  return `<harmony><root><root-step>${root}</root-step></root><kind>${kind}</kind>${extra}</harmony>`;
}

const starts = (notes: Note[]) => notes.map((n) => n.start);
const chords = (s: { annotations: { type: string }[] }) =>
  s.annotations.filter((a): a is ChordAnnotation => a.type === "chord");

// --- Tests -------------------------------------------------------------------

describe("parseMusicXml: basics", () => {
  test("divisions → quarter-note beats, pitch + spelling, title, key, time", () => {
    const xml = doc(
      [
        ATTRS +
          note("C", 4, 4) +
          note("F", 4, 2, "", { alter: 1 }) +
          note("B", 3, 2, "", { alter: -1 }) +
          rest(8),
      ],
      { header: "<work><work-title>Groove</work-title></work>" },
    );
    const s = parseMusicXml(xml);
    expect(s.meta.title).toBe("Groove");
    expect(s.meta.key).toEqual({ tonic: "C", mode: "major" });
    expect(s.timeSigMap).toEqual([{ beat: 0, numerator: 4, denominator: 4 }]);
    expect(s.tempoMap).toEqual([{ beat: 0, bpm: 120 }]);
    expect(s.notes.map((n) => [n.pitch, n.start, n.duration])).toEqual([
      [60, 0, 1],
      [66, 1, 0.5],
      [58, 1.5, 0.5],
    ]);
    expect(s.notes[1]!.spelling).toEqual({ step: "F", alter: 1, octave: 4 });
    expect(s.notes[2]!.spelling).toEqual({ step: "B", alter: -1, octave: 3 });
    expect(s.tracks).toEqual([{ id: "P1", name: "Piano" }]);
  });

  test("<chord/> shares the previous onset; <backup>/<forward> move the cursor", () => {
    const xml = doc([
      ATTRS +
        note("C", 4, 8) +
        note("E", 4, 8, "", { chord: true }) +
        note("G", 4, 8, "<voice>1</voice>") +
        "<backup><duration>16</duration></backup>" +
        "<forward><duration>4</duration></forward>" +
        note("C", 3, 4, "<voice>2</voice>"),
    ]);
    const s = parseMusicXml(xml);
    const byPitch = new Map(s.notes.map((n) => [n.pitch, n]));
    expect(byPitch.get(60)!.start).toBe(0);
    expect(byPitch.get(64)!.start).toBe(0);
    expect(byPitch.get(67)!.start).toBe(2);
    expect(byPitch.get(67)!.voice).toBe(1);
    expect(byPitch.get(48)!.start).toBe(1);
    expect(byPitch.get(48)!.voice).toBe(2);
  });

  test("key mode and flats", () => {
    const xml = doc([
      `<attributes><divisions>1</divisions><key><fifths>-1</fifths><mode>minor</mode></key></attributes>` +
        note("D", 4, 4),
    ]);
    expect(parseMusicXml(xml).meta.key).toEqual({ tonic: "D", mode: "minor" });
  });

  test("a pickup (implicit first measure) sets pickupBeats and shifts the bars", () => {
    const xml = `${DOCTYPE}<score-partwise><part-list><score-part id="P1"/></part-list><part id="P1">
      <measure number="0" implicit="yes">${ATTRS}${note("G", 4, 4)}</measure>
      <measure number="1">${note("C", 5, 16)}</measure></part></score-partwise>`;
    const s = parseMusicXml(xml);
    expect(s.meta.pickupBeats).toBe(1);
    expect(starts(s.notes)).toEqual([0, 1]);
  });

  test("an under-full measure still takes a whole bar", () => {
    const s = parseMusicXml(doc([ATTRS + note("C", 4, 4), note("D", 4, 4)]));
    expect(starts(s.notes)).toEqual([0, 4]);
  });

  test("dynamics set the velocity of the notes that follow", () => {
    const xml = doc([
      ATTRS +
        note("C", 4, 4) +
        `<direction><direction-type><dynamics><p/></dynamics></direction-type></direction>` +
        note("D", 4, 4) +
        note("E", 4, 4, "") +
        `<note dynamics="111.11"><pitch><step>F</step><octave>4</octave></pitch><duration>4</duration></note>`,
      note("G", 4, 16),
    ]);
    expect(parseMusicXml(xml).notes.map((n) => n.velocity)).toEqual([
      80, 49, 49, 100, 49,
    ]);
  });

  test("cue notes take time but do not sound", () => {
    const xml = doc([
      ATTRS +
        `<note><cue/><pitch><step>A</step><octave>3</octave></pitch><duration>4</duration></note>` +
        note("C", 4, 4),
    ]);
    const s = parseMusicXml(xml);
    expect(s.notes.map((n) => [n.pitch, n.start])).toEqual([[60, 1]]);
  });
});

describe("parseMusicXml: ties", () => {
  test("a tie across a barline merges into one note", () => {
    const xml = doc([
      ATTRS +
        rest(8) +
        note(
          "C",
          4,
          8,
          `<tie type="start"/><notations><tied type="start"/></notations>`,
        ),
      note("C", 4, 4, `<tie type="stop"/>`) + rest(12),
    ]);
    const s = parseMusicXml(xml);
    expect(s.notes).toHaveLength(1);
    expect(s.notes[0]!.start).toBe(2);
    expect(s.notes[0]!.duration).toBe(3);
  });

  test("a chain of ties (stop + start) merges all segments", () => {
    const xml = doc([
      ATTRS +
        note("E", 4, 4, `<tie type="start"/>`) +
        note("E", 4, 4, `<tie type="stop"/><tie type="start"/>`) +
        note("E", 4, 4, `<tie type="stop"/>`) +
        note("E", 4, 4),
    ]);
    const s = parseMusicXml(xml);
    expect(s.notes.map((n) => [n.start, n.duration])).toEqual([
      [0, 3],
      [3, 1],
    ]);
  });
});

describe("parseMusicXml: two staves", () => {
  test("a grand staff becomes an RH and an LH track", () => {
    const xml = doc([
      `<attributes><divisions>1</divisions><staves>2</staves></attributes>` +
        note("C", 5, 4, "<voice>1</voice><staff>1</staff>") +
        "<backup><duration>4</duration></backup>" +
        note("C", 3, 2, "<voice>5</voice><staff>2</staff>") +
        note("G", 2, 2, "<voice>5</voice><staff>2</staff>"),
    ]);
    const s = parseMusicXml(xml);
    expect(s.tracks).toEqual([
      { id: "P1-s1", name: "Piano RH" },
      { id: "P1-s2", name: "Piano LH" },
    ]);
    expect(
      s.notes.filter((n) => n.track === "P1-s2").map((n) => [n.pitch, n.start]),
    ).toEqual([
      [48, 0],
      [43, 2],
    ]);
    expect(s.notes.find((n) => n.pitch === 72)!.track).toBe("P1-s1");
  });

  const on = (voice: number, staff: number) =>
    `<voice>${voice}</voice><staff>${staff}</staff>`;
  const back = "<backup><duration>4</duration></backup>";
  const GRAND = `<attributes><divisions>1</divisions><staves>2</staves></attributes>`;
  const hands = (xml: string) =>
    parseMusicXml(xml).notes.map((n) => [n.pitch, n.track, n.staff]);

  test("a hand printed on the other staff stays on its own track", () => {
    const both = (rh: number, lh: number) =>
      note("C", 5, 4, on(1, rh)) + back + note("C", 3, 4, on(5, lh));
    // Both, then the left hand on the upper staff, then the right on the lower.
    const xml = doc([GRAND + both(1, 2), both(1, 2), both(1, 1), both(2, 2)]);
    expect(hands(xml)).toEqual([
      [48, "P1-s2", 2],
      [72, "P1-s1", 1],
      [48, "P1-s2", 2],
      [72, "P1-s1", 1],
      [48, "P1-s2", 1],
      [72, "P1-s1", 1],
      [48, "P1-s2", 2],
      [72, "P1-s1", 2],
    ]);
  });

  test("voices numbered otherwise say nothing of a hand: the printed staff does", () => {
    const sameOnBoth = doc([
      GRAND + note("C", 5, 4, on(1, 1)) + back + note("C", 3, 4, on(1, 2)),
    ]);
    // Voice 2 is the lower staff's in the first bars, the upper's in the last.
    const inEachBar = doc([
      GRAND + note("C", 5, 4, on(1, 1)) + back + note("C", 3, 4, on(2, 2)),
      note("C", 5, 4, on(1, 1)) + back + note("C", 3, 4, on(2, 2)),
      note("C", 5, 4, on(1, 1)) +
        back +
        note("G", 4, 4, on(2, 1)) +
        back +
        note("C", 3, 4, on(3, 2)),
    ]);
    for (const xml of [sameOnBoth, inEachBar])
      for (const [pitch, track] of hands(xml))
        expect(track).toBe(pitch === 48 ? "P1-s2" : "P1-s1");
  });

  test("multiple parts keep their own tracks and GM program", () => {
    const xml = `${DOCTYPE}<score-partwise><part-list>
      <score-part id="P1"><part-name>Flute</part-name><midi-instrument id="I1"><midi-program>74</midi-program></midi-instrument></score-part>
      <score-part id="P2"><part-name>Bass</part-name></score-part></part-list>
      <part id="P1"><measure number="1">${ATTRS}${note("A", 5, 16)}</measure></part>
      <part id="P2"><measure number="1">${ATTRS}${note("A", 2, 16)}</measure></part></score-partwise>`;
    const s = parseMusicXml(xml);
    expect(s.tracks).toEqual([
      { id: "P1", name: "Flute", gmProgram: 73 },
      { id: "P2", name: "Bass" },
    ]);
  });
});

describe("parseMusicXml: repeats and voltas", () => {
  const fwd = `<barline location="left"><repeat direction="forward"/></barline>`;
  const back = (times?: number) =>
    `<barline location="right"><repeat direction="backward"${times ? ` times="${times}"` : ""}/></barline>`;
  const endStart = (n: string) =>
    `<barline location="left"><ending number="${n}" type="start"/></barline>`;
  const endStop = (n: string, type = "stop") =>
    `<barline location="right"><ending number="${n}" type="${type}"/></barline>`;
  const whole = (step: string) => note(step, 4, 16);
  const order = (xml: string) =>
    parseMusicXml(xml).notes.map((n) => n.spelling!.step);

  test("a simple repeat plays the section twice", () => {
    expect(
      order(
        doc([
          ATTRS + whole("C"),
          fwd + whole("D"),
          whole("E") + back(),
          whole("F"),
        ]),
      ),
    ).toEqual(["C", "D", "E", "D", "E", "F"]);
  });

  test("a repeat with no forward barline returns to the start", () => {
    expect(
      order(doc([ATTRS + whole("C"), whole("D") + back(), whole("E")])),
    ).toEqual(["C", "D", "C", "D", "E"]);
  });

  test("times=3 plays three times", () => {
    expect(order(doc([ATTRS + fwd + whole("C") + back(3)]))).toEqual([
      "C",
      "C",
      "C",
    ]);
  });

  test("first and second endings", () => {
    const xml = doc([
      ATTRS + fwd + whole("C"),
      endStart("1") + whole("D") + back() + endStop("1"),
      endStart("2") + whole("E") + endStop("2", "discontinue"),
      whole("F"),
    ]);
    expect(order(xml)).toEqual(["C", "D", "C", "E", "F"]);
  });

  test("a multi-measure volta and a later repeat section", () => {
    const xml = doc([
      ATTRS + whole("C"),
      endStart("1") + whole("D"),
      whole("E") + back() + endStop("1"),
      endStart("2") + whole("F") + endStop("2"),
      fwd + whole("G"),
      whole("A") + back(),
    ]);
    expect(order(xml)).toEqual(["C", "D", "E", "C", "F", "G", "A", "G", "A"]);
  });

  test("unrolled time is cumulative and a tie still merges inside a repeat", () => {
    const xml = doc([
      ATTRS +
        fwd +
        note("C", 4, 8, `<tie type="start"/>`) +
        note("C", 4, 8, `<tie type="stop"/>`) +
        back(),
    ]);
    const s = parseMusicXml(xml);
    expect(s.notes.map((n) => [n.start, n.duration])).toEqual([
      [0, 4],
      [4, 4],
    ]);
  });

  test("an ending left open closes where the next section starts", () => {
    const xml = doc([
      ATTRS + whole("C"),
      endStart("1") + whole("D") + back() + endStop("1"),
      endStart("2") + whole("E"),
      fwd + whole("F"),
      endStart("1") + whole("G") + back() + endStop("1"),
      endStart("2") + whole("A") + endStop("2", "discontinue"),
    ]);
    expect(order(xml)).toEqual(["C", "D", "C", "E", "F", "G", "F", "A"]);
  });

  test("an ending whose stop is still to come spans a repeat starting in it", () => {
    const xml = doc([
      ATTRS + whole("C"),
      endStart("1") + whole("D") + back() + endStop("1"),
      endStart("2") + whole("E"),
      fwd + whole("F") + endStop("2"),
      whole("G") + back(),
    ]);
    expect(() => parseMusicXml(xml)).not.toThrow();
  });

  test("the notation lists every pass over a printed bar, and each staff's track", () => {
    const xml = doc([
      ATTRS + fwd + whole("C"),
      endStart("1") + whole("D") + back() + endStop("1"),
      endStart("2") + whole("E") + endStop("2", "discontinue"),
    ]);
    const { score, notation } = parseMusicXmlDocument(xml);
    expect(notation.xml).toBe(xml);
    expect(notation.passes).toEqual([
      { measure: 0, startBeat: 0 },
      { measure: 1, startBeat: 4 },
      { measure: 0, startBeat: 8 },
      { measure: 2, startBeat: 12 },
    ]);
    expect(notation.staffTracks).toEqual(score.tracks.map((t) => t.id));
  });

  test("staves follow the part list, as they are printed", () => {
    const part = (id: string) =>
      `<part id="${id}"><measure number="1">${ATTRS + whole("C")}</measure></part>`;
    const xml = `<score-partwise><part-list><score-part id="P1"><part-name/></score-part><score-part id="P2"><part-name/></score-part></part-list>${part("P2")}${part("P1")}</score-partwise>`;
    expect(parseMusicXmlDocument(xml).notation.staffTracks).toEqual([
      "P1",
      "P2",
    ]);
  });

  test("an ending that never stops throws", () => {
    expect(() =>
      parseMusicXml(doc([ATTRS + endStart("1") + whole("C")])),
    ).toThrow(MusicXmlParseError);
  });
});

describe("parseMusicXml: harmony", () => {
  test("chord symbols become authored chord annotations spanning to the next", () => {
    const xml = doc([
      ATTRS +
        harmony("D", "minor-ninth") +
        note("D", 4, 8) +
        harmony("C", "major", `<bass><bass-step>E</bass-step></bass>`) +
        note("E", 4, 8),
      harmony("F", "major-seventh") + note("F", 4, 16),
    ]);
    const cs = chords(parseMusicXml(xml));
    expect(cs.map((c) => [c.data.symbol, c.start, c.end, c.source])).toEqual([
      ["Dm9", 0, 2, "authored"],
      ["C/E", 2, 4, "authored"],
      ["Fmaj7", 4, 8, "authored"],
    ]);
    expect(cs[1]!.data.bass).toBe(4);
  });

  test("root alter, degrees and N.C.", () => {
    const xml = doc([
      ATTRS +
        `<harmony><root><root-step>B</root-step><root-alter>-1</root-alter></root><kind>dominant</kind>` +
        `<degree><degree-value>9</degree-value><degree-alter>-1</degree-alter><degree-type>add</degree-type></degree></harmony>` +
        note("B", 3, 8, "", { alter: -1 }) +
        `<harmony><root><root-step>C</root-step></root><kind>none</kind></harmony>` +
        note("C", 4, 8),
    ]);
    const cs = chords(parseMusicXml(xml));
    expect(cs).toHaveLength(1);
    expect(cs[0]!.data.symbol).toBe("Bb7(♭9)");
    expect(cs[0]!.end).toBe(2); // N.C. ends it
  });

  test("an <offset> places the chord inside the beat", () => {
    const xml = doc([
      ATTRS +
        note("C", 4, 16) +
        harmony("G", "dominant", "<offset>-8</offset>"),
    ]);
    expect(chords(parseMusicXml(xml))[0]!.start).toBe(2);
  });

  test("every symbol kind parses", () => {
    const kinds = [
      "major",
      "minor",
      "augmented",
      "diminished",
      "dominant",
      "major-seventh",
      "minor-seventh",
      "diminished-seventh",
      "augmented-seventh",
      "half-diminished",
      "major-minor",
      "major-sixth",
      "minor-sixth",
      "dominant-ninth",
      "major-ninth",
      "minor-ninth",
      "dominant-11th",
      "major-11th",
      "minor-11th",
      "dominant-13th",
      "major-13th",
      "minor-13th",
      "suspended-second",
      "suspended-fourth",
      "power",
    ];
    for (const kind of kinds) {
      const s = parseMusicXml(
        doc([ATTRS + harmony("C", kind) + note("C", 4, 16)]),
      );
      expect(chords(s)).toHaveLength(1);
    }
  });

  test("a functional chord kind throws, naming the measure", () => {
    const xml = doc([
      ATTRS + note("C", 4, 16),
      harmony("C", "Neapolitan") + note("C", 4, 16),
    ]);
    expect(() => parseMusicXml(xml)).toThrow(
      /<kind> in measure 2, part P1: unsupported chord kind "Neapolitan"/,
    );
  });
});

describe("parseMusicXml: tempo", () => {
  test("<sound tempo> → tempo map, collapsed across repeats", () => {
    const xml = doc([
      ATTRS + `<direction><sound tempo="110"/></direction>` + note("C", 4, 16),
      `<direction><sound tempo="90"/></direction>` + note("D", 4, 16),
    ]);
    expect(parseMusicXml(xml).tempoMap).toEqual([
      { beat: 0, bpm: 110 },
      { beat: 4, bpm: 90 },
    ]);
  });

  test("a metronome mark is the tempo when no <sound tempo> is given", () => {
    const xml = doc([
      ATTRS +
        `<direction><direction-type><metronome><beat-unit>quarter</beat-unit><beat-unit-dot/><per-minute>60</per-minute></metronome></direction-type></direction>` +
        note("C", 4, 16),
    ]);
    expect(parseMusicXml(xml).tempoMap).toEqual([{ beat: 0, bpm: 90 }]);
  });

  test("<sound tempo> wins over the metronome mark of the same direction", () => {
    const xml = doc([
      ATTRS +
        `<direction><direction-type><metronome><beat-unit>half</beat-unit><per-minute>50</per-minute></metronome></direction-type><sound tempo="110"/></direction>` +
        note("C", 4, 16),
    ]);
    expect(parseMusicXml(xml).tempoMap).toEqual([{ beat: 0, bpm: 110 }]);
  });
});

describe("parseMusicXml: swing", () => {
  test("MusicXML 4 <swing> → meta.swing", () => {
    const xml = doc([
      ATTRS +
        `<direction><sound tempo="110"><swing><first>2</first><second>1</second><swing-type>16th</swing-type></swing></sound></direction>` +
        note("C", 4, 16),
    ]);
    expect(parseMusicXml(xml).meta.swing).toEqual({ unit: 16, ratio: 2 });
  });

  test("swing-type defaults to eighths; straight is no swing", () => {
    const swung = doc([
      ATTRS +
        `<sound><swing><first>3</first><second>2</second></swing></sound>` +
        note("C", 4, 16),
    ]);
    expect(parseMusicXml(swung).meta.swing).toEqual({ unit: 8, ratio: 1.5 });
    const straight = doc([
      ATTRS + `<sound><swing><straight/></swing></sound>` + note("C", 4, 16),
    ]);
    expect(parseMusicXml(straight).meta.swing).toBeUndefined();
  });

  test("words 'Swung 16ths' are read when no <swing> element exists", () => {
    const words = (w: string) =>
      doc([
        ATTRS +
          `<direction><direction-type><words>${w}</words></direction-type></direction>` +
          note("C", 4, 16),
      ]);
    expect(parseMusicXml(words("Swung 16ths")).meta.swing).toEqual({
      unit: 16,
      ratio: 2,
    });
    expect(parseMusicXml(words("Swing")).meta.swing).toEqual({
      unit: 8,
      ratio: 2,
    });
    // Anything looser is not trusted.
    expect(parseMusicXml(words("Medium swing")).meta.swing).toBeUndefined();
  });

  test("a change between straight and swing throws", () => {
    const xml = doc([
      ATTRS + `<sound><swing><straight/></swing></sound>` + note("C", 4, 16),
      `<sound><swing><first>2</first><second>1</second></swing></sound>` +
        note("C", 4, 16),
    ]);
    expect(() => parseMusicXml(xml)).toThrow(MusicXmlParseError);
  });
});

describe("parseMusicXml: failures are loud", () => {
  test("malformed XML", () => {
    expect(() => parseMusicXml("<score-partwise><part>")).toThrow(
      /not well-formed XML/,
    );
  });

  test("timewise documents", () => {
    expect(() =>
      parseMusicXml(`<score-timewise><measure number="1"/></score-timewise>`),
    ).toThrow(/only score-partwise/);
  });

  test("a duration before divisions", () => {
    expect(() => parseMusicXml(doc([note("C", 4, 4)]))).toThrow(
      /before any <divisions>/,
    );
  });

  test("a backup past the measure start", () => {
    expect(() =>
      parseMusicXml(
        doc([
          ATTRS + note("C", 4, 4) + "<backup><duration>8</duration></backup>",
        ]),
      ),
    ).toThrow(MusicXmlParseError);
  });

  test("D.S./D.C. jumps", () => {
    expect(() =>
      parseMusicXml(doc([ATTRS + note("C", 4, 16) + `<sound dacapo="yes"/>`])),
    ).toThrow(/dacapo/);
  });

  test("the error names element, measure and part", () => {
    try {
      parseMusicXml(
        doc([
          ATTRS + note("C", 4, 16),
          `<note><pitch><step>H</step><octave>4</octave></pitch><duration>16</duration></note>`,
        ]),
      );
      throw new Error("expected a throw");
    } catch (err) {
      if (!(err instanceof MusicXmlParseError)) throw err;
      expect(err.element).toBe("step");
      expect(err.measure).toBe("2");
      expect(err.part).toBe("P1");
    }
  });

  test("a non-string raw", () => {
    expect(() => compileMusicXml(new ArrayBuffer(4))).toThrow(/document text/);
  });
});

describe("deriveMusicXmlSongMeta", () => {
  test("title, composer, duration from the tempo map", () => {
    const xml = doc([ATTRS + `<sound tempo="60"/>` + note("C", 4, 16)], {
      header: `<movement-title>Étude</movement-title><identification><creator type="composer">Anon</creator></identification>`,
    });
    expect(deriveMusicXmlSongMeta(xml)).toEqual({
      title: "Étude",
      composer: "Anon",
      durationSec: 4,
      endBeat: 4,
      skipped: [],
    });
    expect(parseMusicXmlDocument(xml).composer).toBe("Anon");
  });
});

// --- Tuplets rounded to whole divisions ---------------------------------------

describe("rounded tuplet durations", () => {
  const ATTRS_480 = `<attributes><divisions>480</divisions><time><beats>4</beats><beat-type>4</beat-type></time></attributes>`;
  const move = (tag: "backup" | "forward", duration: number) =>
    `<${tag}><duration>${duration}</duration></${tag}>`;
  /** `actual` notes in the time of `normal`, each written `duration` long. */
  const tuplet = (
    type: string,
    actual: number,
    normal: number,
    duration: number,
  ) =>
    note(
      "C",
      5,
      duration,
      `<type>${type}</type><time-modification><actual-notes>${actual}</actual-notes><normal-notes>${normal}</normal-notes></time-modification>`,
    ).repeat(actual);
  const LEFT = note("C", 3, 1920);

  // What MuseScore 4 writes for the last bars of Chopin's first Ballade.
  test.each([
    ["39 sixteenths in the time of 32", "16th", 39, 32, 98, 3840],
    ["21 sixteenths in the time of 16", "16th", 21, 16, 91, 1920],
    ["29 eighths in the time of 16", "eighth", 29, 16, 132, 3840],
  ])(
    "%s fill their time, and the other hand starts with them",
    (_, type, actual, normal, duration, whole) => {
      const score = parseMusicXml(
        doc([
          ATTRS_480 +
            tuplet(type, actual, normal, duration) +
            move("backup", whole) +
            LEFT,
          LEFT,
        ]),
      );
      const right = score.notes.filter((n) => n.pitch === 72);
      const left = score.notes.filter((n) => n.pitch === 48);
      expect(right).toHaveLength(actual);
      expect(right.at(-1)!.start).toBeCloseTo(
        ((whole / 480) * (actual - 1)) / actual,
        9,
      );
      expect(left.map((n) => n.start)).toEqual([0, whole / 480]);
    },
  );

  test("the filler written after rounded notes does not lengthen the bar", () => {
    const voice = tuplet("16th", 28, 16, 69) + move("forward", 2);
    const score = parseMusicXml(
      doc([ATTRS_480 + voice + move("backup", 1920) + voice, LEFT]),
    );
    expect(score.notes.find((n) => n.pitch === 48)!.start).toBe(4);
  });

  test("a duration a division or more from the written length is kept", () => {
    const score = parseMusicXml(
      doc([ATTRS_480 + tuplet("eighth", 3, 2, 150) + rest(1470)]),
    );
    expect(starts(score.notes)).toEqual([0, 150 / 480, 300 / 480]);
  });

  test("a <backup> past the bar's start is still refused", () => {
    // No tuplet: not one tick of allowance.
    expect(() =>
      parseMusicXml(doc([ATTRS_480 + LEFT + move("backup", 1921)])),
    ).toThrow(MusicXmlParseError);
    // 21 notes rounded by 9 ticks in all do not excuse 60.
    expect(() =>
      parseMusicXml(
        doc([ATTRS_480 + tuplet("16th", 21, 16, 91) + move("backup", 1980)]),
      ),
    ).toThrow("moves before the start");
  });
});

describe("parseMusicXml: hidden notes", () => {
  const voice = (v: number) => `<voice>${v}</voice>`;
  const HEADLESS = "<notehead>none</notehead>";
  const back = (d: number) => `<backup><duration>${d}</duration></backup>`;
  const played = (s: { notes: Note[] }) =>
    s.notes.map((n) => [n.pitch, n.start, n.duration]);

  test("a headless copy of a held note neither strikes nor takes its tie", () => {
    // MuseScore's dotted half drawn beside a whole note tied to the next bar.
    const s = parseMusicXml(
      doc([
        ATTRS +
          note("B", 4, 16, `<tie type="start"/>${voice(1)}`) +
          back(15) +
          note("B", 4, 1, `<tie type="start"/>${voice(2)}${HEADLESS}`) +
          note("B", 4, 12, `<tie type="stop"/>${voice(2)}${HEADLESS}`),
        note("B", 4, 8, `<tie type="stop"/>${voice(1)}`),
      ]),
    );
    expect(played(s)).toEqual([[71, 0, 6]]);
  });

  test("a headless copy on the printed note's own onset is one strike", () => {
    const s = parseMusicXml(
      doc([
        ATTRS +
          note("C", 4, 2, voice(1) + HEADLESS) +
          note("D", 4, 2, voice(1) + HEADLESS) +
          back(4) +
          note("C", 4, 8, voice(2)) +
          back(6) +
          note("D", 4, 6, voice(3)),
      ]),
    );
    expect(played(s)).toEqual([
      [60, 0, 2],
      [62, 0.5, 1.5],
    ]);
  });

  test("an ornament written out in headless notes plays", () => {
    const s = parseMusicXml(
      doc([
        ATTRS +
          note("F", 4, 8, voice(1)) +
          back(8) +
          note("F", 4, 1, voice(2) + HEADLESS) +
          note("G", 4, 1, voice(2) + HEADLESS) +
          note("F", 4, 1, voice(2) + HEADLESS),
      ]),
    );
    expect(played(s)).toEqual([
      [65, 0, 2],
      [67, 0.25, 0.25],
      [65, 0.5, 0.25],
    ]);
  });
});

describe("parseMusicXml: rolled chords", () => {
  const arp = (attrs = "") => `<notations><arpeggiate${attrs}/></notations>`;
  const chord = (duration: number, mark: string) =>
    note("D", 3, duration, mark) +
    note("G", 3, duration, mark, { chord: true }) +
    note("E", 4, duration, mark, { chord: true });
  const rolls = (xml: string) =>
    parseMusicXml(xml).notes.map((n) => [
      n.pitch,
      n.start,
      Number((n.strikes?.[0]?.after ?? 0).toFixed(6)),
    ]);

  test("notes keep the chord's beat and roll from the lowest up", () => {
    // 60 ms at 120 bpm = 0.12 beats.
    expect(rolls(doc([ATTRS + chord(16, arp())]))).toEqual([
      [50, 0, 0],
      [55, 0, 0.12],
      [64, 0, 0.24],
    ]);
  });

  test("direction down rolls from the top", () => {
    expect(rolls(doc([ATTRS + chord(16, arp(' direction="down"'))]))).toEqual([
      [50, 0, 0.24],
      [55, 0, 0.12],
      [64, 0, 0],
    ]);
  });

  test("a short chord is spread over half its length at most", () => {
    expect(rolls(doc([ATTRS + chord(1, arp())])).map((n) => n[2])).toEqual([
      0, 0.0625, 0.125,
    ]);
  });

  test("an unmarked chord is struck together", () => {
    const s = parseMusicXml(doc([ATTRS + chord(16, "")]));
    expect(s.notes.every((n) => n.strikes === undefined)).toBe(true);
  });
});

describe("parseMusicXml: grace notes", () => {
  const grace = (step: string, octave: number, extra = "") =>
    `<note><grace slash="yes"/><pitch><step>${step}</step><octave>${octave}</octave></pitch>${extra}<voice>1</voice></note>`;
  const V1 = "<voice>1</voice>";
  const V2 = "<voice>2</voice>";
  const rows = (xml: string) =>
    parseMusicXml(xml).notes.map((n) => [
      n.pitch,
      n.start,
      Number(n.duration.toFixed(6)),
      Number((n.strikes?.[0]?.after ?? 0).toFixed(6)),
    ]);

  test("play on the beat and delay their main note, in its voice only", () => {
    // 80 ms at 120 bpm = 0.16 beats.
    expect(
      rows(
        doc([
          ATTRS +
            note("E", 4, 4, V1) +
            grace("D", 5) +
            grace("E", 5) +
            note("C", 5, 4, V1) +
            `<backup><duration>4</duration></backup>` +
            note("A", 4, 4, V2),
        ]),
      ),
    ).toEqual([
      [64, 0, 1, 0],
      [69, 1, 1, 0],
      [72, 1, 1, 0.32],
      [74, 1, 0.16, 0],
      [76, 1, 0.16, 0.16],
    ]);
  });

  test("take at most half of a short main note", () => {
    expect(rows(doc([ATTRS + grace("D", 5) + note("C", 5, 1, V1)]))).toEqual([
      [72, 0, 0.25, 0.125],
      [74, 0, 0.125, 0],
    ]);
  });

  test("one tied into its chord holds on; the rest of the chord follows", () => {
    expect(
      rows(
        doc([
          ATTRS +
            grace("E", 5, '<tie type="start"/>') +
            note("E", 4, 4, V1) +
            note("E", 5, 4, `<tie type="stop"/>${V1}`, { chord: true }),
        ]),
      ),
    ).toEqual([
      [64, 0, 1, 0.16],
      [76, 0, 1, 0],
    ]);
  });

  test("ones hidden notes already write out are played once", () => {
    const HEADLESS = "<notehead>none</notehead>";
    expect(
      rows(
        doc([
          ATTRS +
            grace("D", 5) +
            note("C", 5, 8, V1) +
            `<backup><duration>8</duration></backup>` +
            note("D", 5, 1, V2 + HEADLESS) +
            note("C", 5, 7, V2 + HEADLESS),
        ]),
      ),
    ).toEqual([
      [72, 0, 2, 0],
      [74, 0, 0.25, 0],
      [72, 0.25, 1.75, 0],
    ]);
  });
});

describe("parseMusicXml: how a note is played", () => {
  const V1 = "<voice>1</voice>";
  const V2 = "<voice>2</voice>";
  const HEADLESS = "<notehead>none</notehead>";
  const back = (d: number) => `<backup><duration>${d}</duration></backup>`;
  const notations = (xml: string) => `<notations>${xml}</notations>`;
  const ornament = (xml: string) => notations(`<ornaments>${xml}</ornaments>`);
  const articulation = (xml: string) =>
    notations(`<articulations>${xml}</articulations>`);
  const key = (fifths: number) =>
    ATTRS.replace("<fifths>0", `<fifths>${fifths}`);
  /** The strikes of the first note of `pitch`, as [semitones, after, duration]. */
  const strikes = (bars: string[], pitch: number) =>
    parseMusicXml(doc(bars))
      .notes.find((n) => n.pitch === pitch)!
      .strikes?.map((s) => [
        s.semitones,
        Number(s.after.toFixed(4)),
        Number(s.duration.toFixed(4)),
      ]);
  const semitones = (bars: string[], pitch: number) =>
    strikes(bars, pitch)?.map(([s]) => s);

  test("a trill alternates with the note above, in key, and ends on its own", () => {
    const s = strikes(
      [key(-2) + note("A", 4, 4, V1 + ornament("<trill-mark/>"))],
      69,
    )!;
    // 80 ms at 120 bpm = 0.16 beats: 7 is the nearest odd count, spread evenly.
    expect(s.map(([n]) => n)).toEqual([0, 1, 0, 1, 0, 1, 0]);
    expect(s[1]).toEqual([1, 0.1429, 0.1429]);
    expect(s.at(-1)![1]! + s.at(-1)![2]!).toBeCloseTo(1);
  });

  test("a trill stops for the closing notes printed under its end", () => {
    const s = strikes(
      [
        ATTRS +
          note("E", 3, 12, V1 + ornament("<trill-mark/>")) +
          back(2) +
          note("D", 3, 1, V2, { alter: 1 }) +
          note("E", 3, 1, V2),
      ],
      52,
    )!;
    expect(s.at(-1)![1]! + s.at(-1)![2]!).toBeCloseTo(2.5);
  });

  test("the sign is played, not the hidden notes sketching its trill", () => {
    const s = parseMusicXml(
      doc([
        ATTRS +
          note("E", 4, 8, V1 + ornament("<trill-mark/>")) +
          back(8) +
          note("F", 4, 1, V2 + HEADLESS) +
          note("E", 4, 7, V2 + HEADLESS),
      ]),
    );
    expect(s.notes.map((n) => n.pitch)).toEqual([64]);
  });

  test("the neighbour's accidental: the ornament's, the bar's, then the key's", () => {
    const trill = (mark = "") =>
      note("E", 4, 4, V1 + ornament(`<trill-mark/>${mark}`));
    const sharp = "<accidental-mark>sharp</accidental-mark>";
    expect(semitones([ATTRS + trill()], 64)![1]).toBe(1);
    expect(semitones([key(1) + trill()], 64)![1]).toBe(2);
    expect(semitones([ATTRS + trill(sharp)], 64)![1]).toBe(2);
    expect(
      semitones([ATTRS + note("F", 4, 4, V1, { alter: 1 }) + trill()], 64)![1],
    ).toBe(2);
  });

  test("mordents and turns", () => {
    const of = (sign: string) =>
      semitones([ATTRS + note("G", 4, 4, V1 + ornament(sign))], 67);
    expect(of("<inverted-mordent/>")).toEqual([0, 2, 0]);
    expect(of("<mordent/>")).toEqual([0, -2, 0]);
    expect(of("<turn/>")).toEqual([2, 0, -2, 0]);
    expect(of("<inverted-turn/>")).toEqual([-2, 0, 2, 0]);
    expect(of("<delayed-turn/>")).toEqual([0, 2, 0, -2, 0]);
    expect(of("<schleifer/>")).toEqual([-3, -2, 0]);
  });

  test("a tremolo repeats its note; one on two notes alternates them", () => {
    const quarter = "<type>quarter</type>";
    const trem = (type: string, marks: number) =>
      ornament(`<tremolo type="${type}">${marks}</tremolo>`);
    expect(
      strikes([ATTRS + note("C", 4, 4, V1 + quarter + trem("single", 2))], 60),
    ).toEqual([
      [0, 0, 0.25],
      [0, 0.25, 0.25],
      [0, 0.5, 0.25],
      [0, 0.75, 0.25],
    ]);
    const two = [
      ATTRS +
        note("C", 4, 4, V1 + quarter + trem("start", 1)) +
        note("E", 4, 4, V1 + quarter + trem("stop", 1)),
    ];
    expect(strikes(two, 60)).toEqual([
      [0, 0, 0.5],
      [0, 1, 0.5],
    ]);
    expect(strikes(two, 64)).toEqual([
      [0, -0.5, 0.5],
      [0, 0.5, 0.5],
    ]);
  });

  test("a glissando runs over the white keys to its last note", () => {
    const line = (type: string) =>
      notations(`<glissando type="${type}" number="1"/>`);
    expect(
      semitones(
        [
          ATTRS +
            note("C", 4, 8, V1 + line("start")) +
            note("G", 4, 4, V1 + line("stop")),
        ],
        60,
      ),
    ).toEqual([0, 2, 4, 5]);
  });

  test("staccato and its kin shorten what sounds, not the note", () => {
    const of = (sign: string) =>
      strikes([ATTRS + note("C", 4, 4, V1 + articulation(sign))], 60);
    expect(of("<staccato/>")).toEqual([[0, 0, 0.5]]);
    expect(of("<staccatissimo/>")).toEqual([[0, 0, 0.25]]);
    expect(of("<staccato/><tenuto/>")).toEqual([[0, 0, 0.75]]);
    expect(of("<tenuto/>")).toBeUndefined();
    expect(of("<breath-mark/>")).toEqual([[0, 0, 0.75]]);
    expect(
      parseMusicXml(doc([ATTRS + note("C", 4, 4, articulation("<staccato/>"))]))
        .notes[0]!.duration,
    ).toBe(1);
  });

  test("a chord's dot, written on one note, is every note's", () => {
    const s = parseMusicXml(
      doc([
        ATTRS +
          note("C", 4, 4, articulation("<staccato/>")) +
          note("E", 4, 4, "", { chord: true }) +
          note("C", 5, 4),
      ]),
    );
    expect(s.notes.map((n) => n.strikes?.[0]?.duration)).toEqual([
      0.5,
      0.5,
      undefined,
    ]);
  });

  test("attack and release move a note's ends; time-only picks its passes", () => {
    const shifted = note("C", 4, 4, V1).replace(
      "<note>",
      '<note attack="1" release="-1">',
    );
    expect(strikes([ATTRS + shifted], 60)).toEqual([[0, 0.25, 0.5]]);
    const second = note("C", 4, 4, V1).replace(
      "<note>",
      '<note time-only="2">',
    );
    const s = parseMusicXml(
      doc([
        ATTRS +
          second +
          '<barline location="right"><repeat direction="backward"/></barline>',
      ]),
    );
    expect(s.notes.map((n) => n.start)).toEqual([4]);
  });
});

describe("parseMusicXml: loudness", () => {
  const mark = (name: string, sound = "") =>
    `<direction><direction-type><dynamics><${name}/></dynamics></direction-type>${sound}</direction>`;
  const wedge = (type: string) =>
    `<direction><direction-type><wedge type="${type}"/></direction-type></direction>`;
  const words = (text: string) =>
    `<direction><direction-type><words>${text}</words></direction-type></direction>`;
  const C = note("C", 4, 4);
  const velocities = (...bars: string[]) =>
    parseMusicXml(doc(bars)).notes.map((n) => n.velocity);

  test("sf is its beat only; fp is soft after", () => {
    expect(velocities(ATTRS + mark("p") + C + mark("sf") + C + C)).toEqual([
      49, 77, 49,
    ]);
    expect(velocities(ATTRS + mark("fp") + C + C)).toEqual([108, 49]);
    // The loudness MuseScore states beside the mark is the accent's.
    expect(
      velocities(ATTRS + mark("sf", '<sound dynamics="130"/>') + C + C),
    ).toEqual([117, 80]);
  });

  test("a hairpin goes to the mark after it, or one step", () => {
    expect(
      velocities(
        ATTRS +
          mark("p") +
          wedge("crescendo") +
          C +
          C +
          wedge("stop") +
          mark("f") +
          C +
          C,
      ),
    ).toEqual([49, 73, 96, 96]);
    expect(
      velocities(
        ATTRS + mark("f") + wedge("diminuendo") + C + C + wedge("stop") + C,
      ),
    ).toEqual([96, 88, 80]);
  });

  test("cresc. in words lasts to the next mark", () => {
    expect(
      velocities(
        ATTRS + mark("p") + words("poco cresc.") + C + C + mark("p") + C,
      ),
    ).toEqual([49, 57, 49]);
  });

  test("an accent is louder than its level", () => {
    const accent =
      "<notations><articulations><accent/></articulations></notations>";
    expect(velocities(ATTRS + note("C", 4, 4, accent) + C)).toEqual([95, 80]);
  });
});

describe("parseMusicXml: pedal and pauses", () => {
  const ped = (type: string) =>
    `<direction><direction-type><pedal type="${type}"/></direction-type></direction>`;
  const C = note("C", 4, 4);
  const FERMATA = "<notations><fermata/></notations>";

  test("pedal marks are the pedal lane; a retake comes after the lift", () => {
    const s = parseMusicXml(
      doc([
        ATTRS + ped("start") + C + ped("stop") + ped("start") + C + ped("stop"),
      ]),
    );
    expect(s.pedalEvents).toEqual([
      { track: "P1", beat: PRESS_DELAY, down: true },
      { track: "P1", beat: 1, down: false },
      { track: "P1", beat: 1 + PRESS_DELAY, down: true },
      { track: "P1", beat: 2, down: false },
    ]);
  });

  test("a change lifts and retakes; a sound repeating its sign is one press", () => {
    const both =
      '<direction><direction-type><pedal type="start"/></direction-type><sound damper-pedal="yes"/></direction>';
    const s = parseMusicXml(doc([ATTRS + both + C + ped("change") + C]));
    expect(s.pedalEvents.map((e) => [e.beat, e.down])).toEqual([
      [PRESS_DELAY, true],
      [1, false],
      [1 + PRESS_DELAY, true],
    ]);
  });

  test("a fermata slows what is left when its note is held alone", () => {
    const s = parseMusicXml(
      doc([
        ATTRS +
          note("C", 5, 8, FERMATA) +
          `<backup><duration>8</duration></backup>` +
          C +
          C +
          C,
      ]),
    );
    // Two beats held 1.75 times: the extra 1.5 beats are all on the second.
    expect(s.tempoMap).toEqual([
      { beat: 0, bpm: 120 },
      { beat: 1, bpm: 48 },
      { beat: 2, bpm: 120 },
    ]);
    expect(s.notes.map((n) => [n.start, n.duration])).toEqual([
      [0, 1],
      [0, 2],
      [1, 1],
      [2, 1],
    ]);
  });

  test("both hands' fermatas are one hold; on a rest it holds the rest", () => {
    const s = parseMusicXml(
      doc([
        ATTRS +
          note("C", 4, 4, FERMATA) +
          note("E", 4, 4, FERMATA, { chord: true }) +
          `<note><rest/><duration>4</duration>${FERMATA}</note>` +
          C,
      ]),
    );
    expect(s.tempoMap.map((t) => t.beat)).toEqual([0, 2]);
    expect(s.tempoMap[0]!.bpm).toBeCloseTo(120 / 1.75);
  });
});
