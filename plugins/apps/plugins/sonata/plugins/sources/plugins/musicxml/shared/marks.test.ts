import { describe, expect, test } from "bun:test";
import {
  resolvePedalSustain,
  type Note,
  type Score,
} from "@plugins/apps/plugins/sonata/plugins/score/core";
import { PRESS_DELAY } from "./marks";
import { parseMusicXml, parseMusicXmlDocument } from "./parse";

// --- Fixture builders --------------------------------------------------------

const ATTRS = `<attributes><divisions>4</divisions><time><beats>4</beats><beat-type>4</beat-type></time></attributes>`;

function doc(measures: string[]): string {
  return `<score-partwise version="4.0"><part-list><score-part id="P1"/></part-list><part id="P1">${measures
    .map(
      (m, i) =>
        `<measure number="${i + 1}">${i === 0 ? ATTRS : ""}${m}</measure>`,
    )
    .join("")}</part></score-partwise>`;
}

interface NoteOptions {
  /** Inside `<notations>`. */
  signs?: string;
  voice?: number;
  staff?: number;
  chord?: boolean;
  tie?: "start" | "stop";
}

/** A note of `duration` sixteenths. */
function note(pitch: string, duration: number, o: NoteOptions = {}): string {
  return `<note>${o.chord ? "<chord/>" : ""}<pitch><step>${pitch[0]}</step><octave>${pitch[1]}</octave></pitch><duration>${duration}</duration>${
    o.tie ? `<tie type="${o.tie}"/>` : ""
  }<voice>${o.voice ?? 1}</voice><staff>${o.staff ?? 1}</staff>${
    o.signs ? `<notations>${o.signs}</notations>` : ""
  }</note>`;
}
const grace = (pitch: string, signs = "", slash = false) =>
  `<note><grace${slash ? ' slash="yes"' : ""}/><pitch><step>${pitch[0]}</step><octave>${pitch[1]}</octave></pitch><voice>1</voice><notations>${signs}</notations></note>`;
const rest = (duration: number, voice = 1) =>
  `<note><rest/><duration>${duration}</duration><voice>${voice}</voice></note>`;
const backup = (duration: number) =>
  `<backup><duration>${duration}</duration></backup>`;
const slur = (type: "start" | "stop", number = 1) =>
  `<slur type="${type}" number="${number}"/>`;
const art = (name: string) => `<articulations><${name}/></articulations>`;
const direction = (type: string, rest = "") =>
  `<direction><direction-type>${type}</direction-type>${rest}</direction>`;
const words = (text: string, rest = "") =>
  direction(`<words>${text}</words>`, rest);
const pedal = (type: string) => direction(`<pedal type="${type}" line="yes"/>`);
const FORWARD = `<barline location="left"><repeat direction="forward"/></barline>`;
const BACKWARD = `<barline location="right"><repeat direction="backward"/></barline>`;

const signs = (notes: readonly Note[]) => notes.map((n) => n.signs);
/** Each slur's two ends: an id is one played slur's. */
const slurEnds = (s: Score) => {
  const ends = s.notes.flatMap((note) =>
    (note.signs?.slurs ?? []).map((end) => ({ note, ...end })),
  );
  return ends
    .filter((e) => e.end === "start")
    .map((from) => {
      const stops = ends.filter((e) => e.end === "stop" && e.id === from.id);
      expect(stops).toHaveLength(1);
      return { from: from.note, to: stops[0]! };
    });
};
const slurs = (s: Score) =>
  slurEnds(s).map(({ from, to }) => [from.start, to.note.start]);
const annotations = (s: Score, type: string) =>
  s.annotations
    .filter((a) => a.type === type)
    .map((a) => [a.start, a.end, a.data]);
/** The pedal of one track by written beat: a press takes hold just after it. */
const pedals = (s: Score, track = "P1") =>
  s.pedalEvents
    .filter((e) => e.track === track)
    .map((e) => [e.down ? e.beat - PRESS_DELAY : e.beat, e.down]);

// --- Tests -------------------------------------------------------------------

