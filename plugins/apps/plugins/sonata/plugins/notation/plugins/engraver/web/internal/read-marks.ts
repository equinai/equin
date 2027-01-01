import type { MarkBox, SheetMark, SheetMarkKind } from "../../core";
import type { FontAdvance } from "./font-advance";
import {
  glyphPlace,
  numbers,
  pathPoints,
  TEXT_ASCENT,
  TEXT_DESCENT,
  turnOf,
  turned,
  type Box,
} from "./ink-extent";
import { elements, type XmlNode } from "./xml";

// Where a system's signs, words and lines stand, read from its SVG by the class
// Verovio gives each. Noteheads, stems, ledger and staff lines are no marks.

/** What the class of a group says its own ink is. */
const KINDS: Readonly<Record<string, SheetMarkKind>> = {
  grpSym: "brace",
  clef: "clef",
  keySig: "key",
  meterSig: "meter",
  mNum: "bar-number",
  barLine: "barline",
  ending: "ending",
  repeatMark: "repeat-mark",
  accid: "accidental",
  artic: "articulation",
  trill: "ornament",
  turn: "ornament",
  mordent: "ornament",
  ornam: "ornament",
  arpeg: "arpeggio",
  fermata: "fermata",
  fing: "fingering",
  bTrem: "tremolo",
  fTrem: "tremolo",
  flag: "flag",
  beam: "beam",
  beamSpan: "beam",
  dots: "dot",
  rest: "rest",
  mRest: "bar-rest",
  multiRest: "multi-rest",
  tuplet: "tuplet",
  slur: "slur",
  phrase: "slur",
  tie: "tie",
  lv: "let-ring",
  gliss: "glissando",
  hairpin: "crescendo",
  octave: "octave",
  pedal: "pedal",
  bracketSpan: "bracket",
  breath: "breath",
  caesura: "caesura",
  dynam: "dynamic",
  tempo: "tempo",
  dir: "words",
  reh: "rehearsal",
  harm: "chord-symbol",
  syl: "lyrics",
};
/** Groups whose ink belongs to the mark around them. */
const PARTS = new Set([
  "",
  "rend",
  "text",
  "keyAccid",
  "tupletNum",
  "tupletBracket",
  "voltaBracket",
]);
/** Groups a mark inside is printed for, when it has none of its own. */
const HOLDERS = new Set(["note", "chord", "beam", "tuplet", "bTrem", "fTrem"]);

const DOT = "E044";
/** A barline drawn thicker than this is the heavy one of an end or a repeat. */
const HEAVY = 50;

/** The widths of the fonts the words are set in. */
export interface MarkFonts {
  readonly music: FontAdvance;
  readonly text: readonly FontAdvance[];
}

interface Ink {
  glyphs: string[];
  text: string[];
  boxes: MarkBox[];
  lines: number[][];
  strokes: number[];
}

export interface MarkReader {
  glyphBox: (use: XmlNode) => Box;
  glyphCode: (use: XmlNode) => string;
  fonts: MarkFonts;
}

/** Every mark of a system. Read before its glyph references are renamed. */
export function readMarks(system: XmlNode, reader: MarkReader): SheetMark[] {
  const marks: SheetMark[] = [];
  const walk = (node: XmlNode, note: string | null): void => {
    for (const g of elements(node)) {
      if (g.name !== "g" || g.attrs.visibility === "hidden") continue;
      const classes = (g.attrs.class ?? "").split(" ");
      const inside =
        (classes.some((c) => HOLDERS.has(c)) ? firstNote(g) : null) ?? note;
      const cls = classes.find((c) => c in KINDS);
      if (cls !== undefined) {
        const mark = markOf(KINDS[cls]!, cls, g, inside, reader);
        if (mark !== null) marks.push(mark);
      }
      walk(g, inside);
    }
  };
  walk(system, null);
  return marks;
}

function firstNote(g: XmlNode): string | null {
  if ((g.attrs.class ?? "").split(" ").includes("note"))
    return g.attrs.id ?? null;
  for (const c of elements(g)) {
    const found = firstNote(c);
    if (found !== null) return found;
  }
  return null;
}

function markOf(
  kind: SheetMarkKind,
  cls: string,
  g: XmlNode,
  note: string | null,
  reader: MarkReader,
): SheetMark | null {
  const ink: Ink = { glyphs: [], text: [], boxes: [], lines: [], strokes: [] };
  collect(g, turnOf(g), reader, ink, {
    italic: false,
    bold: false,
    ...STYLES[cls],
  });
  if (ink.boxes.length === 0 && ink.lines.length === 0) return null;
  return {
    kind: kindOf(kind, ink),
    glyphs: ink.glyphs,
    text: writtenBy(kind, ink),
    note,
    boxes: ink.boxes,
    lines: ink.lines,
  };
}

