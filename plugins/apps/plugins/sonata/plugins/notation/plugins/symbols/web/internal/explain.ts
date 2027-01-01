import {
  alteredLetters,
  spelledName,
  type SheetMark,
  type SheetNote,
  type SheetSystem,
} from "@plugins/apps/plugins/sonata/plugins/notation/plugins/engraver/core";
import { termsOf, type Term } from "./words";

// What each mark is called and what to do at the piano, for someone learning to
// read. A sign or a word not known here has no explanation: never a guess.

/** What to say of a mark. */
export type Explanation =
  | { readonly kind: "sign"; readonly name: string; readonly says: string }
  /** Several words, each with its meaning. */
  | { readonly kind: "terms"; readonly terms: readonly Term[] };

type Sign = readonly [name: string, says: string];

const sign = ([name, says]: Sign): Explanation => ({
  kind: "sign",
  name,
  says,
});
const lookUp = (
  table: Readonly<Record<string, Sign>>,
  key: string | undefined,
): Explanation | null => {
  const found = key === undefined ? undefined : table[key];
  return found === undefined ? null : sign(found);
};

/** Names of lengths, from the whole note down, each half of the one before. */
const LENGTHS = [
  "whole",
  "half",
  "quarter",
  "eighth",
  "16th",
  "32nd",
  "64th",
  "128th",
  "256th",
];
const EIGHTH = 3;
const CLEFS: Readonly<Record<string, Sign>> = (() => {
  const treble =
    "Used for higher notes, usually the right hand. Its curl circles the line of the G above middle C";
  const bass =
    "Used for lower notes, usually the left hand. Its two dots sit around the line of the F below middle C";
  const c: Sign = ["C clef", "The line through its middle is middle C."];
  const high = (n: string) => `. The small ${n} above it: play everything`;
  const low = (n: string) => `. The small ${n} below it: play everything`;
  const g: Sign = ["Treble clef (G clef)", `${treble}.`];
  const f: Sign = ["Bass clef (F clef)", `${bass}.`];
  return {
    E050: g,
    E07A: g,
    E053: [
      "Treble clef, an octave higher",
      `${treble}${high("8")} one octave higher.`,
    ],
    E054: [
      "Treble clef, two octaves higher",
      `${treble}${high("15")} two octaves higher.`,
    ],
    E052: [
      "Treble clef, an octave lower",
      `${treble}${low("8")} one octave lower.`,
    ],
    E051: [
      "Treble clef, two octaves lower",
      `${treble}${low("15")} two octaves lower.`,
    ],
    E062: f,
    E07C: f,
    E065: [
      "Bass clef, an octave higher",
      `${bass}${high("8")} one octave higher.`,
    ],
    E066: [
      "Bass clef, two octaves higher",
      `${bass}${high("15")} two octaves higher.`,
    ],
    E064: [
      "Bass clef, an octave lower",
      `${bass}${low("8")} one octave lower.`,
    ],
    E063: [
      "Bass clef, two octaves lower",
      `${bass}${low("15")} two octaves lower.`,
    ],
    E05C: c,
    E07B: c,
  };
})();

const ARTICULATIONS: Readonly<Record<string, Sign>> = (() => {
  const both = (above: string, below: string, s: Sign) => ({
    [above]: s,
    [below]: s,
  });
  return {
    ...both("E4A0", "E4A1", [
      "Accent",
      "Play this note louder than those around it.",
    ]),
    ...both("E4A2", "E4A3", [
      "Staccato",
      "Play the note short: let go of the key at once.",
    ]),
    ...both("E4A4", "E4A5", [
      "Tenuto",
      "Hold the note for its full length, leaning on it a little.",
    ]),
    ...both("E4A6", "E4A7", [
      "Staccatissimo",
      "Play the note as short as possible.",
    ]),
    ...both("E4A8", "E4A9", [
      "Staccatissimo",
      "Play the note as short as possible.",
    ]),
    ...both("E4AA", "E4AB", [
      "Staccatissimo",
      "Play the note as short as possible.",
    ]),
    ...both("E4AC", "E4AD", [
      "Marcato",
      "A strong accent: play this note much louder than those around it.",
    ]),
    ...both("E4AE", "E4AF", ["Marcato and staccato", "Strong and short."]),
    ...both("E4B0", "E4B1", [
      "Accent and staccato",
      "Louder than the notes around it, and short.",
    ]),
    ...both("E4B2", "E4B3", [
      "Tenuto and staccato",
      "Lean on the note, then leave a small gap before the next.",
    ]),
    ...both("E4B4", "E4B5", [
      "Tenuto and accent",
      "Louder than the notes around it, and held for its full length.",
    ]),
  };
})();