describe("signs on a note", () => {
  test("a plain note carries none", () => {
    expect(parseMusicXml(doc([note("C4", 16)])).notes[0]).not.toHaveProperty(
      "signs",
    );
  });

  test("each articulation", () => {
    const names = [
      "staccato",
      "staccatissimo",
      "tenuto",
      "accent",
      "strong-accent",
      "detached-legato",
      "stress",
    ];
    const s = parseMusicXml(
      doc([names.map((n) => note("C4", 2, { signs: art(n) })).join("")]),
    );
    expect(s.notes.map((n) => n.signs?.articulations)).toEqual([
      ["staccato"],
      ["staccatissimo"],
      ["tenuto"],
      ["accent"],
      ["marcato"],
      ["tenuto", "staccato"],
      undefined,
    ]);
  });

  test("each ornament, and the fermata", () => {
    const names = [
      "trill-mark",
      "mordent",
      "inverted-mordent",
      "turn",
      "delayed-turn",
      "inverted-turn",
    ];
    const s = parseMusicXml(
      doc([
        names
          .map((n) =>
            note("C4", 2, { signs: `<ornaments><${n}/></ornaments>` }),
          )
          .join("") + note("C4", 4, { signs: "<fermata/>" }),
      ]),
    );
    expect(signs(s.notes)).toEqual([
      { ornament: "trill" },
      { ornament: "mordent" },
      { ornament: "inverted-mordent" },
      { ornament: "turn" },
      { ornament: "turn" },
      { ornament: "inverted-turn" },
      { fermata: true },
    ]);
  });

  test("a chord shares its articulation; its ornament is on the note it is printed against", () => {
    const trill = (placement: string) =>
      `${art("staccato")}<ornaments><trill-mark placement="${placement}"/></ornaments>`;
    const s = parseMusicXml(
      doc([
        note("C4", 8, { signs: trill("above") }) +
          note("E4", 8, { chord: true }) +
          note("C4", 8, { signs: trill("below") }) +
          note("E4", 8, { chord: true }),
      ]),
    );
    expect(signs(s.notes)).toEqual([
      { articulations: ["staccato"] },
      { articulations: ["staccato"], ornament: "trill" },
      { articulations: ["staccato"], ornament: "trill" },
      { articulations: ["staccato"] },
    ]);
  });

  test("a rolled chord is one roll, each time it is played", () => {
    const roll = { signs: "<arpeggiate/>" };
    const s = parseMusicXml(
      doc([
        FORWARD +
          note("C4", 16, roll) +
          note("E4", 16, { ...roll, chord: true }) +
          backup(16) +
          note("C3", 16, { ...roll, voice: 5, staff: 2 }) +
          BACKWARD,
      ]),
    );
    const rolls = s.notes.map((n) => n.signs!.rolled!);
    // Low C apart (its own staff), then C and E together, on each pass.
    expect(rolls[1]).toBe(rolls[2]!);
    expect(new Set(rolls).size).toBe(4);
  });

  test("rolls of two staves with the same number are one", () => {
    const roll = { signs: `<arpeggiate number="1"/>` };
    const s = parseMusicXml(
      doc([
        note("C4", 16, roll) +
          backup(16) +
          note("C3", 16, { ...roll, voice: 5, staff: 2 }),
      ]),
    );
    expect(s.notes[0]!.signs!.rolled).toBe(s.notes[1]!.signs!.rolled!);
  });

  test("the second voice, in the bars that have two", () => {
    const s = parseMusicXml(
      doc([
        note("E5", 16) +
          backup(16) +
          note("C5", 16, { voice: 2, tie: "start" }) +
          backup(16) +
          note("C3", 16, { voice: 5, staff: 2 }),
        // Voice 2 alone, still holding the tie.
        note("C5", 8, { voice: 2, tie: "stop" }) + note("D5", 8, { voice: 2 }),
      ]),
    );
    expect(s.notes.map((n) => [n.pitch, n.signs?.secondVoice])).toEqual([
      [48, undefined],
      [72, true],
      [76, undefined],
      [74, undefined],
    ]);
  });

  test("a right hand on the left hand's staff does not make the left hand second", () => {
    const s = parseMusicXml(
      doc([
        note("C5", 8) +
          note("D4", 8, { staff: 2 }) +
          backup(16) +
          note("C3", 16, { voice: 5, staff: 2 }),
        note("C5", 4).repeat(4) +
          backup(16) +
          note("C3", 16, { voice: 5, staff: 2 }),
      ]),
    );
    expect(s.notes.some((n) => n.signs?.secondVoice)).toBe(false);
  });

  test("the second voice in a file that numbers each staff's voices from 1", () => {
    const s = parseMusicXml(
      doc([
        note("C5", 16) +
          backup(16) +
          note("E3", 16, { staff: 2 }) +
          backup(16) +
          note("C3", 16, { voice: 2, staff: 2 }),
      ]),
    );
    expect(s.notes.map((n) => [n.pitch, n.signs?.secondVoice])).toEqual([
      [48, true],
      [52, undefined],
      [72, undefined],
    ]);
  });

  test("the second voice of a sparse left hand, each staff numbered from 1", () => {
    const s = parseMusicXml(
      doc([
        note("C5", 4).repeat(4) +
          backup(16) +
          note("E3", 16, { staff: 2 }) +
          backup(16) +
          note("C3", 16, { voice: 2, staff: 2 }),
        // Voice 2 alone on the left hand's staff is no second melody.
        note("C5", 4).repeat(4) +
          backup(16) +
          note("D3", 16, { voice: 2, staff: 2 }),
      ]),
    );
    const second = s.notes.filter((n) => n.signs?.secondVoice);
    expect(second.map((n) => n.pitch)).toEqual([48]);
  });

  test("with voices 1 and 2 as the two hands, neither is second on the other's staff", () => {
    const s = parseMusicXml(
      doc([
        note("C5", 8) +
          note("D4", 8, { staff: 2 }) +
          backup(16) +
          note("C3", 16, { voice: 2, staff: 2 }),
        note("C5", 4).repeat(4) +
          backup(16) +
          note("C3", 16, { voice: 2, staff: 2 }),
      ]),
    );
    expect(s.notes.some((n) => n.signs?.secondVoice)).toBe(false);
  });

  test("a second voice printed on the other staff stays its hand's", () => {
    const s = parseMusicXml(
      doc([
        note("C5", 4).repeat(4) +
          backup(16) +
          note("A3", 16, { voice: 2, staff: 2 }) +
          backup(16) +
          note("C3", 4, { voice: 5, staff: 2 }).repeat(4),
      ]),
    );
    const second = s.notes.filter((n) => n.signs?.secondVoice);
    expect(second.map((n) => [n.pitch, n.track, n.staff])).toEqual([
      [57, "P1-s1", 2],
    ]);
  });

  test("a rolled chord over both staves is one roll", () => {
    const roll = { signs: "<arpeggiate/>", voice: 5 };
    const s = parseMusicXml(
      doc([
        note("C5", 16) +
          backup(16) +
          note("C3", 16, { ...roll, staff: 2 }) +
          note("G3", 16, { ...roll, staff: 2, chord: true }) +
          note("E4", 16, { ...roll, chord: true }),
      ]),
    );
    const rolls = s.notes.flatMap((n) => n.signs?.rolled ?? []);
    expect(rolls).toHaveLength(3);
    expect(new Set(rolls).size).toBe(1);
  });

  test("a tied note keeps the signs of all its pieces, and its first voice", () => {
    const s = parseMusicXml(
      doc([
        note("C5", 16, { tie: "start", voice: 2, signs: art("accent") }),
        note("C5", 16, {
          tie: "stop",
          voice: 2,
          signs: `${art("tenuto")}<fermata/>`,
        }) +
          backup(16) +
          note("E5", 16),
      ]),
    );
    expect(s.notes[0]!.signs).toEqual({
      articulations: ["accent", "tenuto"],
      fermata: true,
    });
  });
});

