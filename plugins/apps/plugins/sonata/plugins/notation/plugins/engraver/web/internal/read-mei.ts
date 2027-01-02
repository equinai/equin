import type { SheetBar, SheetContent, SheetNote } from "../../core";
import { ancestor, descendants, elements, type XmlNode } from "./xml";

const LETTERS = ["c", "d", "e", "f", "g", "a", "b"];
const SEMITONES = [0, 2, 4, 5, 7, 9, 11];
const ALTER: Readonly<Record<string, number>> = {
  n: 0,
  s: 1,
  f: -1,
  ss: 2,
  x: 2,
  ff: -2,
  xs: 3,
  sx: 3,
  ts: 3,
  tf: -3,
  nf: -1,
  ns: 1,
};

export const idOf = (n: XmlNode): string => {
  const id = n.attrs["xml:id"];
  if (id === undefined)
    throw new Error(`[engraver] a <${n.name}> without an id`);
  return id;
};

const isGrace = (n: XmlNode): boolean =>
  n.attrs.grace !== undefined || n.parent?.attrs.grace !== undefined;

/** What holds notes without taking time of its own. */
const CONTAINERS = new Set(["beam", "tuplet", "graceGrp", "bTrem", "fTrem"]);

/** Notes struck together, the time on the group (a tablature's always is one). */
const CHORDS = new Set(["chord", "tabGrp"]);

interface Onset {
  /** In the staff's `dur.ppq` units, from the start of the bar. */
  at: number;
  length: number;
}

/**
 * The onset of every note of a voice, adding up the document's own durations
 * (`dur.ppq`), as the Score's importer does. Verovio's timemap is no use here:
 * a grace note makes its main note late, an arpeggio spreads its chord, and a
 * duration the written value contradicts is ignored. Ends with the voice's end.
 */
function readOnsets(layer: XmlNode, into: Map<XmlNode, Onset>): void {
  let at = 0;
  const walk = (node: XmlNode): void => {
    for (const e of elements(node)) {
      if (CONTAINERS.has(e.name)) {
        walk(e);
        continue;
      }
      const length = isGrace(e) ? 0 : Number(e.attrs["dur.ppq"] ?? 0);
      for (const n of CHORDS.has(e.name) ? descendants(e, "note") : [e])
        if (n.name === "note") into.set(n, { at, length });
      at += length;
    }
  };
  walk(layer);
}

/**
 * Read what a score prints from its MEI, pitch included: asking the toolkit
 * for a note's pitch costs about 3 ms a note.
 */
export function readContent(mei: XmlNode): SheetContent {
  const tied = new Set(
    descendants(mei, "tie").map((t) => (t.attrs.endid ?? "").slice(1)),
  );

  const measures = descendants(mei, "measure");
  const bars: SheetBar[] = [];
  let index = 0;
  for (const m of measures) {
    const span = Math.max(
      1,
      ...descendants(m, "multiRest").map((r) => Number(r.attrs.num) || 1),
    );
    bars.push({ index, span, label: m.attrs.n ?? "" });
    index += span;
  }

  const barOf = new Map(measures.map((m, i) => [m, i]));
  // By staff number: semitones from the written pitch to the sounding one, and
  // the `dur.ppq` of a quarter note.
  const transposition = new Map<string, number>();
  const quarter = new Map<string, number>();
  const onsets = new Map<XmlNode, Onset>();
  const notes: SheetNote[] = [];
  for (const e of descendants(mei, "staffDef", "layer", "note")) {
    if (e.name === "staffDef") {
      const { n, ppq, "trans.semi": semi } = e.attrs;
      if (n !== undefined && semi !== undefined)
        transposition.set(n, Number(semi));
      if (n !== undefined && ppq !== undefined) quarter.set(n, Number(ppq));
      continue;
    }
    if (e.name === "layer") {
      readOnsets(e, onsets);
      continue;
    }
    const measure = ancestor(e, "measure");
    const home = ancestor(e, "staff")?.attrs.n;
    const onset = onsets.get(e);
    if (measure === null || home === undefined || onset === undefined)
      throw new Error("[engraver] a note outside a voice");
    const ppq = quarter.get(home);
    if (ppq === undefined)
      throw new Error(`[engraver] staff ${home} does not say its time unit`);
    const letter = LETTERS.indexOf(e.attrs.pname ?? "");
    if (letter < 0) continue; // unpitched: the importer of the Score refuses it
    const chord = e.parent?.name === "chord" ? e.parent : null;
    const accid = elements(e).find((c) => c.name === "accid");
    const sign =
      accid?.attrs["accid.ges"] ??
      e.attrs["accid.ges"] ??
      accid?.attrs.accid ??
      e.attrs.accid ??
      "n";
    const alter = ALTER[sign];
    if (alter === undefined)
      throw new Error(`[engraver] an accidental it cannot read: "${sign}"`);
    const octave = Number(e.attrs["oct.ges"] ?? e.attrs.oct);
    const id = idOf(e);
    notes.push({
      id,
      bar: barOf.get(measure)!,
      beat: onset.at / ppq,
      beats: onset.length / ppq,
      midi:
        12 * (octave + 1) +
        SEMITONES[letter]! +
        alter +
        (transposition.get(home) ?? 0),
      diatonic: octave * 7 + letter,
      alter,
      staff: Number(e.attrs.staff ?? chord?.attrs.staff ?? home),
      homeStaff: Number(home),
      chord: chord && idOf(chord),
      grace: isGrace(e),
      cue: (e.attrs.cue ?? chord?.attrs.cue) === "true",
      headless:
        e.attrs["head.visible"] === "false" ||
        (e.attrs.visible ?? chord?.attrs.visible) === "false",
      tied: tied.has(id),
    });
  }
  return {
    bars,
    notes: notes.sort((a, b) => a.bar - b.bar || a.beat - b.beat),
  };
}
