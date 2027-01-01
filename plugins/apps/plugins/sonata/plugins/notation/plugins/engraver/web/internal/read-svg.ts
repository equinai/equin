import {
  keyAlter,
  clefAt,
  keyAt,
  STAFF_STEP,
  type PlacedBar,
  type PlacedNote,
  type SheetContent,
  type SheetNote,
  type SheetSystem,
  type StaffClef,
  type StaffKey,
  type SystemStaff,
} from "../../core";
import { glyphPlace, inkExtent, pathBox } from "./ink-extent";
import { readMarks, type MarkFonts } from "./read-marks";
import {
  descendants,
  elements,
  parseXml,
  textOf,
  writeXml,
  type XmlNode,
} from "./xml";

/**
 * Each clef glyph (SMuFL code) to the diatonic number of the line it is drawn
 * on, plus how far that line stands from the staff's top: `+ steps` gives the
 * top line's own number.
 */
const CLEF_LINE: Readonly<Record<string, number>> = {
  E050: 32, // G
  E051: 18, // G, 15ma bassa
  E052: 25, // G, 8va bassa
  E053: 39, // G, 8va alta
  E054: 46, // G, 15ma alta
  E07A: 32, // G, change size
  E05C: 28, // C
  E07B: 28, // C, change size
  E062: 24, // F
  E063: 10, // F, 15ma bassa
  E064: 17, // F, 8va bassa
  E065: 31, // F, 8va alta
  E066: 38, // F, 15ma alta
  E07C: 24, // F, change size
};
const SHARP = "E262";
const FLAT = "E260";

/** Room kept above and below the staves and the ink, in sheet units. */
const STAFF_ROOM = 360;
const INK_ROOM = 70;
/** Room a clef, a key accidental or a meter digit takes before the music. */
const HEAD_ROOM = { clef: 540, keySig: 250, meterSig: 380 } as const;

/** Elements whose id something outside the markup names. */
const KEEP_ID = new Set(["note", "chord", "rest", "mRest", "measure"]);

const classesOf = (n: XmlNode): string[] => (n.attrs.class ?? "").split(" ");
const hasClass = (n: XmlNode, c: string): boolean => classesOf(n).includes(c);

function groups(node: XmlNode, cls: string): XmlNode[] {
  return descendants(node, "g").filter((g) => hasClass(g, cls));
}

/** `#E0A4-s19lqbzd` → `E0A4`. */
const glyphCode = (use: XmlNode): string => {
  const href = use.attrs.href ?? "";
  return href.slice(1, href.indexOf("-"));
};

const isBlackKey = (midi: number): boolean =>
  [1, 3, 6, 8, 10].includes(((midi % 12) + 12) % 12);

/** Collects the glyphs the pages of one sheet draw, each defined once. */
export class GlyphSheet {
  private readonly glyphs = new Map<
    string,
    { def: XmlNode; box: ReturnType<typeof pathBox> }
  >();

  /** `key` tells this sheet's glyph ids from any other sheet's on the page. */
  constructor(private readonly key: string) {}

  add(defs: XmlNode): void {
    for (const def of elements(defs)) {
      const id = def.attrs.id ?? "";
      const code = id.slice(0, id.indexOf("-"));
      if (this.glyphs.has(code)) continue;
      def.attrs.id = this.idOf(code);
      this.glyphs.set(code, { def, box: pathBox(def.attrs.d ?? "") });
    }
  }

  private idOf(code: string): string {
    return `${code}-${this.key}`;
  }

  boxOf = (use: XmlNode): ReturnType<typeof pathBox> => {
    const glyph = this.glyphs.get(glyphCode(use));
    if (glyph === undefined)
      throw new Error(`[engraver] a glyph without a shape: ${use.attrs.href}`);
    return glyph.box;
  };

  hrefOf(use: XmlNode): string {
    return `#${this.idOf(glyphCode(use))}`;
  }

  markup(): string {
    return [...this.glyphs.values()].map((g) => writeXml(g.def)).join("");
  }
}

/** What reading a page's SVG needs of the score it draws. */
export interface ScoreIndex {
  readonly content: SheetContent;
  /** By note id. */
  readonly notes: ReadonlyMap<string, SheetNote>;
  /** Index into `content.bars`, by measure id. */
  readonly bars: ReadonlyMap<string, number>;
  /** Staff number, by the id of a measure's staff. */
  readonly staves: ReadonlyMap<string, number>;
}