describe("grace notes", () => {
  test("sit on the next main note of their voice, as distances, and are notes too", () => {
    const s = parseMusicXml(
      doc([
        note("C4", 16) + grace("B4", "", true),
        grace("D5") + note("C5", 16),
      ]),
    );
    expect(s.notes.map((n) => n.pitch).sort()).toEqual([60, 71, 72, 74]);
    expect(s.notes.find((n) => n.pitch === 72)!.signs).toEqual({
      grace: [
        { interval: -1, slashed: true },
        { interval: 2, slashed: false },
      ],
    });
  });

  test("a slur from a grace note starts on the main note; one that only joins the two is nothing", () => {
    const s = parseMusicXml(
      doc([
        grace("B3", slur("start", 1) + slur("start", 2)) +
          note("C4", 8, { signs: slur("stop", 1) }) +
          note("D4", 8, { signs: slur("stop", 2) }),
      ]),
    );
    expect(slurs(s)).toEqual([[0, 2]]);
  });

  test("before a rest or the end, they are skipped and listed", () => {
    const { score, skipped } = parseMusicXmlDocument(
      doc([
        grace("B3") + rest(8) + note("C4", 8),
        note("C4", 16) + grace("B3"),
      ]),
    );
    expect(score.notes.every((n) => n.signs === undefined)).toBe(true);
    expect(skipped).toEqual([
      { element: "grace", measure: "1", part: "P1" },
      { element: "grace", measure: "2", part: "P1" },
    ]);
  });
});

