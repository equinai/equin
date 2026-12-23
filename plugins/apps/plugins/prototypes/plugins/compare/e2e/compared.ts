// What a run really compared of a view, element by element — what makes a
// view measured rather than sampled. The matcher (./matcher.ts) pairs one
// member of a repeated group and folds the others in as "the same part with
// other content": true of a row drawn like the one compared, false of a row
// holding an artist, a chip or an avatar that one lacks. So a folded element
// is measured only when an element of the same PLACE and LOOK is judged in a
// pair; the matcher compares more members until each look is (its
// `compareEveryLook`), and what still is not fails the view, by area.
//
// - place: the element's chain of ancestors by signature (tag, first class,
//   hook, role): a title in a row is not a title in a card;
// - look: whether it paints a fill, its border, corners and shadow, and its
//   words' size, weight, family and case, and which svg icon it draws. Left out,
//   because the data decides them — each value would ask for a pair of its
//   own — and so the rule's known blind spots on a folded member: a colour (a
//   tag's dot, a heat map's cell), how many of one look it holds (its tags),
//   and which glyph a font draws (a mock's `▶`, a pictographic word).
//
// Pure. Tested in ./compared.test.ts.

import type { MatchResult } from "./matcher";
import type { ElementTree, TreeNode } from "./tree";
import type { PairVerdict } from "./verdicts";

/** What a node looks like, colours aside; `""` in a tree dumped before looks were read. */
function lookOf(n: TreeNode): string {
  const l = n.look;
  if (l === undefined) return "";
  return [
    l.fill !== null || l.fillImage ? "fill" : "",
    l.border?.width ?? 0,
    Math.round(l.radius),
    l.shadow ? "shadow" : "",
    l.type === null
      ? ""
      : `${l.type.size}/${l.type.weight}/${l.type.family}/${l.type.case}`,
    // An svg's own name; a glyph that is text may be content (header).
    n.glyph !== undefined && n.el.startsWith("svg") ? n.glyph : "",
  ].join("|");
}

/**
 * Each node's place and look; null for what nothing has to compare: a node
 * drawing nothing itself, sample content, what a one-sided decision covers,
 * one with no pixel on screen, and the root.
 */
export function lookKeys(nodes: readonly TreeNode[]): (string | null)[] {
  const place: string[] = [];
  return nodes.map((n) => {
    place.push(n.parent === null ? "" : `${place[n.parent]!}>${n.sig}`);
    if (
      n.parent === null ||
      n.draws.length === 0 ||
      n.sample ||
      n.decided ||
      n.offScreen
    )
      return null;
    return `${place[n.id]!}#${lookOf(n)}`;
  });
}

/**
 * How a visible element was measured: `compared` — judged in a pair, or read
 * with one (a button's own glyph); `stands` — another of its place and look
 * is; `reported` — it, what holds it, or another of its place and look is
 * missing or extra, a difference of its own; `unmeasured` — none of these: nothing looked at it.
 */
export type Standing = "compared" | "stands" | "reported" | "unmeasured";

/** The app or mock nodes one side's pairs judged, what is read with them included. */
function judged(
  result: MatchResult,
  verdicts: readonly PairVerdict[],
  side: "mock" | "app",
): Set<number> {
  const read = verdicts.filter((v) => !v.unread);
  const out = new Set(read.map((v) => v[side]));
  const partners = new Set(
    read.map((v) => v[side === "mock" ? "app" : "mock"]),
  );
  for (const a of result.absorbed)
    // A wrapper names the element whose surface it is (its own side's), a
    // glyph or words the other side's element drawing them itself.
    if (a.side === side && (a.surface ? out : partners).has(a.by))
      out.add(a.id);
  return out;
}

/** Each node's standing; null where nothing has to be compared ({@link lookKeys}). */
export function standings(arg: {
  tree: ElementTree;
  side: "mock" | "app";
  result: MatchResult;
  verdicts: readonly PairVerdict[];
}): (Standing | null)[] {
  const { tree, side, result } = arg;
  const keys = lookKeys(tree.nodes);
  const direct = judged(result, arg.verdicts, side);
  const paired = new Set(result.pairs.map((p) => p[side]));
  const left = new Set(
    (side === "mock" ? result.missing : result.extra).flatMap((l) => l.ids),
  );
  const seen = new Set<string>();
  for (const id of direct) {
    const k = keys[id];
    if (k !== null && k !== undefined) seen.add(k);
  }
  const said = new Set<string>();
  const inLeft: boolean[] = [];
  for (const n of tree.nodes) {
    const here =
      left.has(n.id) ||
      (n.parent !== null && inLeft[n.parent]! && !paired.has(n.id));
    inLeft.push(here);
    const k = keys[n.id] ?? null;
    if (here && k !== null) said.add(k);
  }
  return tree.nodes.map((n) => {
    const k = keys[n.id] ?? null;
    if (k === null) return null;
    if (direct.has(n.id)) return "compared";
    if (inLeft[n.id]) return "reported";
    if (seen.has(k)) return "stands";
    return said.has(k) ? "reported" : "unmeasured";
  });
}

