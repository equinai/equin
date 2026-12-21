// What a run's pair verdicts (./verdicts.ts) leave to decide: every aspect a
// paired element differs in, flattened to one item per (pair, aspect) — the
// unit a decision on `pair` (./decisions.ts) covers — and, for what nobody
// decided yet, the `open` decisions to paste, collapsed by cause so the list
// a reader reviews is tens of lines, not hundreds:
//
// - a change seen on two parts or more (the same aspect, the same values:
//   `type line height 17 → 24` on 17 texts) is one entry, wherever it is;
// - what is left (one part's change) is one entry per area and aspect
//   (`sidebar · spacing`), naming its parts.
//
// A verdict is compared the way a reader reads it: a spacing's reference (`after
// Previous`, `from the top of X's content`) and a ΔE or signed delta in
// brackets are not part of it, and numbers agree to `NUMBER_SLACK` (layout
// rounding: 114.1 and 114.2 are one gap). Words and colours compare exactly.
//
// Pure. Tested in ./pair-differences.test.ts.

import type { Aspect, PairVerdict } from "./verdicts";
import { ASPECTS, partName } from "./verdicts";
import type { How } from "./matcher";
import type { ElementTree } from "./tree";

/** One aspect one pair differs in, in one state. */
export interface PairDifference {
  state: string;
  area: string;
  /** What a reader calls the pair (its words or name, else its glyph or element). */
  part: string;
  /** The mock element (`h2`, `span.ico`): a collapsed part's name when its members say different words. */
  el: string;
  aspect: Aspect;
  /** What differs, mock → app, as the verdict prints it. */
  what: string;
  how: How;
}

/** Aspects a mapping entry's own values measure, by the properties they need (all of them). */
const MEASURED_BY: Record<Aspect, readonly string[] | null> = {
  shape: [
    "border-radius",
    "border-top-width",
    "border-right-width",
    "border-bottom-width",
    "border-left-width",
    "box-shadow",
    "background-color",
  ],
  colour: ["background-color", "border-color", "color"],
  size: ["width", "height"],
  spacing: [
    "x",
    "y",
    "padding-top",
    "padding-right",
    "padding-bottom",
    "padding-left",
    "row-gap",
    "column-gap",
  ],
  type: [
    "font-size",
    "font-weight",
    "line-height",
    "font-family",
    "letter-spacing",
    "text-transform",
  ],
  // Words and glyphs are no value an entry measures.
  icon: null,
  label: null,
};

/**
 * The aspects a mapping entry pinning this pair already gates through its
 * values (each off value decided, or failing): a pair verdict on them would
 * ask for the same difference to be decided twice.
 */
export function aspectsMeasured(props: readonly string[]): Aspect[] {
  return ASPECTS.filter((a) => {
    const need = MEASURED_BY[a];
    return need !== null && need.every((p) => props.includes(p));
  });
}

/**
 * Every differing aspect of every pair, one item each. `skip` names the
 * aspects a pair's mapping entry measures (by `"<mock>:<app>"`): those are
 * the value gate's.
 */
export function pairDifferences(arg: {
  state: string;
  verdicts: readonly PairVerdict[];
  mock: ElementTree;
  app: ElementTree;
  skip?: ReadonlyMap<string, readonly Aspect[]>;
}): PairDifference[] {
  const out: PairDifference[] = [];
  for (const v of arg.verdicts) {
    const skip = arg.skip?.get(`${v.mock}:${v.app}`) ?? [];
    const m = arg.mock.nodes[v.mock]!;
    const part = partName(m, arg.app.nodes[v.app]!);
    for (const d of v.differences) {
      if (skip.includes(d.aspect)) continue;
      out.push({
        state: arg.state,
        area: v.area,
        part,
        el: m.el,
        aspect: d.aspect,
        what: d.what,
        how: v.how,
      });
    }
  }
  return out;
}

// --- comparing verdicts --------------------------------------------------------

/** Numbers within this agree: layout rounding, never a difference a reader sees. */
const NUMBER_SLACK = 1;