/** Barlines and hairpins have one class each, and are told apart by shape. */
function kindOf(kind: SheetMarkKind, ink: Ink): SheetMarkKind {
  if (kind === "barline") return barlineKind(ink);
  return kind === "crescendo" ? hairpinKind(ink.lines) : kind;
}

/** What a mark writes: its words, or the number its glyphs spell. */
function writtenBy(kind: SheetMarkKind, ink: Ink): string {
  if (kind === "meter") return meterText(ink);
  if (kind === "tuplet" || kind === "multi-rest") return digits(ink.glyphs);
  return ink.text.join("").trim();
}

/** The styles `sheet-ink.css` sets by class. */
const STYLES: Readonly<Record<string, Partial<Style>>> = {
  tempo: { bold: true },
  ending: { bold: true },
  fing: { bold: true },
  reh: { bold: true },
  dir: { italic: true },
  dynam: { italic: true },
  mNum: { italic: true },
};
interface Style {
  readonly italic: boolean;
  readonly bold: boolean;
}

/** The ink of a mark's own group, other marks and notes inside left out. */
function collect(
  node: XmlNode,
  turn: readonly number[] | null,
  reader: MarkReader,
  ink: Ink,
  style: Style,
): void {
  for (const e of elements(node)) {
    if (e.attrs.visibility === "hidden") continue;
    switch (e.name) {
      case "g": {
        const classes = (e.attrs.class ?? "").split(" ");
        if (classes.every((c) => PARTS.has(c)))
          collect(e, turnOf(e) ?? turn, reader, ink, style);
        break;
      }
      case "use": {
        const at = glyphPlace(e);
        const { x, y } = reader.glyphBox(e);
        ink.glyphs.push(reader.glyphCode(e));
        const box = {
          x0: at.x + x.min * at.scale,
          y0: at.y - y.max * at.scale,
          x1: at.x + x.max * at.scale,
          y1: at.y - y.min * at.scale,
        };
        ink.boxes.push(turn === null ? box : turnedBox(box, turn));
        break;
      }
      case "path": {
        const d = e.attrs.d ?? "";
        ink.lines.push(pathPoints(d));
        ink.strokes.push(Number(e.attrs["stroke-width"] ?? 0));
        break;
      }
      case "polyline":
        ink.lines.push(numbers(e.attrs.points ?? ""));
        break;
      case "polygon": {
        // A beam, drawn round its four corners: along its middle.
        const p = numbers(e.attrs.points ?? "");
        const mid = (a: number, b: number) => (p[a]! + p[b]!) / 2;
        ink.lines.push([mid(0, 6), mid(1, 7), mid(2, 4), mid(3, 5)]);
        break;
      }
      case "ellipse": {
        const [cx, cy, rx, ry] = [
          e.attrs.cx,
          e.attrs.cy,
          e.attrs.rx,
          e.attrs.ry,
        ].map(Number) as [number, number, number, number];
        ink.boxes.push({ x0: cx - rx, y0: cy - ry, x1: cx + rx, y1: cy + ry });
        break;
      }
      case "text":
        readText(e, reader.fonts, ink, style);
        break;
    }
  }
}

function turnedBox(b: MarkBox, turn: readonly number[]): MarkBox {
  const corners = [
    turned(turn, b.x0, b.y0),
    turned(turn, b.x1, b.y0),
    turned(turn, b.x0, b.y1),
    turned(turn, b.x1, b.y1),
  ];
  const xs = corners.map((c) => c.x);
  const ys = corners.map((c) => c.y);
  return {
    x0: Math.min(...xs),
    y0: Math.min(...ys),
    x1: Math.max(...xs),
    y1: Math.max(...ys),
  };
}