const ORNAMENTS: Readonly<Record<string, Sign>> = {
  E566: [
    "Trill",
    "Alternate quickly between this note and the one just above, for as long as the note lasts.",
  ],
  E567: [
    "Turn",
    "Circle the note quickly: the one above, the note, the one below, the note.",
  ],
  E568: [
    "Inverted turn",
    "Circle the note quickly: the one below, the note, the one above, the note.",
  ],
  E56C: [
    "Short trill",
    "Quickly play the note, the one just above, and the note again.",
  ],
  E56D: [
    "Mordent",
    "Quickly play the note, the one just below, and the note again.",
  ],
};

const DYNAMICS: Readonly<Record<string, Sign>> = {
  pppppp: ["pppppp", "As soft as you possibly can."],
  ppppp: ["ppppp", "As soft as you possibly can."],
  pppp: ["pppp", "As soft as you can."],
  ppp: ["ppp, pianississimo", "Extremely soft."],
  pp: ["pp, pianissimo", "Very soft."],
  p: ["p, piano", "Soft."],
  mp: ["mp, mezzo piano", "Medium soft."],
  mf: ["mf, mezzo forte", "Medium loud."],
  f: ["f, forte", "Loud."],
  ff: ["ff, fortissimo", "Very loud."],
  fff: ["fff, fortississimo", "Extremely loud."],
  ffff: ["ffff", "As loud as you can."],
  fffff: ["fffff", "As loud as you possibly can."],
  ffffff: ["ffffff", "As loud as you possibly can."],
  fp: ["fp, forte piano", "Strike loud, then soft at once."],
  sf: ["sf, sforzando", "A sudden strong accent on this note."],
  sfz: ["sfz, sforzando", "A sudden strong accent on this note."],
  sffz: ["sffz, sforzando", "A sudden, very strong accent on this note."],
  fz: ["fz, forzando", "A sudden strong accent on this note."],
  rf: ["rf, rinforzando", "Suddenly stronger, on this note or a short group."],
  rfz: [
    "rfz, rinforzando",
    "Suddenly stronger, on this note or a short group.",
  ],
  sfp: ["sfp, sforzando piano", "A sudden strong accent, then soft at once."],
  sfpp: [
    "sfpp, sforzando pianissimo",
    "A sudden strong accent, then very soft at once.",
  ],
};
/** SMuFL's dynamics, each sign to its letters. */
const DYNAMIC_LETTERS: Readonly<Record<string, string>> = {
  E520: "p",
  E521: "m",
  E522: "f",
  E523: "r",
  E524: "s",
  E525: "z",
  E527: "pppppp",
  E528: "ppppp",
  E529: "pppp",
  E52A: "ppp",
  E52B: "pp",
  E52C: "mp",
  E52D: "mf",
  E52F: "ff",
  E530: "fff",
  E531: "ffff",
  E532: "fffff",
  E533: "ffffff",
  E534: "fp",
  E535: "fz",
  E536: "sf",
  E537: "sfp",
  E538: "sfpp",
  E539: "sfz",
  E53B: "sffz",
  E53C: "rf",
  E53D: "rfz",
};

/** A rest is one voice's: the staff may hold another, which plays on. */
const OTHERS = "Notes printed above or below it still play.";

