import { describe, expect, test } from "bun:test";
import {
  naturalMidi,
  type PlacedNote,
  type SheetNote,
  type SheetSystem,
} from "@plugins/apps/plugins/sonata/plugins/notation/plugins/engraver/core";
import type { SheetLine } from "@plugins/apps/plugins/sonata/plugins/notation/web";
import { HOVER, pointedAt, type Pointed } from "./read";

/** Top lines of a treble and a bass clef: F5 and A3. */
const TOP = { 1: 38, 2: 26 } as const;
const STAFF_Y = { 1: 0, 2: 2160 } as const;

const placed = (
  id: string,
  staff: 1 | 2,
  beat: number,
  diatonic: number,
  more: Partial<SheetNote> = {},
): PlacedNote => ({
  note: {
    id,
    bar: 0,
    beat,
    beats: 1,
    midi: naturalMidi(diatonic),
    diatonic,
    alter: 0,
    staff,
    homeStaff: staff,
    chord: null,
    grace: false,
    cue: false,
    headless: false,
    tied: false,
    ...more,
  },
  x: 2000 + beat * 1000,
  w: 200,
  y: STAFF_Y[staff] + (TOP[staff] - diatonic) * 90,
  written: diatonic,
  keyed: 0,
});

const system = {
  markup: "",
  top: -400,
  height: 3700,
  width: 9000,
  musicX: 1500,
  staves: ([1, 2] as const).map((staff) => ({
    staff,
    top: STAFF_Y[staff],
    bottom: STAFF_Y[staff] + 720,
    x0: 0,
    x1: 9000,
    clefs: [{ x: 90, topLine: TOP[staff] }],
    keys: [{ x: 700, x1: 900, fifths: 1 }],
  })),
  bars: [{ bar: 0, x0: 0, x1: 9000 }],
  notes: [
    placed("c5", 1, 0, 35),
    placed("e4", 1, 0, 30),
    placed("c3", 2, 0, 21),
    placed("held", 2, 2, 21, { tied: true }),
    placed("g4", 1, 2, 32),
    placed("grace", 1, 3, 33, { grace: true }),
    placed("alone", 2, 4, 21, { tied: true }),
  ],
  marks: [],
} satisfies SheetSystem;

const at = (
  x: number,
  y: number,
  on: string[] = Object.values(HOVER),
  explained = false,
) =>
  pointedAt({
    explained,
    line: { system } as unknown as SheetLine,
    x,
    y,
    isOn: (id) => on.includes(id),
  });

const ids = (p: Pointed | null) =>
  p?.kind === "notes" ? p.notes.map((n) => n.note.id) : p?.kind;
const focus = (p: Pointed | null) =>
  p?.kind === "notes" ? (p.focus?.note.id ?? null) : undefined;

describe("what the pointer is on", () => {
  test("the notes struck together in both hands, from side to side alone", () => {
    for (const y of [-300, 270, 1400, 2700])
      expect(ids(at(2300, y))).toEqual(["c5", "e4", "c3"]);
    expect(ids(at(2900, 270))).toEqual(["c5", "e4", "c3"]);
  });

  test("the one at the pointer's height stands out", () => {
    expect(focus(at(2300, 270))).toBe("c5");
    expect(focus(at(2300, 720))).toBe("e4");
    expect(focus(at(2300, 90))).toBeNull();
  });

  test("a note held from earlier is not shown, unless it is all there is", () => {
    expect(ids(at(4100, 540))).toEqual(["g4"]);
    expect(ids(at(6100, 2700))).toEqual(["alone"]);
  });

  test("an ornament stands for itself", () => {
    expect(ids(at(5100, 450))).toEqual(["grace"]);
  });

  test("between the notes, the line or the space there, with the key's sharp", () => {
    const p = at(2300, 0);
    const spot = p?.kind === "notes" ? p.spot : null;
    expect(spot).toMatchObject({ staff: 1, row: 0, alter: 1, reason: "key" });
  });

  test("on a sign already explained, the notes there but no line or space", () => {
    const all = Object.values(HOVER);
    expect(at(2300, 0, all, true)).toMatchObject({ kind: "notes", spot: null });
    expect(focus(at(2300, 270, all, true))).toBe("c5");
    expect(at(300, 90, all, true)).toBeNull();
  });

  test("before the music, the line or the space alone", () => {
    expect(at(300, 90)).toMatchObject({ kind: "spot", spot: { row: 1 } });
    expect(at(-400, 90)).toBeNull();
  });

  test("the key signature on its signs", () => {
    expect(at(800, 400)).toMatchObject({
      kind: "signature",
      key: { fifths: 1 },
    });
  });

  test("each aid alone", () => {
    expect(ids(at(2300, 270, [HOVER.name]))).toEqual(["c5"]);
    const together = at(2300, 90, [HOVER.together]);
    expect(ids(together)).toEqual(["c5", "e4", "c3"]);
    expect(together).toMatchObject({ focus: null, spot: null });
    expect(at(800, 400, [HOVER.together])).toBeNull();
    expect(at(2300, 270, [HOVER.signature])).toBeNull();
  });
});