/** Read one page Verovio drew into its systems. */
export function readPage(
  svg: string,
  score: ScoreIndex,
  glyphs: GlyphSheet,
  fonts: MarkFonts,
): SheetSystem[] {
  const root = parseXml(svg);
  for (const defs of descendants(root, "defs")) glyphs.add(defs);
  return groups(root, "system").map((g) => readSystem(g, score, glyphs, fonts));
}

function readSystem(
  group: XmlNode,
  score: ScoreIndex,
  glyphs: GlyphSheet,
  fonts: MarkFonts,
): SheetSystem {
  dropPlaceholders(group);

  const staves = new Map<
    number,
    { -readonly [K in keyof SystemStaff]: SystemStaff[K] } & {
      clefs: StaffClef[];
      keys: StaffKey[];
    }
  >();
  const bars: PlacedBar[] = [];
  const found: {
    note: SheetNote;
    group: XmlNode;
    x: number;
    w: number;
    y: number;
  }[] = [];
  // The signs opening the line, with the room each takes.
  const heads: { x: number; edge: number }[] = [];
  const addHead = (x: number, room: number): void => {
    if (bars.length === 0) heads.push({ x, edge: x + room });
  };

  for (const measure of groups(group, "measure")) {
    const bar = score.bars.get(measure.attrs.id ?? "");
    if (bar === undefined)
      throw new Error("[engraver] a drawn measure the score does not have");
    let x0 = Infinity;
    let x1 = 0;
    for (const drawn of elements(measure)) {
      if (!hasClass(drawn, "staff")) continue;
      const n = score.staves.get(drawn.attrs.id ?? "");
      const lines = elements(drawn)
        .filter((c) => c.name === "path")
        .map((p) => pathBox(p.attrs.d ?? ""));
      if (n === undefined || lines.length === 0) continue;
      const [first, last] = [lines[0]!, lines.at(-1)!];
      x0 = Math.min(x0, first.x.min);
      x1 = Math.max(x1, first.x.max);
      let staff = staves.get(n);
      if (staff === undefined) {
        staff = {
          staff: n,
          top: first.y.min,
          bottom: last.y.min,
          x0: first.x.min,
          x1: first.x.max,
          clefs: [],
          keys: [],
        };
        staves.set(n, staff);
      }
      staff.x1 = Math.max(staff.x1, first.x.max);

      for (const clef of groups(drawn, "clef")) {
        for (const use of descendants(clef, "use")) {
          const at = glyphPlace(use);
          const line = CLEF_LINE[glyphCode(use)];
          addHead(at.x, HEAD_ROOM.clef);
          if (line === undefined) continue;
          staff.clefs.push({
            x: at.x,
            topLine: line + Math.round((at.y - staff.top) / STAFF_STEP),
          });
        }
      }
      for (const key of groups(drawn, "keySig")) {
        const uses = descendants(key, "use");
        if (uses.length === 0) continue;
        const xs = uses.map((u) => glyphPlace(u).x);
        const count = (code: string): number =>
          uses.filter((u) => glyphCode(u) === code).length;
        staff.keys.push({
          x: Math.min(...xs),
          x1: Math.max(
            ...uses.map((u) => {
              const at = glyphPlace(u);
              return at.x + glyphs.boxOf(u).x.max * at.scale;
            }),
          ),
          fifths: count(SHARP) - count(FLAT),
        });
        for (const x of xs) addHead(x, HEAD_ROOM.keySig);
      }
      for (const meter of groups(drawn, "meterSig")) {
        for (const use of descendants(meter, "use")) {
          addHead(glyphPlace(use).x, HEAD_ROOM.meterSig);
        }
      }

      for (const g of groups(drawn, "note")) {
        const note = score.notes.get(g.attrs.id ?? "");
        const head = groups(g, "notehead")[0];
        const use = head && descendants(head, "use")[0];
        if (note === undefined || use === undefined || isHidden(g, drawn))
          continue;
        const at = glyphPlace(use);
        const box = glyphs.boxOf(use);
        found.push({
          note,
          group: g,
          x: at.x + box.x.min * at.scale,
          w: (box.x.max - box.x.min) * at.scale,
          y: at.y,
        });
      }
    }
    bars.push({ bar, x0, x1 });
  }

  const ordered = [...staves.values()].sort((a, b) => a.staff - b.staff);
  const [top, bottom] = [ordered[0], ordered.at(-1)];
  if (top === undefined || bottom === undefined)
    throw new Error("[engraver] a system without a staff");
  for (const s of ordered) {
    s.clefs = s.clefs.sort((a, b) => a.x - b.x);
    s.keys = s.keys.sort((a, b) => a.x - b.x);
  }

  const firstNote = Math.min(...found.map((n) => n.x - 260));
  const musicX = Math.min(
    Math.max(0, ...heads.filter((h) => h.x < firstNote).map((h) => h.edge)),
    firstNote + 130,
  );

  const notes: PlacedNote[] = [];
  for (const { note, group: g, x, w, y } of found.sort((a, b) => a.x - b.x)) {
    const staff = staves.get(note.staff);
    const topLine = staff === undefined ? null : clefAt(staff, x);
    const written =
      staff === undefined || topLine === null
        ? note.diatonic
        : topLine - Math.round((y - staff.top) / STAFF_STEP);
    const fifths = staff === undefined ? 0 : keyAt({ musicX }, staff, x);
    const byKey = keyAlter(fifths, note.diatonic);
    const keyed = byKey !== 0 && byKey === note.alter ? fifths : 0;
    notes.push({ note, x, w, y, written, keyed });
    g.attrs.class = [
      ...classesOf(g),
      `staff-${note.staff}`,
      ...(keyed !== 0 ? ["keyed"] : []),
      ...(isBlackKey(note.midi) ? ["black-key"] : []),
    ].join(" ");
  }

  const ink = inkExtent(group, glyphs.boxOf);
  const y0 = Math.min(ink.min, top.top - STAFF_ROOM) - INK_ROOM;
  const y1 = Math.max(ink.max, bottom.bottom + STAFF_ROOM) + INK_ROOM;

  const marks = readMarks(group, { glyphBox: glyphs.boxOf, glyphCode, fonts });
  finishMarkup(group, glyphs);
  return {
    markup: writeXml(group),
    top: y0,
    height: y1 - y0,
    width: Math.max(...ordered.map((s) => s.x1)),
    musicX,
    staves: ordered,
    bars,
    notes,
    marks,
  };
}