/** Kinds that always mean the same. */
const SAME = {
  "double-barline": ["Double bar line", "The end of a section. Keep going."],
  barline: ["Bar line", "Separates two bars. Accidentals stop counting here."],
  "final-barline": [
    "Final bar line",
    "The end of the piece, or of a part of it.",
  ],
  "repeat-start": [
    "Start of a repeat",
    "When you meet the closing repeat sign, come back here.",
  ],
  "repeat-end": [
    "Repeat",
    "Go back to the opening repeat sign, or to the beginning if there is none, and play again. The second time, go on.",
  ],
  "repeat-both": [
    "Two repeats",
    "Repeat the part that ends here, then the part that starts here.",
  ],
  fermata: [
    "Fermata",
    "Hold the note or the rest longer than written, as long as feels right.",
  ],
  glissando: [
    "Glissando",
    "Slide quickly over the keys from one note to the other.",
  ],
  slur: [
    "Slur",
    "Play the notes under the curve smoothly connected (legato), as one phrase.",
  ],
  tie: [
    "Tie",
    "Joins two notes of the same pitch: play the first and keep holding it. Do not strike the second.",
  ],
  "let-ring": [
    "Let ring",
    "Let the note go on sounding, with the pedal if need be. There is no second note to play.",
  ],
  crescendo: [
    "Crescendo",
    "Get louder little by little, from the point to the open end.",
  ],
  diminuendo: [
    "Diminuendo",
    "Get softer little by little, from the open end to the point.",
  ],
  breath: [
    "Breath mark",
    "Lift your hand for a moment before going on, without changing the beat.",
  ],
  caesura: ["Caesura", "Stop: a short silence, then go on."],
  "bar-rest": ["Whole bar rest", `Silence for the whole bar. ${OTHERS}`],
  rehearsal: [
    "Rehearsal mark",
    "A landmark, to find this place in the score. Nothing to play.",
  ],
  "chord-symbol": [
    "Chord name",
    "The harmony at this point, for playing along or making up your own accompaniment. The written notes already are complete.",
  ],
  lyrics: ["Lyrics", "The words to sing on the notes above."],
} satisfies Partial<Record<SheetMark["kind"], Sign>>;

