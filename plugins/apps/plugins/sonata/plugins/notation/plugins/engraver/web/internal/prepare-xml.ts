import {
  descendants,
  elements,
  parseXml,
  removeNode,
  textOf,
  writeXml,
  type XmlNode,
} from "./xml";

// A MusicXML document put in the form Verovio reads the way the Score's
// importer does. Each step says what Verovio would get wrong without it. A
// document that needs none (nearly all) is not parsed here at all.

const gcd = (a: number, b: number): number => (b === 0 ? a : gcd(b, a % b));
const DIVISIONS = /<divisions>\s*([\d.]+)\s*<\/divisions>/g;
const STAVES = /<staves>\s*(\d+)\s*<\/staves>/g;

const valuesOf = (xml: string, tag: RegExp): Set<number> =>
  new Set([...xml.matchAll(tag)].map((m) => Number(m[1])));

/**
 * One time unit throughout: `<divisions>` may change on the way, but the MEI
 * states only the first of each staff beside durations copied as they are.
 */
function unifyDivisions(score: XmlNode, units: ReadonlySet<number>): void {
  const common = [...units].reduce((a, b) => (a / gcd(a, b)) * b, 1);
  if (!Number.isInteger(common))
    throw new Error("[engraver] a document whose <divisions> are not whole");
  for (const part of descendants(score, "part")) {
    let scale = 1;
    for (const e of descendants(part, "divisions", "duration", "offset")) {
      const value = Number(textOf(e));
      if (e.name === "divisions") {
        scale = common / value;
        e.children = [String(common)];
      } else e.children = [String(value * scale)];
    }
  }
}

/**
 * Keep a multi-measure rest only where every part has it over bars without a
 * note: Verovio drops the bars after one, whatever they or another part hold.
 */
function keepSharedRests(score: XmlNode): void {
  const parts = descendants(score, "part").map((p) =>
    descendants(p, "measure"),
  );
  const silent = (bar: number): boolean =>
    parts.every((p) => {
      const m = p[bar];
      return (
        m !== undefined && descendants(m, "pitch", "unpitched").length === 0
      );
    });
  const countAt = (part: readonly XmlNode[], bar: number): number | null => {
    const rest = part[bar] && descendants(part[bar], "multiple-rest")[0];
    return rest ? Number(textOf(rest)) : null;
  };
  const unshared = parts.flatMap((part) =>
    part.filter((_, bar) => {
      const count = countAt(part, bar);
      if (count === null) return false;
      const bars = Array.from({ length: count }, (_, k) => bar + k);
      return !(
        parts.every((p) => countAt(p, bar) === count) && bars.every(silent)
      );
    }),
  );
  for (const measure of unshared)
    for (const style of descendants(measure, "measure-style"))
      if (descendants(style, "multiple-rest").length > 0) removeNode(style);
}

/**
 * Give each part its full number of staves from its first bar: Verovio numbers
 * the staves by what each part has there.
 */
function declareStaves(score: XmlNode): void {
  for (const part of descendants(score, "part")) {
    const all = descendants(part, "staves");
    const most = Math.max(1, ...all.map((s) => Number(textOf(s))));
    const first = descendants(part, "attributes")[0];
    if (most === 1 || first === undefined) continue;
    const stated = elements(first).find((e) => e.name === "staves");
    if (stated) {
      stated.children = [String(most)];
      continue;
    }
    // The schema's order: after the unit, the key and the time.
    const before = ["footnote", "level", "divisions", "key", "time"];
    const at = first.children.findLastIndex(
      (c) => typeof c !== "string" && before.includes(c.name),
    );
    first.children.splice(at + 1, 0, {
      name: "staves",
      attrs: {},
      children: [String(most)],
      parent: first,
    });
  }
}

export interface PreparedXml {
  xml: string;
  /** How many bars each part has: what the engraving must add up to. */
  measures: number;
}

export function prepareXml(source: string): PreparedXml {
  const xml = source.replace(/<!--[\s\S]*?-->/g, "");
  const count = (tag: RegExp): number => xml.match(tag)?.length ?? 0;
  const measures = count(/<measure[\s>]/g) / Math.max(1, count(/<part[\s>]/g));

  const units = valuesOf(xml, DIVISIONS);
  const staves = valuesOf(xml, STAVES).size > 0 && lateStaves(xml);
  const rests = xml.includes("<multiple-rest");
  if (units.size < 2 && !rests && !staves) return { xml, measures };

  const score = parseXml(xml);
  if (units.size > 1) unifyDivisions(score, units);
  if (rests) keepSharedRests(score);
  if (staves) declareStaves(score);
  return { xml: writeXml(score), measures };
}

/** Whether a part states a number of staves after its first `<attributes>`. */
function lateStaves(xml: string): boolean {
  return xml
    .split(/<part\s/)
    .slice(1)
    .some((part) => {
      const end = part.indexOf("</attributes>");
      return part.slice(end).search(STAVES) >= 0;
    });
}