describe("grace notes with nowhere to go", () => {
  test("do not wait for a note bars later, nor cross into another ending", () => {
    const late = parseMusicXmlDocument(
      doc([note("C4", 16) + grace("B3"), rest(16, 2), note("C4", 16)]),
    );
    expect(late.score.notes.some((n) => n.signs)).toBe(false);
    expect(late.skipped).toHaveLength(1);
    const repeated = parseMusicXmlDocument(
      doc([FORWARD + note("C4", 16) + grace("B3") + BACKWARD, note("C4", 16)]),
    );
    expect(repeated.score.notes.some((n) => n.signs)).toBe(false);
    expect(repeated.skipped).toHaveLength(1);
  });
});

describe("slurs", () => {
  test("an end on a headless copy of a held note is on the held note", () => {
    const s = parseMusicXml(
      doc([
        note("C4", 16, { signs: slur("start", 2) }) +
          "<backup><duration>16</duration></backup>" +
          note("C4", 8, { signs: slur("start", 1) }).replace(
            "<notations>",
            "<notehead>none</notehead><notations>",
          ) +
          note("E4", 8, { signs: slur("stop", 1) + slur("stop", 2) }),
      ]),
    );
    expect(s.notes.map((n) => n.pitch)).toEqual([60, 64]);
    expect(slurs(s)).toEqual([
      [0, 2],
      [0, 2],
    ]);
  });

  test("a number is free again on the note it ends on, in either order", () => {
    const s = parseMusicXml(
      doc([
        note("C4", 4, { signs: slur("start") }) +
          note("D4", 4, { signs: slur("start") + slur("stop") }) +
          note("E4", 8, { signs: slur("stop") }),
      ]),
    );
    expect(slurs(s)).toEqual([
      [0, 1],
      [1, 2],
    ]);
  });

  test("a stop in an earlier voice than its start, across staves", () => {
    const { score, skipped } = parseMusicXmlDocument(
      doc([
        rest(8) +
          note("C5", 8, { signs: slur("stop") }) +
          backup(16) +
          note("C3", 16, { voice: 5, staff: 2, signs: slur("start") }),
      ]),
    );
    const [span] = slurEnds(score);
    expect([span!.from.track, span!.to.note.track]).toEqual(["P1-s2", "P1-s1"]);
    expect(skipped).toEqual([]);
  });

  test("onto a later piece of a tied note it lasts to that piece's end", () => {
    const s = parseMusicXml(
      doc([
        note("C4", 8, { signs: slur("start") }) +
          note("D4", 8, { tie: "start" }),
        note("D4", 8, { tie: "stop", signs: slur("stop") }) + rest(8),
      ]),
    );
    expect(s.notes[1]!.signs?.slurs).toMatchObject([{ end: "stop", at: 4 }]);
  });

  test("from a later piece of a tied note it starts there", () => {
    const s = parseMusicXml(
      doc([
        note("D4", 16, { tie: "start" }),
        note("D4", 8, { tie: "stop", signs: slur("start") }) +
          note("E4", 8, { signs: slur("stop") }),
      ]),
    );
    expect(s.notes[0]!.signs?.slurs).toMatchObject([{ end: "start", at: 4 }]);
  });

  test("a start written before the stop it follows, on two notes of a chord", () => {
    const { score, skipped } = parseMusicXmlDocument(
      doc([
        note("C4", 4, { signs: slur("start") }) +
          note("D4", 4, { signs: slur("start") }) +
          note("F4", 4, { chord: true, signs: slur("stop") }) +
          note("E4", 8, { signs: slur("stop") }),
      ]),
    );
    expect(slurs(score)).toEqual([
      [0, 1],
      [1, 2],
    ]);
    expect(skipped).toEqual([]);
  });

  test("one cut off by a repeat does not take a later slur's stop", () => {
    const stopsIn = (n: number) =>
      n === 1 ? note("D4", 16, { signs: slur("stop") }) : note("D4", 16);
    const ending = (n: number) =>
      `<barline><ending number="${n}" type="start"/></barline>${stopsIn(n)}<barline><ending number="${n}" type="stop"/>${n === 1 ? '<repeat direction="backward"/>' : ""}</barline>`;
    const { score, skipped } = parseMusicXmlDocument(
      doc([
        FORWARD + note("C4", 16, { signs: slur("start") }),
        ending(1),
        ending(2),
        // Bar 4, from beat 16: a slur whose stop is written first.
        rest(8) +
          note("C5", 8, { signs: slur("stop") }) +
          backup(16) +
          note("C3", 16, { voice: 2, signs: slur("start") }),
      ]),
    );
    expect(slurs(score)).toEqual([
      [0, 4],
      [16, 18],
    ]);
    expect(skipped).toEqual([]);
  });

  test("a lone start and a lone stop far apart are not joined", () => {
    const whole =
      note("C4", 8, { signs: slur("start") }) +
      note("D4", 8, { signs: slur("stop") });
    const { score, skipped } = parseMusicXmlDocument(
      doc([
        note("C4", 16, { signs: slur("start") }),
        whole,
        whole,
        note("C4", 16, { signs: slur("stop") }),
      ]),
    );
    expect(slurs(score)).toEqual([
      [4, 6],
      [8, 10],
    ]);
    expect(skipped.map((s) => s.measure)).toEqual(["1", "4"]);
  });

  test("a start left open by the first ending does not take the second's stop", () => {
    const ending = (n: number, notes: string) =>
      `<barline><ending number="${n}" type="start"/></barline>${notes}<barline><ending number="${n}" type="stop"/>${n === 1 ? '<repeat direction="backward"/>' : ""}</barline>`;
    const s = parseMusicXml(
      doc([
        FORWARD + note("C4", 16, { signs: slur("start") }),
        ending(
          1,
          note("D4", 8, { signs: slur("stop") }) +
            note("E4", 8, { signs: slur("start") }),
        ),
        ending(2, note("D4", 16, { signs: slur("stop") })),
      ]),
    );
    expect(slurs(s)).toEqual([
      [0, 4],
      [8, 12],
    ]);
  });

  test("a repeated bar repeats its slur", () => {
    const s = parseMusicXml(
      doc([
        FORWARD +
          note("C4", 8, { signs: slur("start") }) +
          note("D4", 8, { signs: slur("stop") }) +
          BACKWARD,
      ]),
    );
    expect(slurs(s)).toEqual([
      [0, 2],
      [4, 6],
    ]);
  });

  test("into a first and a second ending", () => {
    const ending = (n: number, type: string) =>
      `<barline><ending number="${n}" type="${type}"/>${n === 1 && type === "stop" ? '<repeat direction="backward"/>' : ""}</barline>`;
    const last = (n: number) =>
      ending(n, "start") +
      note("D4", 16, { signs: slur("stop") }) +
      ending(n, "stop");
    const { score, skipped } = parseMusicXmlDocument(
      doc([
        FORWARD + note("C4", 16, { signs: slur("start") }),
        last(1),
        last(2),
      ]),
    );
    expect(slurs(score)).toEqual([
      [0, 4],
      [8, 12],
    ]);
    expect(skipped).toEqual([]);
  });

  test("an end with no other half is skipped and listed", () => {
    const { score, skipped } = parseMusicXmlDocument(
      doc([
        note("C4", 8, { signs: slur("stop") }) +
          note("D4", 8, { signs: slur("start", 2) }),
        note("E4", 16),
      ]),
    );
    expect(score.notes.every((n) => n.signs === undefined)).toBe(true);
    expect(skipped).toEqual([
      { element: "slur", measure: "1", part: "P1" },
      { element: "slur", measure: "1", part: "P1" },
    ]);
  });
});