/** What `mark` means where it stands, `null` when that is not known. */
export function explain(
  mark: SheetMark,
  system: SheetSystem,
  x: number,
): Explanation | null {
  const { kind, glyphs, text } = mark;
  const first = glyphs[0];
  const placed = system.notes.find((n) => n.note.id === mark.note);
  const note = placed?.note;
  switch (kind) {
    case "clef":
      return lookUp(CLEFS, first);
    case "articulation":
      return lookUp(ARTICULATIONS, first);
    case "ornament":
      return ornament(glyphs);
    case "arpeggio":
      return glyphs.some((g) => g === "EAAA" || g === "EAAE")
        ? sign([
            "Rolled chord, downwards",
            "Play the notes of the chord quickly one after the other, from the highest down, and hold them.",
          ])
        : sign([
            "Rolled chord (arpeggio)",
            "Play the notes of the chord quickly one after the other, from the lowest up, and hold them.",
          ]);
    case "brace":
      // A curved one: a bracket has glyphs at its ends, a plain line is straight.
      if (glyphs.length > 0 || mark.lines.every((l) => l.length <= 4))
        return sign(["Bracket", "Joins staves played at the same time."]);
      return sign([
        "Brace",
        system.staves.length === 2
          ? "Joins the two staves played together: usually the right hand on the upper one, the left hand on the lower one."
          : "Joins the staves played together.",
      ]);
    case "key":
      return keySignature(glyphs);
    case "meter":
      return meter(text, first);
    case "bar-number":
      return text === ""
        ? null
        : sign([
            `Bar ${text}`,
            "The number of the bar this line starts with. Nothing to play.",
          ]);
    case "ending":
      return ending(text);
    case "repeat-mark":
      return first === "E047"
        ? sign([
            "Segno",
            "A landmark: come back here when the music says D.S. (dal segno).",
          ])
        : first === "E048"
          ? sign([
              "Coda sign",
              "After going back, jump from the first of these signs to the second, where the ending starts.",
            ])
          : words(text);
    case "accidental":
      return note === undefined ? null : accidental(glyphs, note);
    case "fingering":
      return fingering(text);
    case "tremolo":
      return tremolo(mark);
    case "flag":
      return note?.grace
        ? GRACE
        : shortNote(
            Math.floor((parseInt(first!, 16) - 0xe240) / 2) + 1,
            "flag",
          );
    case "beam":
      return note?.grace ? GRACE : shortNote(beamsAt(mark, x), "beam");
    case "dot":
      return dots(mark);
    case "rest": {
      const length = LENGTHS[parseInt(first ?? "", 16) - 0xe4e3];
      return length === undefined
        ? null
        : sign([
            `${capital(length)} rest`,
            `Silence, for as long as ${a(length)} note. ${OTHERS}`,
          ]);
    }
    case "multi-rest":
      return text === ""
        ? null
        : sign(["Long rest", `This part is silent for ${text} bars.`]);
    case "tuplet":
      return tuplet(text);
    case "octave":
      return octave(mark, system);
    case "pedal":
      return pedal(glyphs);
    case "dynamic": {
      const letters = glyphs.map((g) => DYNAMIC_LETTERS[g] ?? "?").join("");
      return letters === "" ? words(text) : lookUp(DYNAMICS, letters);
    }
    case "tempo":
    case "words":
      return words(text);
    case "double-barline":
    case "barline":
    case "final-barline":
    case "repeat-start":
    case "repeat-end":
    case "repeat-both":
    case "fermata":
    case "glissando":
    case "slur":
    case "tie":
    case "let-ring":
    case "crescendo":
    case "diminuendo":
    case "breath":
    case "caesura":
    case "bar-rest":
    case "rehearsal":
    case "chord-symbol":
    case "lyrics":
      return sign(SAME[kind]);
    case "bracket":
      // What a bracket over the notes stands for is up to the editor.
      return null;
  }
}

const GRACE = sign([
  "Grace note",
  "An ornament: usually played very quickly, just before the main note, without a place in the count. In older music, one without a slash can take part of the main note's time.",
]);

/** An ornament, with or without the accidental of its other note. */
function ornament(glyphs: readonly string[]): Explanation | null {
  const code = glyphs.find((g) => g in ORNAMENTS);
  const found = code === undefined ? undefined : ORNAMENTS[code];
  if (found === undefined) return null;
  const [name, says] = found;
  return glyphs.some((g) => g in ACCIDENTALS)
    ? sign([name, `${says} The small sign with it changes the note beside it.`])
    : sign(found);
}

/** Its strokes: across the stem, or beams between two notes. */
function tremolo({ glyphs, lines }: SheetMark): Explanation {
  const between = glyphs.length === 0;
  const strokes = between ? lines.length : parseInt(glyphs[0]!, 16) - 0xe21f;
  const what = between
    ? "Alternate between the two notes"
    : "Repeat the note, or the chord,";
  return sign([
    "Tremolo",
    strokes >= 3
      ? `${what} as fast as you can, for the written length.`
      : `${what} in quick even notes, for the written length. On a quarter note or longer, one stroke means eighth notes, two mean 16th notes.`,
  ]);
}

const DOTS: readonly Sign[] = [
  ["Dot", "Makes the note or the rest before it last half as long again."],
  [
    "Double dot",
    "Makes the note or the rest before it last three quarters longer.",
  ],
  [
    "Triple dot",
    "Makes the note or the rest before it last seven eighths longer.",
  ],
];
/** Those at one height count: a chord has as many for each of its notes. */
function dots({ boxes }: SheetMark): Explanation | null {
  const rows = new Map<number, number>();
  for (const b of boxes) {
    const row = Math.round(b.y0);
    rows.set(row, (rows.get(row) ?? 0) + 1);
  }
  const found = DOTS[Math.max(...rows.values()) - 1];
  return found === undefined ? null : sign(found);
}