const ENTITIES: Readonly<Record<string, string>> = {
  amp: "&",
  lt: "<",
  gt: ">",
  quot: '"',
  apos: "'",
};
/** The tree keeps text as the file spells it: read its entities. */
const decoded = (text: string): string =>
  text.replace(/&(?:#x([0-9a-f]+)|#(\d+)|(\w+));/gi, (all, hex, dec, name) =>
    hex !== undefined
      ? String.fromCodePoint(parseInt(hex as string, 16))
      : dec !== undefined
        ? String.fromCodePoint(Number(dec))
        : (ENTITIES[name as string] ?? all),
  );

/** One line of a text: a run placed by itself starts another. */
interface TextLine {
  readonly x: number;
  readonly y: number;
  words: string;
  width: number;
  size: number;
}

function readText(
  text: XmlNode,
  fonts: MarkFonts,
  ink: Ink,
  style: Style,
): void {
  const lines: TextLine[] = [];
  const walk = (
    node: XmlNode,
    outer: Style & { size: number; music: boolean },
  ): void => {
    const { attrs } = node;
    if (lines.length === 0 || (attrs.x !== undefined && attrs.y !== undefined))
      lines.push({
        x: Number(attrs.x ?? 0),
        y: Number(attrs.y),
        words: "",
        width: 0,
        size: 0,
      });
    const line = lines.at(-1)!;
    const family = attrs["font-family"];
    const now = {
      size:
        attrs["font-size"] === undefined
          ? outer.size
          : parseFloat(attrs["font-size"]),
      music: family === undefined ? outer.music : family !== "Edwin",
      italic:
        attrs["font-style"] === undefined
          ? outer.italic
          : attrs["font-style"] === "italic",
      bold:
        attrs["font-weight"] === undefined
          ? outer.bold
          : attrs["font-weight"] === "bold",
    };
    const font = now.music
      ? fonts.music
      : (fonts.text.find(
          (f) => f.bold === now.bold && f.italic === now.italic,
        ) ?? fonts.music);
    for (const c of node.children) {
      if (typeof c !== "string") {
        walk(c, now);
        continue;
      }
      const run = decoded(c);
      for (const char of run)
        line.width += font.of(char.codePointAt(0)!) * now.size;
      if (run.trim() !== "") line.size = Math.max(line.size, now.size);
      line.words += run;
    }
  };
  walk(text, { ...style, size: 0, music: false });
  const anchor = text.attrs["text-anchor"];
  for (const { x, y, words, width, size } of lines) {
    if (words.trim() === "" || width === 0) continue;
    const x0 =
      anchor === "middle" ? x - width / 2 : anchor === "end" ? x - width : x;
    if (ink.text.length > 0) ink.text.push(" ");
    ink.text.push(words);
    ink.boxes.push({
      x0,
      y0: y - TEXT_ASCENT * size,
      x1: x0 + width,
      y1: y + TEXT_DESCENT * size,
    });
  }
}

function barlineKind({ glyphs, boxes, lines, strokes }: Ink): SheetMarkKind {
  const heavy = lines.filter((_, i) => strokes[i]! > HEAVY).map((l) => l[0]!);
  const dots = boxes.filter((_, i) => glyphs[i] === DOT).map((b) => b.x0);
  if (dots.length > 0) {
    const [first, last] = [Math.min(...dots), Math.max(...dots)];
    const all = lines.map((l) => l[0]!);
    const before = first < Math.min(...all);
    const after = last > Math.max(...all);
    return before && after
      ? "repeat-both"
      : before
        ? "repeat-end"
        : "repeat-start";
  }
  if (heavy.length > 0) return "final-barline";
  return new Set(lines.map((l) => l[0])).size > 1
    ? "double-barline"
    : "barline";
}

/** A hairpin opens towards the louder side. */
function hairpinKind(lines: readonly (readonly number[])[]): SheetMarkKind {
  const points = lines.flatMap((l) =>
    l.flatMap((v, i) => (i % 2 === 0 ? [{ x: v, y: l[i + 1]! }] : [])),
  );
  const xs = points.map((p) => p.x);
  const opening = (x: number) => {
    const ys = points.filter((p) => Math.abs(p.x - x) < 1).map((p) => p.y);
    return Math.max(...ys) - Math.min(...ys);
  };
  return opening(Math.min(...xs)) < opening(Math.max(...xs))
    ? "crescendo"
    : "diminuendo";
}

/** The digit a meter's, a tuplet's or a long rest's glyph is, "" for another. */
function digits(glyphs: readonly string[]): string {
  return glyphs
    .map((g) => {
      if (g === "E08C" || g === "E08D") return "+";
      if (g === "E88A") return ":";
      const n = parseInt(g, 16) - (g.startsWith("E88") ? 0xe880 : 0xe080);
      return n >= 0 && n <= 9 ? String(n) : "";
    })
    .join("");
}

/** "3/4": the digits above those below. "" for a sign (common time). */
function meterText({ glyphs, boxes }: Ink): string {
  const rows = new Map<number, string[]>();
  const middle =
    (Math.min(...boxes.map((b) => b.y0)) +
      Math.max(...boxes.map((b) => b.y1))) /
    2;
  glyphs.forEach((g, i) => {
    const b = boxes[i]!;
    const row = (b.y0 + b.y1) / 2 < middle ? 0 : 1;
    rows.set(row, [...(rows.get(row) ?? []), g]);
  });
  const [top, bottom] = [digits(rows.get(0) ?? []), digits(rows.get(1) ?? [])];
  return top !== "" && bottom !== "" ? `${top}/${bottom}` : "";
}
