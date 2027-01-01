import { describe, expect, test } from "bun:test";
import type {
  PlacedNote,
  SheetMark,
  SheetSystem,
} from "@plugins/apps/plugins/sonata/plugins/notation/plugins/engraver/core";
import { explain } from "./explain";
import { markAt } from "./mark-at";

const mark = (kind: SheetMark["kind"], more: Partial<SheetMark> = {}) =>
  ({
    kind,
    glyphs: [],
    text: "",
    note: null,
    boxes: [],
    lines: [],
    ...more,
  }) satisfies SheetMark;

const box = (x0: number, y0: number, x1: number, y1: number) => ({
  x0,
  y0,
  x1,
  y1,
});

/** F5 on the top line, printed an octave lower than it sounds where shifted. */
const note = (id: string, x: number, shift = 0, grace = false) =>
  ({
    note: { id, diatonic: 38 + shift, alter: 0, grace },
    x,
    w: 200,
    y: 0,
    written: 38,
  }) as unknown as PlacedNote;

const system = (marks: SheetMark[], notes: PlacedNote[] = []) =>
  ({ marks, notes, staves: [{}, {}] }) as unknown as SheetSystem;

const name = (m: SheetMark, notes: PlacedNote[] = [], x = 0) => {
  const found = explain(m, system([m], notes), x);
  return found?.kind === "sign" ? found.name : (found?.terms ?? null);
};

describe("what a mark means", () => {
  test("an accidental speaks of its own note", () => {
    const sharp = mark("accidental", { glyphs: ["E262"], note: "n" });
    expect(explain(sharp, system([sharp], [note("n", 0)]), 0)).toMatchObject({
      name: "Sharp",
      says: expect.stringContaining("Raises F:"),
    });
    const reminder = { ...sharp, glyphs: ["E26A", "E261", "E26B"] };
    expect(name(reminder, [note("n", 0)])).toBe("Natural, as a reminder");
  });

  test("an octave line goes the way its notes do", () => {
    const line = mark("octave", {
      glyphs: ["E510"],
      boxes: [box(0, -600, 200, -400)],
      lines: [[200, -600, 3000, -600]],
    });
    expect(name(line, [note("n", 500, 7)])).toBe("8va, one octave higher");
    expect(name(line, [note("n", 500, -7)])).toBe("8vb, one octave lower");
    expect(name(line, [note("n", 500)])).toBeNull();
  });

  test("a beam counts its lines where the pointer is", () => {
    const beam = mark("beam", {
      lines: [
        [0, 0, 1000, 0],
        [500, 90, 1000, 90],
      ],
    });
    expect(name(beam, [], 200)).toBe("Eighth notes");
    expect(name(beam, [], 800)).toBe("16th notes");
    expect(name({ ...beam, note: "g" }, [note("g", 0, 0, true)])).toBe(
      "Grace note",
    );
  });

  test("meters, rests, fingers and endings say their own numbers", () => {
    expect(name(mark("meter", { text: "3/4" }))).toBe("Time signature 3/4");
    expect(name(mark("meter", { glyphs: ["E08B"] }))).toBe("Cut time");
    expect(name(mark("rest", { glyphs: ["E4E5"] }))).toBe("Quarter rest");
    expect(name(mark("fingering", { text: "4-5" }))).toBe("Fingers 4-5");
    expect(name(mark("ending", { text: "1." }))).toBe("First ending");
  });

  test("numbers printed in two parts are read as such", () => {
    const says = (m: SheetMark) => {
      const found = explain(m, system([m]), 0);
      return found?.kind === "sign" ? found.says : null;
    };
    expect(says(mark("tuplet", { text: "3:2" }))).toBe(
      "3 equal notes in the time of 2.",
    );
    expect(says(mark("meter", { text: "3+2/8" }))).toBe(
      "Each bar lasts 5 eighth notes, grouped as 3+2.",
    );
    expect(name(mark("ending", { text: "1-3" }))).toBe("Endings 1, 2, 3");
  });

  test("dots are counted at one height, for a chord too", () => {
    const at = (x: number, y: number) => box(x, y, x + 70, y + 70);
    expect(name(mark("dot", { boxes: [at(0, 0), at(0, 180)] }))).toBe("Dot");
    expect(
      name(
        mark("dot", { boxes: [at(0, 0), at(90, 0), at(0, 180), at(90, 180)] }),
      ),
    ).toBe("Double dot");
  });

  test("each pedal sign is its own, an ornament keeps its accidental", () => {
    const signs = (...glyphs: string[]) => name(mark("pedal", { glyphs }));
    expect(signs("E650")).toBe("Pedal down");
    expect(signs("E655")).toBe("Pedal up");
    expect(signs("E655", "E650")).toBe("Pedal change");
    expect(signs("E659")).toBe("Sostenuto pedal");
    expect(signs("E65A")).toBeNull();
    expect(name(mark("ornament", { glyphs: ["E260", "E566"] }))).toBe("Trill");
  });

  test("words, signs of loudness and a metronome mark in one text", () => {
    const tempo = mark("tempo", { text: "Andante \uECA5 = 76" });
    expect(name(tempo)).toMatchObject([
      { printed: "Andante" },
      { means: expect.stringContaining("76 quarter notes a minute") },
    ]);
    const sordina = mark("words", { text: "\uE520\uE520con sordina" });
    expect(name(sordina)).toMatchObject([
      { printed: "con sordina" },
      { printed: "pp, pianissimo" },
    ]);
  });

  test("what is not known has no explanation", () => {
    expect(name(mark("bracket"))).toBeNull();
    expect(name(mark("words", { text: "two voices" }))).toBeNull();
    expect(name(mark("articulation", { glyphs: ["E610"] }))).toBeNull();
    expect(name(mark("dynamic", { glyphs: ["E525"] }))).toBeNull();
    expect(name(mark("fingering", { text: "7" }))).toBeNull();
  });
});

describe("which mark the pointer is on", () => {
  // 0.05 px to a unit: 20 units are a pixel.
  const at = (s: SheetSystem, x: number, y: number) => markAt(s, x, y, 0.05);
  const slur = mark("slur", { lines: [[0, 0, 1000, -300, 2000, 0]] });
  const dot = mark("articulation", { boxes: [box(900, -320, 980, -240)] });

  test("a line answers near it, not in the whole of its rectangle", () => {
    expect(at(system([slur]), 500, -200)).toBe(slur);
    expect(at(system([slur]), 1000, -20)).toBeNull();
  });

  test("the nearest, then the smallest", () => {
    const words = mark("words", { boxes: [box(0, -900, 3000, 200)] });
    expect(at(system([words, slur, dot]), 940, -280)).toBe(dot);
  });

  test("between the lines of a hairpin, unless something else is there", () => {
    const hairpin = mark("crescendo", {
      lines: [[2000, -200, 0, 0, 2000, 200]],
    });
    const p = mark("dynamic", { boxes: [box(1700, -50, 1800, 50)] });
    expect(at(system([hairpin, p]), 1900, 0)).toBe(hairpin);
    expect(at(system([hairpin, p]), 1750, 0)).toBe(p);
  });

  test("never on a notehead", () => {
    expect(at(system([slur], [note("n", 0)]), 50, 0)).toBeNull();
  });
});