describe("what belongs to a moment", () => {
  const dynamics = (mark: string) =>
    direction(`<dynamics><${mark}/></dynamics>`);
  const wedge = (type: string) => direction(`<wedge type="${type}"/>`);

  test("a level spans to the next one; an accent has no length", () => {
    const s = parseMusicXml(
      doc([
        dynamics("p") + note("C4", 8) + dynamics("sf") + note("C4", 8),
        dynamics("f") + note("C4", 16),
      ]),
    );
    expect(annotations(s, "dynamic")).toEqual([
      [0, 4, { mark: "p" }],
      [2, 2, { mark: "sf" }],
      [4, 8, { mark: "f" }],
    ]);
  });

  test("a repeat restates the level the repeated bars start at", () => {
    const s = parseMusicXml(
      doc([
        FORWARD + dynamics("p") + note("C4", 16),
        dynamics("f") + note("C4", 16) + BACKWARD,
      ]),
    );
    expect(annotations(s, "dynamic").map((a) => a[0])).toEqual([0, 4, 8, 12]);
  });

  test("hairpins run from their opening to their stop; an open one is skipped", () => {
    const { score, skipped } = parseMusicXmlDocument(
      doc([
        wedge("crescendo") + note("C4", 8) + wedge("stop") + note("C4", 8),
        wedge("diminuendo") + note("C4", 16),
        note("C4", 16) + wedge("stop") + wedge("crescendo"),
      ]),
    );
    expect(annotations(score, "hairpin")).toEqual([
      [0, 2, { direction: "crescendo" }],
      [4, 12, { direction: "diminuendo" }],
    ]);
    expect(skipped).toEqual([{ element: "wedge", measure: "3", part: "P1" }]);
  });

  test("two hairpins meeting on a beat, the second written first", () => {
    const { score, skipped } = parseMusicXmlDocument(
      doc([
        wedge("crescendo") +
          note("C4", 8) +
          wedge("diminuendo") +
          wedge("stop") +
          note("C4", 8) +
          wedge("stop"),
      ]),
    );
    expect(annotations(score, "hairpin")).toEqual([
      [0, 2, { direction: "crescendo" }],
      [2, 4, { direction: "diminuendo" }],
    ]);
    expect(skipped).toEqual([]);
  });

  test("a sign does not make the song longer", () => {
    const s = parseMusicXml(doc([dynamics("p") + note("C4", 8) + rest(8)]));
    expect(annotations(s, "dynamic")).toEqual([[0, 2, { mark: "p" }]]);
  });

  test("words are about the tempo or the expression", () => {
    const about = (text: string, rest = "") => {
      const [a] = annotations(
        parseMusicXml(doc([words(text, rest) + note("C4", 16)])),
        "direction",
      );
      return a && (a[2] as { about: string }).about;
    };
    for (const t of [
      "Andante",
      "poco rit.",
      "a tempo",
      "con moto",
      "più mosso",
      "e rallent.",
      "Cédez",
      "Mäßig",
      "Schneller",
      "Vite",
    ])
      expect([t, about(t)]).toEqual([t, "tempo"]);
    for (const t of [
      "dolce",
      "cresc.",
      "dim. e rall.",
      "sotto voce",
      "ritmico",
      "ten.",
    ])
      expect([t, about(t)]).toEqual([t, "expression"]);
    // The direction itself sets the tempo: the words are about it.
    expect(about("Feierlich", `<sound tempo="60"/>`)).toBe("tempo");
    for (const t of ["♯", "D.C. al Fine", "Fine", "3"])
      expect([t, about(t)]).toEqual([t, undefined]);
  });

  test("words split around a metronome mark read as one line", () => {
    const s = parseMusicXml(
      doc([
        `<direction><direction-type><words>Allegro</words></direction-type><direction-type><words>(</words></direction-type><direction-type><metronome><beat-unit>quarter</beat-unit><per-minute>120</per-minute></metronome></direction-type><direction-type><words>)</words></direction-type></direction>` +
          note("C4", 16),
      ]),
    );
    expect(annotations(s, "direction")).toEqual([
      [0, 0, { text: "Allegro", about: "tempo" }],
    ]);
  });
});