/** One area of a side: its visible elements by standing, and what nothing compared. */
export interface AreaMeasure {
  area: string;
  elements: number;
  compared: number;
  stands: number;
  reported: number;
  /** Per place and look, the first node nothing compared and how many there are. */
  unmeasured: { node: number; count: number }[];
}

export interface SideMeasure {
  areas: AreaMeasure[];
  /** Element kinds (page-kit `kindOf`) every visible instance of which was compared, or looks like one that was. */
  measured: string[];
  /** Kinds with an instance nothing compared: unmeasured, whatever else read one. */
  unmeasured: string[];
  /** Kinds only ever missing or extra: a difference of their own, not a hole. */
  reported: string[];
}

export function measureCompared(arg: {
  tree: ElementTree;
  side: "mock" | "app";
  result: MatchResult;
  verdicts: readonly PairVerdict[];
}): SideMeasure {
  const { tree, side, result } = arg;
  const by = standings(arg);
  const keys = lookKeys(tree.nodes);
  const areaOfPair = new Map(result.pairs.map((p) => [p[side], p.area]));
  for (const l of side === "mock" ? result.missing : result.extra)
    for (const id of l.ids) areaOfPair.set(id, l.area);
  const areaAt: string[] = [];
  const areas = new Map<string, AreaMeasure & { at: Map<string, number> }>();
  const kinds = new Map<string, Set<Standing>>();
  for (const n of tree.nodes) {
    const area =
      areaOfPair.get(n.id) ?? (n.parent === null ? "page" : areaAt[n.parent]!);
    areaAt.push(area);
    const s = by[n.id] ?? null;
    if (s === null) continue;
    let a = areas.get(area);
    if (!a) {
      a = {
        area,
        elements: 0,
        compared: 0,
        stands: 0,
        reported: 0,
        unmeasured: [],
        at: new Map(),
      };
      areas.set(area, a);
    }
    a.elements++;
    if (s === "unmeasured") {
      const k = keys[n.id]!;
      const i = a.at.get(k);
      if (i === undefined) {
        a.at.set(k, a.unmeasured.length);
        a.unmeasured.push({ node: n.id, count: 1 });
      } else a.unmeasured[i]!.count++;
    } else a[s]++;
    if (n.kind !== undefined) {
      const kind = tree.kinds![n.kind]!;
      kinds.set(kind, (kinds.get(kind) ?? new Set()).add(s));
    }
  }
  const pick = (f: (s: Set<Standing>) => boolean): string[] =>
    [...kinds].filter(([, s]) => f(s)).map(([k]) => k);
  const hole = (s: Set<Standing>): boolean => s.has("unmeasured");
  const read = (s: Set<Standing>): boolean =>
    s.has("compared") || s.has("stands");
  return {
    areas: [...areas.values()].map(({ at: _at, ...a }) => a),
    unmeasured: pick(hole),
    measured: pick((s) => !hole(s) && read(s)),
    reported: pick((s) => !hole(s) && !read(s)),
  };
}

/** Elements an area names in the transcript. */
const SHOWN = 6;

/**
 * Per area, how much of it was compared; under an area with a hole, what
 * nothing compared — each to pin (`match`) or decide.
 */
export function measureText(
  m: SideMeasure,
  tree: ElementTree,
  name: (n: TreeNode) => string,
): string[] {
  return m.areas.flatMap((a) => {
    const left = a.unmeasured.reduce((n, u) => n + u.count, 0);
    const line = `    ${a.area}: ${a.elements} element(s) — ${a.compared} compared, ${a.stands} drawn like one compared${a.reported > 0 ? `, ${a.reported} missing or extra` : ""}${left > 0 ? `, ${left} NOT COMPARED` : ""}`;
    return [
      line,
      ...a.unmeasured
        .slice(0, SHOWN)
        .map(
          (u) =>
            `      not compared: ${name(tree.nodes[u.node]!)}${u.count > 1 ? ` ×${u.count}` : ""}`,
        ),
      ...(a.unmeasured.length > SHOWN
        ? [`      … +${a.unmeasured.length - SHOWN} more`]
        : []),
    ];
  });
}

/** The areas with a hole, for a verdict line: `main: 4 (span.sub "Eric Prydz" ×11, …)`. */
export function unmeasuredAreas(
  m: SideMeasure,
  tree: ElementTree,
  name: (n: TreeNode) => string,
): string {
  return m.areas
    .filter((a) => a.unmeasured.length > 0)
    .map(
      (a) =>
        `${a.area}: ${a.unmeasured.reduce((n, u) => n + u.count, 0)} of ${a.elements} element(s) (${a.unmeasured
          .slice(0, 3)
          .map(
            (u) =>
              `${name(tree.nodes[u.node]!)}${u.count > 1 ? ` ×${u.count}` : ""}`,
          )
          .join(", ")}${a.unmeasured.length > 3 ? ", …" : ""})`,
    )
    .join("; ");
}
