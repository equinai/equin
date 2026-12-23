// What a run's pair verdicts (./verdicts.ts) leave to decide: every aspect a
// paired element differs in, flattened to one item per (pair, aspect) — the
// unit a decision on `pair` (./decisions.ts) covers. What nobody decided is
// grouped into open items by the fix that closes it in ./open-items.ts.
//
// A verdict is compared the way a reader reads it: a spacing's reference (`after
// Previous`, `from the top of X's content`) and a ΔE or signed delta in
// brackets are not part of it, and numbers agree to `NUMBER_SLACK` (layout
// rounding: 114.1 and 114.2 are one gap). Words and colours compare exactly.
//
// Pure. Tested in ./pair-differences.test.ts.

import type { Aspect, DiffTrace, PairVerdict } from "./verdicts";
import { ASPECTS, partName } from "./verdicts";
import type { How } from "./matcher";
import type { ElementTree, NodeBox } from "./tree";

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
  /** The pair's app node. */
  app: number;
  /** How much it shows: the share of the view that looks different, a repeated group's instances counted (the verdict's `visible`). */
  shows: number;
  /** The same padding on another wrapper: nothing is seen (the verdict's `cancels`). */
  cancels?: true;
  /** What in the app sets it (the verdict's trace). */
  trace: DiffTrace;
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

/** The px² of a box inside the view. */
function clipped(b: NodeBox, view: { w: number; h: number }): number {
  const w = Math.min(b.x + b.w, view.w) - Math.max(b.x, 0);
  const h = Math.min(b.y + b.h, view.h) - Math.max(b.y, 0);
  return Math.max(0, w) * Math.max(0, h);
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
  const view = Math.max(1, arg.app.view.w * arg.app.view.h);
  for (const v of arg.verdicts) {
    const skip = arg.skip?.get(`${v.mock}:${v.app}`) ?? [];
    const m = arg.mock.nodes[v.mock]!;
    const a = arg.app.nodes[v.app]!;
    const part = partName(m, a);
    // Only what is in the view: a list running below the fold shows its
    // first screen, instance by instance.
    const area = a.box.w * a.box.h;
    const drawn = v.group?.stands ?? [v.app];
    const times =
      area === 0
        ? 1
        : drawn.reduce(
            (n, id) => n + clipped(arg.app.nodes[id]!.box, arg.app.view),
            0,
          ) / area;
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
        app: v.app,
        shows: Math.min(1, (d.visible * times) / view),
        ...(d.cancels ? { cancels: true as const } : {}),
        trace: d.trace,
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
  aspect: Aspect | Aspect[];
  against: string[];
}