const PEDAL = { down: "E650", up: "E655", middle: "E659" };
function pedal(glyphs: readonly string[]): Explanation | null {
  if (glyphs.length === 0)
    return sign([
      "Pedal line",
      "Keep the sustain pedal (the right one) down all along the line. At a notch, let it up and press it again at once. Let go where the line ends.",
    ]);
  if (glyphs.includes(PEDAL.middle))
    return sign([
      "Sostenuto pedal",
      "Press the middle pedal: only the notes held at that moment keep sounding.",
    ]);
  const down = glyphs.includes(PEDAL.down);
  if (glyphs.includes(PEDAL.up))
    return down
      ? sign([
          "Pedal change",
          "Let the sustain pedal up and press it again at once.",
        ])
      : sign(["Pedal up", "Let go of the pedal."]);
  return down
    ? sign([
        "Pedal down",
        "Press the sustain pedal (the right one) and hold it until the star or the next mark.",
      ])
    : null;
}

const capital = (s: string): string => s[0]!.toUpperCase() + s.slice(1);
const a = (length: string): string =>
  `${length === "eighth" ? "an" : "a"} ${length}`;

function shortNote(count: number, by: "flag" | "beam"): Explanation | null {
  const length = LENGTHS[EIGHTH + count - 1];
  const double = LENGTHS[EIGHTH + count - 2];
  if (count < 1 || length === undefined || double === undefined) return null;
  const many = `${count} ${by}s`;
  return sign([
    `${capital(length)} notes`,
    `${count === 1 ? `One ${by}` : many}: each note lasts half as long as ${a(double)} note.`,
  ]);
}

/** How many beams are over each other at `x`. */
function beamsAt({ lines }: SheetMark, x: number): number {
  const spans = lines.map((l) => [l[0]!, l.at(-2)!] as const);
  const left = Math.min(...spans.map(([x0]) => x0));
  const right = Math.max(...spans.map(([, x1]) => x1));
  const at = Math.max(left + 1, Math.min(x, right - 1));
  return spans.filter(([x0, x1]) => x0 <= at && at <= x1).length;
}

function keySignature(glyphs: readonly string[]): Explanation | null {
  const count = (code: string) => glyphs.filter((g) => g === code).length;
  const fifths = count("E262") - count("E260");
  if (fifths === 0)
    return count("E261") === 0
      ? null
      : sign([
          "Key signature cancelled",
          "The sharps or flats of the signature before no longer count.",
        ]);
  const letters = alteredLetters(fifths).map((diatonic) =>
    spelledName({ diatonic, alter: 0 }, { octave: false }),
  );
  const list =
    letters.length === 1
      ? letters[0]!
      : `${letters.slice(0, -1).join(", ")} and ${letters.at(-1)!}`;
  return sign([
    "Key signature",
    `Play every ${list}, high or low, as a ${fifths > 0 ? "sharp" : "flat"}.`,
  ]);
}

const SEVERAL: Readonly<Record<string, string>> = {
  6: "two",
  9: "three",
  12: "four",
};
function meter(text: string, glyph: string | undefined): Explanation | null {
  if (glyph === "E08A")
    return sign([
      "Common time",
      "The same as 4/4: four quarter notes in each bar.",
    ]);
  if (glyph === "E08B")
    return sign([
      "Cut time",
      "The same as 2/2: two beats in each bar, each a half note long.",
    ]);
  const [top, bottom] = text.split("/");
  const unit = LENGTHS[Math.log2(Number(bottom))];
  if (!top || unit === undefined) return null;
  if (top.includes("+")) {
    const sum = top.split("+").reduce((n, part) => n + Number(part), 0);
    return sign([
      `Time signature ${text}`,
      `Each bar lasts ${sum} ${unit} notes, grouped as ${top}.`,
    ]);
  }
  const groups = Number(bottom) >= 8 ? SEVERAL[top] : undefined;
  return sign([
    `Time signature ${text}`,
    groups === undefined
      ? top === "1"
        ? `Each bar lasts one ${unit} note.`
        : `Each bar lasts ${top} ${unit} notes.`
      : `Each bar lasts ${top} ${unit} notes, usually felt as ${groups} beats of three.`,
  ]);
}