/** Whether a note is printed invisible, itself or what holds it. */
function isHidden(note: XmlNode, staff: XmlNode): boolean {
  for (let at: XmlNode | null = note; at && at !== staff; at = at.parent)
    if (at.attrs.visibility === "hidden") return true;
  return false;
}

/** Verovio's marks for editors (page and system breaks). */
function dropPlaceholders(group: XmlNode): void {
  group.children = group.children.filter(
    (c) => typeof c === "string" || !hasClass(c, "placeholder"),
  );
  elements(group).forEach(dropPlaceholders);
}

/**
 * Verovio spells a chord symbol's accidentals with SMuFL's figured-bass signs,
 * which Leland lacks: the chord-symbol ones, which it has. From U+EA63, in
 * order: double flat, flat, natural, sharp, double sharp.
 */
const CHORD_SIGNS = ["\uED64", "\uED60", "\uED61", "\uED62", "\uED63"];
const chordSigns = (text: string): string =>
  text.replace(
    /[\uEA63-\uEA67]/g,
    (c) => CHORD_SIGNS[c.charCodeAt(0) - 0xea63]!,
  );

/** Point the markup at the sheet's glyphs and fonts; drop ids nothing names. */
function finishMarkup(node: XmlNode, glyphs: GlyphSheet): void {
  if (node.name === "use") node.attrs.href = glyphs.hrefOf(node);
  const keep = classesOf(node).some((c) => KEEP_ID.has(c));
  if (!keep) delete node.attrs.id;
  // Chord symbols ask for Bravura's accidentals whatever the music font.
  const family = node.attrs["font-family"];
  if (family !== undefined && family !== "Edwin") {
    node.attrs["font-family"] = "Leland";
    const text = textOf(node);
    const signs = chordSigns(text);
    if (signs !== text) {
      node.children = [signs];
      // Drawn to stand beside letters of their own size, unlike Bravura's.
      const letters = node.parent?.children.find(
        (c) => typeof c !== "string" && c !== node && "font-size" in c.attrs,
      );
      if (typeof letters === "object")
        node.attrs["font-size"] = letters.attrs["font-size"]!;
    }
  }
  elements(node).forEach((c) => finishMarkup(c, glyphs));
}