/** The verdict as compared: its spacing reference and bracketed deltas dropped, blanks folded. */
export function verdictKey(aspect: Aspect, what: string): string {
  let w = what
    .replace(/\s*\(ΔE [\d.]+\)/g, "")
    .replace(/\s*\([+−-][\d.]+\)/g, "");
  if (aspect === "spacing")
    w = w
      .replace(/ after .*$/, "")
      .replace(/ from the (left|top) of .*'s content$/, "");
  return w.replace(/\s+/g, " ").trim();
}

const NUM = /(-?\d+(?:\.\d+)?)/;

/** Whether two verdicts on one aspect say the same change (numbers to the slack, for geometry). */
export function sameVerdict(aspect: Aspect, a: string, b: string): boolean {
  const x = verdictKey(aspect, a);
  const y = verdictKey(aspect, b);
  if (x === y) return true;
  if (aspect === "label" || aspect === "icon" || aspect === "colour")
    return false;
  const xs = x.split(NUM);
  const ys = y.split(NUM);
  if (xs.length !== ys.length) return false;
  return xs.every((t, i) =>
    i % 2 === 0
      ? t === ys[i]
      : Math.abs(Number(t) - Number(ys[i])) <= NUMBER_SLACK,
  );
}

// --- what to paste for what nobody decided --------------------------------------

/** An `open` decision on pairs, as the mapping file writes it. */
export interface OpenPairEntry {
  on: "pair";
  kind: "open";
  reason: string;
  area?: string;
  parts: string[];
  aspect: Aspect;
  against: string[];
}

/**
 * The open entries covering `left` (differences no decision covers),
 * collapsed by cause: a change seen on two parts or more is one entry,
 * whatever its area; the rest one entry per area and aspect. In the order a
 * reader weighs them (aspect, then area).
 */
export function openEntries(left: readonly PairDifference[]): OpenPairEntry[] {
  // By cause: the aspect and the change, compared as verdicts are.
  const causes: { aspect: Aspect; what: string; diffs: PairDifference[] }[] =
    [];
  for (const d of left) {
    const c = causes.find(
      (x) => x.aspect === d.aspect && sameVerdict(d.aspect, x.what, d.what),
    );
    if (c) c.diffs.push(d);
    else causes.push({ aspect: d.aspect, what: d.what, diffs: [d] });
  }
  const parts = (ds: readonly PairDifference[]): string[] => [
    ...new Set(ds.map((d) => d.part)),
  ];
  const out: OpenPairEntry[] = [];
  const single = new Map<string, PairDifference[]>();
  for (const c of causes) {
    const names = parts(c.diffs);
    if (names.length >= 2) {
      const areas = [...new Set(c.diffs.map((d) => d.area))];
      out.push({
        on: "pair",
        kind: "open",
        reason: `not decided: ${c.aspect} ${verdictKey(c.aspect, c.what)} on ${names.length} parts — fix it, correct a wrong pair (the mapping's "match"), or decide it`,
        ...(areas.length === 1 ? { area: areas[0] } : {}),
        // Always its parts: an entry naming none would cover that change on
        // any part, one drawn later included.
        parts: names,
        aspect: c.aspect,
        against: [verdictKey(c.aspect, c.what)],
      });
      continue;
    }
    const k = `${c.diffs[0]!.area}\u0000${c.aspect}`;
    single.set(k, [...(single.get(k) ?? []), ...c.diffs]);
  }
  for (const ds of single.values()) {
    const d0 = ds[0]!;
    const against: string[] = [];
    for (const d of ds)
      if (!against.some((a) => sameVerdict(d.aspect, a, d.what)))
        against.push(verdictKey(d.aspect, d.what));
    const names = parts(ds);
    out.push({
      on: "pair",
      kind: "open",
      reason: `not decided: ${d0.area} · ${d0.aspect} on ${names.length === 1 ? names[0] : `${names.length} parts`} — fix it, correct a wrong pair (the mapping's "match"), or decide it`,
      area: d0.area,
      parts: names,
      aspect: d0.aspect,
      against,
    });
  }
  return out.sort(
    (x, y) =>
      ASPECTS.indexOf(x.aspect) - ASPECTS.indexOf(y.aspect) ||
      (x.area ?? "").localeCompare(y.area ?? ""),
  );
}
