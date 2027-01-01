import {
  ancestor,
  descendants,
  elements,
  removeNode,
  swapNodes,
  textOf,
  type XmlNode,
} from "./xml";

// What Verovio's MusicXML importer leaves in the MEI that a solo piano score
// would not print, or prints in the wrong place. Each fixes a fault seen on a
// real piece (proto-1798804415-u92s0x). Together, `cleanMei`.

/** No "Piano" / "Pno." before the lines. */
function dropLabels(mei: XmlNode): void {
  descendants(mei, "label", "labelAbbr").forEach(removeNode);
}

/** Barlines run through the staves of a group, not staff by staff. */
function joinBarlines(mei: XmlNode): void {
  for (const g of descendants(mei, "staffGrp")) g.attrs["bar.thru"] = "true";
}

/** SMuFL glyphs (the note of a metronome mark) live in the private use area. */
const GLYPHS = /[\ue000-\uf8ff]|&#x[ef][0-9a-f]{3};/gi;

/**
 * Drop the bare tempo numbers editors leave for playback: every mark without a
 * word after the first, when it is only a number, or when there are many.
 */
function dropPlaybackTempos(mei: XmlNode): void {
  const wordless = descendants(mei, "tempo")
    .slice(1)
    .filter((t) => !/\p{L}{2,}/u.test(textOf(t).replace(GLYPHS, "")));
  for (const t of wordless) {
    if (wordless.length > 3 || /^\s*[\d.]+\s*$/.test(textOf(t))) removeNode(t);
  }
}

const lastElement = (n: XmlNode): XmlNode | undefined => elements(n).at(-1);

/** How much of its bar a voice fills. */
const filled = (layer: XmlNode): number =>
  descendants(
    layer,
    "note",
    "chord",
    "rest",
    "space",
    "mRest",
    "mSpace",
  ).reduce((sum, e) => sum + (Number(e.attrs["dur.ppq"]) || 0), 0);

/**
 * A clef change at the end of a bar belongs to the voice that fills the bar.
 * The importer can hang it on a voice that stops early, which prints it in the
 * middle of the bar, before notes it does not govern. Its copies in the other
 * voices (`sameas`) print nothing: trade places with the one that ends last.
 */
function moveClefsToFullestVoice(mei: XmlNode): void {
  for (const clef of descendants(mei, "clef")) {
    const layer = clef.parent;
    if (
      clef.attrs.sameas !== undefined ||
      layer?.name !== "layer" ||
      lastElement(layer) !== clef
    )
      continue;
    const staff = ancestor(clef, "staff");
    if (staff === null) continue;
    const id = `#${clef.attrs["xml:id"]}`;
    let best: { copy: XmlNode; filled: number } | null = null;
    for (const copy of descendants(staff, "clef")) {
      if (copy.attrs.sameas !== id || copy.parent === null) continue;
      if (lastElement(copy.parent) !== copy) continue;
      const f = filled(copy.parent);
      if (f > (best?.filled ?? filled(layer))) best = { copy, filled: f };
    }
    if (best !== null) swapNodes(clef, best.copy);
  }
}

/** A space the document wrote: one with a line break only lays the file out. */
const SPACE_ONLY = /^(?:[^\S\n]|&#160;|&#xa0;)+$/i;

/**
 * A lone space between two words of a tempo mark is dropped when the
 * MEI is read back: carry it at the end of the word before.
 */
function keepTempoSpaces(mei: XmlNode): void {
  for (const tempo of descendants(mei, "tempo")) {
    const kept: (XmlNode | string)[] = [];
    for (const c of tempo.children) {
      const before = kept.at(-1);
      if (
        typeof c === "string" &&
        SPACE_ONLY.test(c) &&
        typeof before === "object"
      )
        before.children.push("\u00a0\u00a0");
      else kept.push(c);
    }
    tempo.children = kept;
  }
}

/** Make the importer's MEI the score to print, in place. */
export function cleanMei(mei: XmlNode): void {
  dropLabels(mei);
  joinBarlines(mei);
  dropPlaybackTempos(mei);
  moveClefsToFullestVoice(mei);
  keepTempoSpaces(mei);
}