/** A bound on a range such as "1-3", against a misprint. */
const MOST_TIMES = 12;
function ending(text: string): Explanation | null {
  const times = [...text.matchAll(/(\d+)(?:\s*[-–]\s*(\d+))?/g)].flatMap(
    ([, from, to]) => {
      const first = Number(from);
      const count = Math.min(MOST_TIMES, Number(to ?? from) - first + 1);
      return Array.from({ length: Math.max(1, count) }, (_, i) => first + i);
    },
  );
  if (times.length === 0) return null;
  if (times.length > 1)
    return sign([
      `Endings ${times.join(", ")}`,
      `Play these bars only on times ${times.join(", ")} through the repeat.`,
    ]);
  return times[0] === 1
    ? sign([
        "First ending",
        "Play these bars the first time only, then repeat.",
      ])
    : sign([
        `Ending ${times[0]}`,
        `On time ${times[0]} through, skip the ending before and play these bars instead.`,
      ]);
}

const ACCIDENTALS: Readonly<
  Record<string, { name: string; does: (letter: string) => string }>
> = {
  E262: {
    name: "Sharp",
    does: (l) => `Raises ${l}: play the very next key to its right.`,
  },
  E260: {
    name: "Flat",
    does: (l) => `Lowers ${l}: play the very next key to its left.`,
  },
  E261: {
    name: "Natural",
    does: (l) => `Cancels a sharp or a flat: play plain ${l}, the white key.`,
  },
  E263: {
    name: "Double sharp",
    does: (l) =>
      `Raises ${l} twice: play two keys to its right, counting the black ones.`,
  },
  E264: {
    name: "Double flat",
    does: (l) =>
      `Lowers ${l} twice: play two keys to its left, counting the black ones.`,
  },
};
const BRACKET = "E26A";

function accidental(
  glyphs: readonly string[],
  { diatonic }: SheetNote,
): Explanation | null {
  const found = glyphs.flatMap((g) => ACCIDENTALS[g] ?? []);
  if (found.length !== 1) return null;
  const { name, does } = found[0]!;
  const letter = spelledName({ diatonic, alter: 0 }, { octave: false });
  return glyphs.includes(BRACKET)
    ? sign([
        `${name}, as a reminder`,
        `${does(letter)} In brackets because it only confirms what already holds.`,
      ])
    : sign([
        name,
        `${does(letter)} It holds for this line or space until the bar line.`,
      ]);
}

const FINGERS = [
  "thumb",
  "index finger",
  "middle finger",
  "ring finger",
  "little finger",
];
function fingering(text: string): Explanation | null {
  const fingers = text.split(/\s*[-–]\s*/).map((f) => FINGERS[Number(f) - 1]);
  const [one, two] = fingers;
  if (one === undefined || fingers.length > 2) return null;
  if (fingers.length === 1)
    return sign([
      `Finger ${text}`,
      `Play this note with your ${one}. Fingers count from the thumb, 1, to the little finger, 5.`,
    ]);
  return two === undefined
    ? null
    : sign([
        `Fingers ${text}`,
        `Play the note with your ${one}, then change to your ${two} while holding the key.`,
      ]);
}