describe("the pedal", () => {
  test("start, change and stop, on every staff of the part", () => {
    const s = parseMusicXml(
      doc([
        note("C5", 16) +
          backup(16) +
          pedal("start") +
          note("C3", 8, { voice: 5, staff: 2 }) +
          pedal("change") +
          note("D3", 8, { voice: 5, staff: 2 }) +
          pedal("stop"),
      ]),
    );
    const lane = [
      [0, true],
      [2, false],
      [2, true],
      [4, false],
    ];
    for (const track of ["P1-s1", "P1-s2"])
      expect(pedals(s, track)).toEqual(lane);
  });

  test("a stop and a start on one beat are a change, in either order", () => {
    for (const both of [
      pedal("stop") + pedal("start"),
      pedal("start") + pedal("stop"),
    ]) {
      const s = parseMusicXml(
        doc([
          pedal("start") + note("C4", 8) + both + note("C4", 8) + pedal("stop"),
        ]),
      );
      expect(pedals(s)).toEqual([
        [0, true],
        [2, false],
        [2, true],
        [4, false],
      ]);
    }
  });

  test("holds the notes under it to the lift, and none that end where it starts", () => {
    const s = parseMusicXml(
      doc([
        note("C4", 4) +
          pedal("start") +
          note("D4", 4) +
          note("E4", 4) +
          pedal("change") +
          note("F4", 2) +
          rest(2) +
          pedal("stop"),
      ]),
    );
    const held = resolvePedalSustain(s.notes, s.pedalEvents);
    expect(s.notes.map((n) => held.get(n))).toEqual([
      undefined, // ends on the press
      3, // rings to the change
      undefined, // ends on the change
      4, // rings to the stop
    ]);
  });

  test("a press lifted on its own beat is no press", () => {
    const s = parseMusicXml(
      doc([pedal("start") + pedal("stop") + note("C4", 16)]),
    );
    expect(pedals(s)).toEqual([]);
  });

  test("a second start with no stop between is a change", () => {
    const s = parseMusicXml(
      doc([pedal("start") + note("C4", 8) + pedal("start") + note("C4", 8)]),
    );
    expect(pedals(s)).toEqual([
      [0, true],
      [2, false],
      [2, true],
    ]);
  });

  test("the middle pedal and the line's own marks move nothing", () => {
    const s = parseMusicXml(
      doc([
        pedal("sostenuto") +
          note("C4", 8) +
          pedal("continue") +
          note("C4", 8) +
          pedal("stop"),
      ]),
    );
    expect(pedals(s)).toEqual([]);
  });

  test("a repeat lifts a press it cuts off from its stop", () => {
    const s = parseMusicXml(
      doc([
        FORWARD + note("C4", 16),
        pedal("start") + note("C4", 16) + BACKWARD,
        pedal("stop") + note("C4", 16),
      ]),
    );
    // Bar 3's stop comes straight after the second pass only.
    expect(pedals(s)).toEqual([
      [4, true],
      [8, false],
      [12, true],
      [16, false],
    ]);
  });

  test("a press is held across a repeat whose first mark is its stop", () => {
    const s = parseMusicXml(
      doc([
        FORWARD + note("C4", 8) + pedal("stop") + note("C4", 8),
        pedal("start") + note("C4", 16) + BACKWARD,
      ]),
    );
    expect(pedals(s)).toEqual([
      [4, true],
      [10, false],
      [12, true],
    ]);
  });
});