const TUPLETS: Readonly<Record<string, Sign>> = {
  2: ["Duplet", "Two equal notes in the time of three."],
  3: ["Triplet", "Three equal notes in the time of two."],
  4: ["Quadruplet", "Four equal notes in the time of three."],
};
function tuplet(text: string): Explanation | null {
  const [count, time] = text.split(":");
  if (!count) return null;
  const known = TUPLETS[count];
  if (time)
    return sign([
      known?.[0] ?? `Group of ${count}`,
      `${count} equal notes in the time of ${time}.`,
    ]);
  return known !== undefined
    ? sign(known)
    : sign([
        `Group of ${count}`,
        `${count} notes spread evenly over a time that normally holds another number of them.`,
      ]);
}

/** Higher or lower: what the notes under it do, its sign alone does not say. */
function octave(mark: SheetMark, system: SheetSystem): Explanation | null {
  const xs = [
    ...mark.boxes.flatMap((b) => [b.x0, b.x1]),
    ...mark.lines.flatMap((l) => l.filter((_, i) => i % 2 === 0)),
  ];
  const y = mark.boxes[0]?.y0 ?? mark.lines[0]?.[1];
  if (y === undefined) return null;
  const [x0, x1] = [Math.min(...xs), Math.max(...xs)];
  const near = system.notes
    .filter(
      (n) => n.note.diatonic !== n.written && n.x + n.w >= x0 && n.x <= x1,
    )
    .sort((p, q) => Math.abs(p.y - y) - Math.abs(q.y - y))[0];
  if (near === undefined) return null;
  const shift = near.note.diatonic - near.written;
  const count = Math.abs(shift) / 7;
  const [by, name] =
    count === 1
      ? ["one octave", "8va"]
      : count === 2
        ? ["two octaves", "15ma"]
        : [];
  if (by === undefined) return null;
  const where = shift > 0 ? "higher" : "lower";
  return sign([
    shift > 0
      ? `${name}, ${by} higher`
      : `${count === 1 ? "8vb" : "15mb"}, ${by} lower`,
    `Play the notes along the dashed line ${by} ${where} than written.`,
  ]);
}

/** The notes a metronome mark counts in (SMuFL), by their length. */
const BEAT_NOTES: Readonly<Record<string, number>> = {
  "\uECA2": 0,
  "\uECA3": 1,
  "\uECA4": 1,
  "\uECA5": 2,
  "\uECA6": 2,
  "\uECA7": 3,
  "\uECA8": 3,
  "\uECA9": 4,
  "\uECAA": 4,
};
const METRONOME =
  /([\uECA2-\uECAA])\s*([\uECB7.]?)\s*=\s*(\D{0,6}?)\s*(\d+(?:[.,]\d+)?)(?:\s*[-–]\s*(\d+))?/u;

/** Words, a metronome mark and dynamics, as tempo marks and directions mix them. */
function words(text: string): Explanation | null {
  const terms: Term[] = [];
  const beat = METRONOME.exec(text);
  let rest = text;
  if (beat !== null) {
    rest = text.replace(beat[0], " ");
    const length = LENGTHS[BEAT_NOTES[beat[1]!]!];
    const pace = beat[5] === undefined ? beat[4]! : `${beat[4]} to ${beat[5]}`;
    terms.push({
      printed: `${beat[3] ? "About " : ""}${pace} beats a minute`,
      full: null,
      means: `The speed: ${pace} ${beat[2] ? "dotted " : ""}${length} notes a minute. Set a metronome to ${pace} to hear it.`,
    });
  }
  const signs = rest.match(/[\uE520-\uE53D]+/gu) ?? [];
  for (const s of signs) {
    const letters = [...s]
      .map(
        (c) =>
          DYNAMIC_LETTERS[c.codePointAt(0)!.toString(16).toUpperCase()] ?? "?",
      )
      .join("");
    const found = DYNAMICS[letters];
    if (found !== undefined)
      terms.push({ printed: found[0], full: null, means: found[1] });
  }
  terms.unshift(...termsOf(rest.replace(/[\uE000-\uF8FF]/gu, " ")));
  if (terms.length === 0) return null;
  return { kind: "terms", terms };
}
