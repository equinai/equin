// A verdict per pair the matcher (./matcher.ts) made: same or different, and
// which aspects differ — shape, icon, colour, spacing, size, type, label —
// each with the values that differ; and per layout area a roll-up, its
// missing and extra elements included:
//
//   bottom bar: different (Play [order]: shape, icon; Autoplay [name]: label) · 2 extra
//
// Every verdict keeps how its pair was made (`[order]`): a wrong pair gives
// believable differences, so a reader weighs a pair by position alone below
// one by its words, and opens its crop (compare-diff writes one per pair).
//
// A pure function over the two element trees and the match, so it is tested
// on trees dumped from saved builds.

import {
  familyKey,
  colorDistance,
  colorHex,
  fmtNum,
  type RawColor,
  type Tolerance,
} from "./values";
import {
  nameKey,
  nodeText,
  type How,
  type Leftover,
  type MatchResult,
} from "./matcher";
import type { ElementTree, NodeBox, NodeLook, TreeNode } from "./tree";

export type Aspect =
  "shape" | "icon" | "colour" | "spacing" | "size" | "type" | "label";

/** In the order a reader weighs them: what the part is before how it is set. */
export const ASPECTS: readonly Aspect[] = [
  "shape",
  "icon",
  "label",
  "colour",
  "size",
  "spacing",
  "type",
];

export interface Difference {
  aspect: Aspect;
  /** What differs, mock → app: `radius 22 → 0`, `icon ▶ → play-arrow`. */
  what: string;
  /**
   * How much it shows: about how many px² of the view look different (the
   * strip a gap moves, the box whose fill changes, …) — what the open items
   * (./open-items.ts) are ranked by. 0: nothing is seen (`cancels`).
   */
  visible: number;
  /**
   * The place this element starts at and its own content inset differ by
   * opposite amounts: the same padding sits on another wrapper, so what it
   * holds is drawn where the mock draws it.
   */
  cancels?: true;
  /** What in the app sets it. */
  trace: DiffTrace;
}

/** The app element whose declarations decide a difference, and which. */
export interface DiffTrace {
  /** The app tree node. */
  node: number;
  /** Its own element, the one drawing its words, or its parent (a gap between siblings). */
  on: "self" | "words" | "parent";
  /** Empty: no declaration decides it (a glyph, the words, an order). */
  props: TracedProp[];
  /** A type difference: the mock's whole type, for finding the role that draws it. */
  type?: { size: number; weight: number; lineHeight: number };
}

export interface TracedProp {
  prop: string;
  mock: TraceValue;
  /**
   * The px seen in the app, for a place (a distance between elements): the
   * declaration sets it only when it computes to this — else the layout does.
   */
  seen?: number;
}

/** The mock's value of a traced property, as a token's is compared with it. */
export type TraceValue =
  { color: RawColor } | { px: number } | { text: string } | null;

export interface PairVerdict {
  mock: number;
  app: number;
  how: How;
  area: string;
  /**
   * A repeated group's representative: how many instances each side draws,
   * and the app nodes it is judged for — itself and those no pair of their
   * own judges.
   */
  group?: { mock: number; app: number; stands: readonly number[] };
  /** Empty: the same. */
  differences: Difference[];
  /** A side's look was not read (a tree dumped before looks were): only the label, icon and size were compared. */
  unread: boolean;
}

/** Geometry under this is layout rounding, not a difference a person sees. */
const MIN_GEOMETRY_PX = 1;

// --- the trees, as the verdicts read them --------------------------------------

interface SideIndex {
  nodes: readonly TreeNode[];
  /** Each node's nearest paired proper ancestor (null: none). */
  scope: (number | null)[];
  /** Paired nodes by their nearest paired ancestor. */
  pairedIn: Map<number, number[]>;
  /** Node → its pair's node on the other side. */
  pairOf: Map<number, number>;
  /** Nodes read with a pair: the matcher's absorbed glyphs, words and wrappers, by the paired node owning them on this side. */
  readWith: Map<number, number[]>;
  /** What this side draws and the other not (the matcher's missing or extra): every instance's node. */
  leftovers: number[];
  /**
   * Further members of a repeated group compared for their looks (the
   * matcher's `also`): the third row on one side, the ninth on the other, so
   * where they sit says nothing.
   */
  unplaced: Set<number>;
}

function indexSides(
  r: MatchResult,
  mock: ElementTree,
  app: ElementTree,
): { M: SideIndex; A: SideIndex } {
  const m2a = new Map<number, number>([[0, 0]]);
  const a2m = new Map<number, number>([[0, 0]]);
  for (const p of r.pairs) {
    m2a.set(p.mock, p.app);
    a2m.set(p.app, p.mock);
  }
  const scopes = (nodes: readonly TreeNode[], paired: Map<number, number>) => {
    const out: (number | null)[] = [];
    for (const n of nodes)
      out.push(
        n.parent === null
          ? null
          : paired.has(n.parent)
            ? n.parent
            : out[n.parent]!,
      );
    return out;
  };
  const side = (
    nodes: readonly TreeNode[],
    paired: Map<number, number>,
  ): SideIndex => {
    const scope = scopes(nodes, paired);
    const pairedIn = new Map<number, number[]>();
    for (const id of paired.keys()) {
      const sc = scope[id];
      if (sc === null || sc === undefined) continue;
      pairedIn.set(sc, [...(pairedIn.get(sc) ?? []), id]);
    }
    return {
      nodes,
      pairOf: paired,
      readWith: new Map(),
      scope,
      pairedIn,
      leftovers: [],
      unplaced: new Set(),
    };
  };
  const M = side(mock.nodes, m2a);
  const A = side(app.nodes, a2m);
  M.leftovers = r.missing.flatMap((l) => l.ids);
  A.leftovers = r.extra.flatMap((l) => l.ids);
  M.unplaced = new Set(r.groups.flatMap((g) => g.also.map((x) => x.mock)));
  A.unplaced = new Set(r.groups.flatMap((g) => g.also.map((x) => x.app)));
  for (const a of r.absorbed) {
    const side = a.side === "mock" ? M : A;
    const owner = side.scope[a.id] ?? null;
    if (owner === null) continue;
    side.readWith.set(owner, [...(side.readWith.get(owner) ?? []), a.id]);
  }
  return { M, A };
}

/** The node and what is read with it (an icon button's svg, a pill's own `≡`, a panel's surface on its own box). */
function withReadWith(side: SideIndex, id: number): TreeNode[] {
  return [
    side.nodes[id]!,
    ...(side.readWith.get(id) ?? []).map((k) => side.nodes[k]!),
  ];
}

/** Roles that say words or show a glyph as what they are: their type, ink and icon are theirs. */
const SPEAKS = new Set<string>([
  "button",
  "link",
  "heading",
  "tab",
  "menuitem",
  "option",
  "checkbox",
  "radio",
  "switch",
  "text",
  "icon",
  "textbox",
  "select",
]);
const speaks = (n: TreeNode): boolean =>
  SPEAKS.has(n.role) || n.draws.includes("text") || n.draws.includes("icon");

/** The node, then the surfaces read with it on its own box (a sidebar's inner panel), bottom to top. */
function layersOf(side: SideIndex, id: number): TreeNode[] {
  const n = side.nodes[id]!;
  return [
    n,
    ...(side.readWith.get(id) ?? [])
      .map((k) => side.nodes[k]!)
      .filter((w) => sameBox(w.box, n.box)),
  ];
}

/** One colour painted over another. */
function over(top: RawColor, under: RawColor | null): RawColor {
  if (under === null || !top.rgba || !under.rgba || top.rgba[3] >= 1)
    return top;
  const [tr, tg, tb, ta] = top.rgba;
  const [ur, ug, ub, ua] = under.rgba;
  const a = ta + ua * (1 - ta);
  if (a === 0) return top;
  const mix = (t: number, u: number): number =>
    (t * ta + u * ua * (1 - ta)) / a;
  const rgba: RawColor["rgba"] = [mix(tr, ur), mix(tg, ug), mix(tb, ub), a];
  return { css: `rgb(${rgba.join(" ")})`, rgba };
}

/**
 * Its painted box as a person sees it: its own paint with that of every
 * surface on its box — the fills one over the other, the edge, the roundest
 * corners, the shadow, whichever of them draws each.
 */
function paintOf(side: SideIndex, id: number): NodeLook | null {
  const n = side.nodes[id]!;
  if (n.look === undefined) return null;
  const painting = layersOf(side, id).flatMap((w) =>
    w.look && paintsBox(w.look) ? [w.look] : [],
  );
  const first = painting[0];
  if (first === undefined) return n.look;
  return painting.slice(1).reduce(
    (l, w): NodeLook => ({
      ...l,
      fill: w.fill ? over(w.fill, l.fill ?? l.ownFill) : l.fill,
      ownFill: w.ownFill ? over(w.ownFill, l.ownFill) : l.ownFill,
      fillImage: l.fillImage || w.fillImage,
      border: l.border ?? w.border,
      shadow: l.shadow || w.shadow,
      radius: Math.max(l.radius, w.radius),
    }),
    first,
  );
}

function sameBox(p: NodeBox, q: NodeBox): boolean {
  const w = Math.max(0, Math.min(p.x + p.w, q.x + q.w) - Math.max(p.x, q.x));
  const h = Math.max(0, Math.min(p.y + p.h, q.y + q.h) - Math.max(p.y, q.y));
  const union = p.w * p.h + q.w * q.h - w * h;
  return union > 0 && (w * h) / union >= 0.9;
}

/** A glyph as compared: case and separators folded (`play_arrow` = `play-arrow`). */
const glyphKey = (g: string): string => g.toLowerCase().replace(/[\s_-]+/g, "");

function glyphsOf(side: SideIndex, id: number): string[] {
  const out: string[] = [];
  for (const n of withReadWith(side, id))
    if (n.glyph !== undefined && !out.includes(n.glyph)) out.push(n.glyph);
  return out;
}

/** Its visible words (the first `words` name), folded, numbers dropped (a count is content, not a label). */
function labelKey(n: TreeNode): string {
  const words = n.names.find((x) => x.from === "words")?.text ?? "";
  return words
    .normalize("NFKD")
    .replace(/\p{M}/gu, "")
    .toLowerCase()
    .replace(/[^\p{L}]+/gu, " ")
    .trim();
}

function shownWords(n: TreeNode): string | null {
  return n.names.find((x) => x.from === "words")?.text ?? null;
}

/** The first look among the node and what is read with it that has `pick` set. */
function lookOf<K extends keyof NodeLook>(
  side: SideIndex,
  id: number,
  key: K,
): NodeLook[K] | null {
  return lookAt(side, id, key)?.value ?? null;
}

/** {@link lookOf}, with the node it was read off. */
function lookAt<K extends keyof NodeLook>(
  side: SideIndex,
  id: number,
  key: K,
): { node: number; value: NonNullable<NodeLook[K]> } | null {
  for (const n of withReadWith(side, id)) {
    const v = n.look?.[key];
    if (v !== undefined && v !== null)
      return { node: n.id, value: v as NonNullable<NodeLook[K]> };
  }
  return null;
}

/** The node of its painted box ({@link paintOf}) drawing `part` of it, else the first painting any. */
function paintNode(
  side: SideIndex,
  id: number,
  part: (l: NodeLook) => boolean = paintsBox,
): number {
  const layers = layersOf(side, id);
  const drawing = (f: (l: NodeLook) => boolean): number | undefined =>
    layers.find((w) => w.look !== undefined && f(w.look))?.id;
  return drawing(part) ?? drawing(paintsBox) ?? id;
}

/** The share of an element's box its words' ink covers, about. */
const INK_SHARE = 0.3;

const paintsBox = (l: NodeLook): boolean =>
  l.fill !== null || l.fillImage || l.border !== null || l.shadow;

function paintText(l: NodeLook): string {
  const parts: string[] = [];
  if (l.fill) parts.push(`fill ${colorHex(l.fill)}`);
  if (l.fillImage) parts.push("image fill");
  if (l.border) parts.push(`border ${fmtNum(l.border.width)}`);
  if (l.shadow) parts.push("shadow");
  if (l.radius > 0) parts.push(`radius ${fmtNum(l.radius)}`);
  return parts.join(", ");
}

const signed = (d: number): string =>
  `${d > 0 ? "+" : ""}${fmtNum(Math.round(d * 10) / 10)}`;

// --- the verdicts ----------------------------------------------------------------

/**
 * The page's own surface, judged like any pair for what it paints: the two
 * documents' roots, each with every box painted over the whole of it (an app
 * paints its page on a wrapper, not on the body). None for an inline
 * counterpart (no areas: its root is the canvas's frame, not a page), nor
 * where a side's page paints nothing seen.
 */
function judgePage(
  M: SideIndex,
  A: SideIndex,
  mock: ElementTree,
  app: ElementTree,
  tol: Tolerance,
): PairVerdict[] {
  if (mock.areas.length === 0 || app.areas.length === 0) return [];
  const surface = (side: SideIndex) => {
    const layers = withReadWith(side, 0).filter(
      (n) =>
        n.look !== undefined &&
        !n.offScreen &&
        (n.look.ownFill !== null || paintsBox(n.look)),
    );
    let fill: RawColor | null = null;
    const edges = new Set<string>();
    for (const { look } of layers) {
      if (look!.ownFill) fill = over(look!.ownFill, fill);
      if (look!.fillImage) edges.add("image fill");
      if (look!.border) edges.add(`border ${fmtNum(look!.border.width)}`);
      if (look!.shadow) edges.add("shadow");
    }
    return { layers, fill, edges: [...edges].join(", ") };
  };
  const m = surface(M);
  const a = surface(A);
  const top = a.layers.at(-1);
  if (m.layers.length === 0 || top === undefined) return [];
  const { w, h } = top.box;
  const differences: Difference[] = [];
  if (m.edges !== a.edges)
    differences.push({
      aspect: "shape",
      what: `page paint ${m.edges || "a plain fill"} → ${a.edges || "a plain fill"}`,
      visible: Math.round(0.5 * w * h),
      trace: { node: top.id, on: "self", props: [] },
    });
  const d = m.fill && a.fill ? colorDistance(m.fill, a.fill) : null;
  if (d !== null && d > tol.de)
    differences.push({
      aspect: "colour",
      what: `fill ${colorHex(m.fill!)} → ${colorHex(a.fill!)} (ΔE ${d.toFixed(1)})`,
      visible: Math.round(Math.min(d / 30, 1) * w * h),
      trace: {
        node: a.layers.findLast((n) => n.look!.ownFill)!.id,
        on: "self",
        props: [{ prop: "background-color", mock: { color: m.fill! } }],
      },
    });
  return [
    { mock: 0, app: 0, how: "root", area: "page", differences, unread: false },
  ];
}

/** The page's surface, then each pair judged, in the match's pair order; a repeated group's representative carries its counts. */
export function judgePairs(arg: {
  result: MatchResult;
  mock: ElementTree;
  app: ElementTree;
  tol: Tolerance;
}): PairVerdict[] {
  const { result: r, mock, app, tol } = arg;
  const { M, A } = indexSides(r, mock, app);
  const geo = Math.max(tol.px, MIN_GEOMETRY_PX);
  const groupOfRep = new Map(
    r.groups.map((g) => [`${g.rep.mock}:${g.rep.app}`, g] as const),
  );
  const pairedApp = new Set(r.pairs.map((p) => p.app));
  /** Group representatives on the mock side: a pair inside one compares content, not labels. */
  const reps = new Set(
    r.groups.flatMap((g) => [g.rep.mock, ...g.also.map((x) => x.mock)]),
  );
  const inRepeated = (id: number): boolean => {
    for (let p: number | null = id; p !== null; p = mock.nodes[p]!.parent)
      if (reps.has(p)) return true;
    return false;
  };
  const pairs = r.pairs.map((p): PairVerdict => {
    const m = mock.nodes[p.mock]!;
    const a = app.nodes[p.app]!;
    const diffs: Difference[] = [];
    const nothing: DiffTrace = { node: p.app, on: "self", props: [] };
    const add = (
      aspect: Aspect,
      what: string,
      visible: number,
      trace: DiffTrace = nothing,
    ): void => {
      diffs.push({ aspect, what, visible: Math.round(visible), trace });
    };
    const { w: W, h: H } = a.box;
    const box = W * H;
    /** How far what this element holds sits from the mock's place, per axis: its own start, and its content inset. */
    const moved: Record<Axis, { start?: number; inset?: number }> = {
      x: {},
      y: {},
    };
    const cancelling: Record<Axis, Difference[]> = { x: [], y: [] };
    const pn = paintNode(A, p.app);
    const edgeNode = paintNode(A, p.app, (l) => l.border !== null);
    const self = (props: TracedProp[], node = pn): DiffTrace => ({
      node,
      on: "self",
      props,
    });
    const content =
      inRepeated(p.mock) || m.sample === true || a.sample === true;

    // Label: the words a person reads (an aria-label alone is not shown).
    const wm = labelKey(m);
    const wa = labelKey(a);
    if (!content && wm !== wa) {
      const sm = shownWords(m);
      const sa = shownWords(a);
      const hidden = (n: TreeNode): string => {
        const named = n.names.find((x) => x.from !== "words");
        return named
          ? ` (named only by its ${named.from} "${named.text}")`
          : "";
      };
      add(
        "label",
        `${sm === null || wm === "" ? `no words${hidden(m)}` : `"${sm}"`} → ${sa === null || wa === "" ? `no words${hidden(a)}` : `"${sa}"`}`,
        0.8 * box,
      );
    }

    // Icon: the glyph drawn, its own or read with it (a container's
    // glyphs are its children's: paired, or reported).
    const talks = speaks(m) || speaks(a);
    const gm = talks ? glyphsOf(M, p.mock) : [];
    const ga = talks ? glyphsOf(A, p.app) : [];
    const km = gm.map(glyphKey).sort().join(" ");
    const ka = ga.map(glyphKey).sort().join(" ");
    if (km !== ka)
      add(
        "icon",
        `${gm.length === 0 ? "none" : gm.join(" ")} → ${ga.length === 0 ? "none" : ga.join(" ")}`,
        0.8 * box,
      );

    // Size: what draws a box of its own (a text's box is its words, a
    // plain container's its contents). Width only when the words agree.
    const sized =
      m.role !== "group" && m.role !== "text" && m.role !== "heading";
    if (sized && a.role !== "group") {
      const dh = a.box.h - m.box.h;
      const dw = a.box.w - m.box.w;
      const words = wm === wa && !content;
      const parts: string[] = [];
      const props: DiffTrace["props"] = [];
      let px2 = 0;
      if (words && Math.abs(dw) > geo) {
        parts.push(
          `width ${fmtNum(m.box.w)} → ${fmtNum(a.box.w)} (${signed(dw)})`,
        );
        props.push({ prop: "width", mock: { px: m.box.w } });
        px2 += Math.abs(dw) * H;
      }
      if (Math.abs(dh) > geo) {
        parts.push(
          `height ${fmtNum(m.box.h)} → ${fmtNum(a.box.h)} (${signed(dh)})`,
        );
        props.push({ prop: "height", mock: { px: m.box.h } });
        px2 += Math.abs(dh) * W;
      }
      if (parts.length > 0)
        add("size", parts.join(", "), px2, self(props, p.app));
    }

    // Spacing: where it sits — from the paired element before it, else
    // from its paired container's edge — so a shifted ancestor moves
    // nothing here.
    for (const s of insetDiffs(M, A, p.mock, p.app, geo)) {
      // Where it sits: a gap between siblings is its parent's, a start
      // from the container's content its own margin (or the container's
      // padding, said on the container); an order is no declaration.
      const at = /^(across|down) (-?[\d.]+) → (-?[\d.]+) (after|from)/.exec(s);
      if (!at) {
        add("spacing", s, 0.5 * box);
        continue;
      }
      const across = at[1] === "across";
      const mockAt = Number(at[2]);
      const seen = Number(at[3]);
      const after = at[4] === "after";
      const prop = after
        ? across
          ? "column-gap"
          : "row-gap"
        : across
          ? "margin-left"
          : "margin-top";
      // However far it moved, what changes is its old place and its new one.
      const swept = Math.abs(seen - mockAt) * (across ? H : W);
      add("spacing", s, Math.min(swept, 2 * box), {
        node: p.app,
        on: after ? "parent" : "self",
        props: [{ prop, mock: { px: mockAt }, seen }],
      });
      if (!after) {
        const axis: Axis = across ? "x" : "y";
        moved[axis].start = seen - mockAt;
        cancelling[axis].push(diffs.at(-1)!);
      }
    }

    const lm0 = paintOf(M, p.mock);
    const la0 = paintOf(A, p.app);
    // A fill the same as what is under it on one side only (a white card on
    // a white page, against one on grey): its own fill is what compares —
    // the backdrop's difference is the backdrop's pair.
    const [lm, la] =
      lm0 && la0 && (lm0.fill === null) !== (la0.fill === null)
        ? [
            lm0.fill === null && lm0.ownFill
              ? { ...lm0, fill: lm0.ownFill }
              : lm0,
            la0.fill === null && la0.ownFill
              ? { ...la0, fill: la0.ownFill }
              : la0,
          ]
        : [lm0, la0];
    const unread = lm === null || la === null;
    /** The left and top padding differences said below (mock, app): a content inset they explain is not said again. */
    const saidPadding: {
      x: [number, number] | null;
      y: [number, number] | null;
    } = { x: null, y: null };
    if (lm !== null && la !== null) {
      // Shape: whether it paints a box, and its corners, edge and shadow.
      const pm = paintsBox(lm);
      const pa = paintsBox(la);
      const borderProp = (l: NodeLook | null, part: string): string =>
        `border-${l?.border?.side ?? la.border?.side ?? lm.border?.side ?? "top"}-${part}`;
      if (pm !== pa)
        add(
          "shape",
          `${pm ? `a box (${paintText(lm)})` : "no box"} → ${pa ? `a box (${paintText(la)})` : "no box"}`,
          0.5 * (box || m.box.w * m.box.h),
          self([
            {
              prop: "background-color",
              mock: lm.fill ? { color: lm.fill } : { text: "none" },
            },
            { prop: "box-shadow", mock: lm.shadow ? null : { text: "none" } },
            {
              prop: borderProp(lm, "width"),
              mock: { px: lm.border?.width ?? 0 },
            },
          ]),
        );
      else if (pm && pa) {
        if (Math.abs(lm.radius - la.radius) > geo)
          add(
            "shape",
            `radius ${fmtNum(lm.radius)} → ${fmtNum(la.radius)}`,
            (lm.radius - la.radius) ** 2,
            self([{ prop: "border-radius", mock: { px: lm.radius } }]),
          );
        const bw = self(
          [
            {
              prop: borderProp(lm, "width"),
              mock: { px: lm.border?.width ?? 0 },
            },
          ],
          edgeNode,
        );
        if ((lm.border === null) !== (la.border === null))
          add(
            "shape",
            `border ${lm.border ? fmtNum(lm.border.width) : "none"} → ${la.border ? fmtNum(la.border.width) : "none"}`,
            2 *
              (W + H) *
              Math.abs((lm.border?.width ?? 0) - (la.border?.width ?? 0)),
            bw,
          );
        else if (
          lm.border &&
          la.border &&
          Math.abs(lm.border.width - la.border.width) > tol.px
        )
          add(
            "shape",
            `border ${fmtNum(lm.border.width)} → ${fmtNum(la.border.width)}`,
            2 * (W + H) * Math.abs(lm.border.width - la.border.width),
            bw,
          );
        if (lm.shadow !== la.shadow)
          add(
            "shape",
            `shadow ${lm.shadow ? "drawn" : "none"} → ${la.shadow ? "drawn" : "none"}`,
            2 * (W + H) * 3,
            self([
              {
                prop: "box-shadow",
                mock: lm.shadow ? null : { text: "none" },
              },
            ]),
          );
        if ((lm.fill === null) !== (la.fill === null))
          add(
            "shape",
            `fill ${lm.fill ? colorHex(lm.fill) : "none"} → ${la.fill ? colorHex(la.fill) : "none"}`,
            0.5 * box,
            self([
              {
                prop: "background-color",
                mock: lm.fill ? { color: lm.fill } : { text: "none" },
              },
            ]),
          );
      }
      // Colour: fill, edge and ink where both draw them.
      const de = (
        x: RawColor,
        y: RawColor,
        what: string,
        area: number,
        trace: DiffTrace,
      ): void => {
        const d = colorDistance(x, y);
        if (d !== null && d > tol.de)
          add(
            "colour",
            `${what} ${colorHex(x)} → ${colorHex(y)} (ΔE ${d.toFixed(1)})`,
            Math.min(d / 30, 1) * area,
            trace,
          );
      };
      if (lm.fill && la.fill)
        de(
          lm.fill,
          la.fill,
          "fill",
          box,
          self([{ prop: "background-color", mock: { color: lm.fill } }]),
        );
      if (lm.border && la.border)
        de(
          lm.border.color,
          la.border.color,
          "border",
          2 * (W + H) * la.border.width,
          self(
            [
              {
                prop: borderProp(la, "color"),
                mock: { color: lm.border.color },
              },
            ],
            edgeNode,
          ),
        );
      const im = talks ? lookOf(M, p.mock, "ink") : null;
      const ia = talks ? lookAt(A, p.app, "ink") : null;
      if (im && ia)
        de(
          im,
          ia.value,
          gm.length > 0 && wm === "" ? "icon" : "text",
          INK_SHARE * box,
          {
            node: ia.node,
            on: "words",
            props: [{ prop: "color", mock: { color: im } }],
          },
        );

      // Spacing inside: padding where both paint the edge it is measured
      // from (elsewhere what it holds is placed by its insets, above), and
      // the gap between what it holds.
      const sides = ["top", "right", "bottom", "left"] as const;
      const pads =
        pm && pa
          ? sides
              .map((s, i) => ({
                s,
                d: la.padding[i]! - lm.padding[i]!,
                m: lm.padding[i]!,
                a: la.padding[i]!,
              }))
              .filter((x) => Math.abs(x.d) > geo)
          : [];
      if (pads.length > 0)
        add(
          "spacing",
          `padding ${pads.map((x) => `${x.s} ${fmtNum(x.m)} → ${fmtNum(x.a)}`).join(", ")}`,
          pads.reduce(
            (n, x) =>
              n + Math.abs(x.d) * (x.s === "left" || x.s === "right" ? H : W),
            0,
          ),
          self(
            pads.map((x) => ({ prop: `padding-${x.s}`, mock: { px: x.m } })),
          ),
        );
      for (const x of pads) {
        if (x.s === "left") saidPadding.x = [x.m, x.a];
        if (x.s === "top") saidPadding.y = [x.m, x.a];
      }
      if (
        lm.gap !== null &&
        la.gap !== null &&
        (lm.flowKids ?? 2) >= 2 &&
        (la.flowKids ?? 2) >= 2 &&
        Math.abs(lm.gap - la.gap) > geo
      )
        add(
          "spacing",
          `gap ${fmtNum(lm.gap)} → ${fmtNum(la.gap)}`,
          Math.abs(lm.gap - la.gap) *
            (la.gapAxis === "column" ? H : W) *
            Math.max(1, (la.flowKids ?? 2) - 1),
          self(
            [
              {
                prop: `${la.gapAxis ?? "row"}-gap`,
                mock: { px: lm.gap },
              },
            ],
            p.app,
          ),
        );

      // Type: of the words each side draws.
      const tm = talks ? lookOf(M, p.mock, "type") : null;
      const taAt = talks ? lookAt(A, p.app, "type") : null;
      const ta = taAt?.value ?? null;
      if (tm && ta && taAt) {
        const t: string[] = [];
        const props: DiffTrace["props"] = [];
        /** The share of its ink that changes. */
        let w = 0;
        if (Math.abs(tm.size - ta.size) > tol.px) {
          t.push(`size ${fmtNum(tm.size)} → ${fmtNum(ta.size)}`);
          props.push({ prop: "font-size", mock: { px: tm.size } });
          w = Math.max(w, Math.abs(tm.size - ta.size) / 4);
        }
        if (Math.abs(tm.weight - ta.weight) > tol.weight) {
          t.push(`weight ${tm.weight} → ${ta.weight}`);
          props.push({
            prop: "font-weight",
            mock: { text: String(tm.weight) },
          });
          w = Math.max(w, Math.abs(tm.weight - ta.weight) / 300);
        }
        if (Math.abs(tm.lineHeight - ta.lineHeight) > geo) {
          t.push(
            `line height ${fmtNum(tm.lineHeight)} → ${fmtNum(ta.lineHeight)}`,
          );
          props.push({ prop: "line-height", mock: { px: tm.lineHeight } });
          w = Math.max(w, Math.abs(tm.lineHeight - ta.lineHeight) / 12);
        }
        if (familyKey(tm.family) !== familyKey(ta.family)) {
          t.push(`family ${tm.family} → ${ta.family}`);
          props.push({ prop: "font-family", mock: null });
          w = Math.max(w, 0.6);
        }
        if (Math.abs(tm.tracking - ta.tracking) > tol.px) {
          t.push(`tracking ${fmtNum(tm.tracking)} → ${fmtNum(ta.tracking)}`);
          props.push({ prop: "letter-spacing", mock: { px: tm.tracking } });
          w = Math.max(w, Math.abs(tm.tracking - ta.tracking));
        }
        if (tm.case !== ta.case) {
          t.push(`case ${tm.case} → ${ta.case}`);
          props.push({ prop: "text-transform", mock: { text: tm.case } });
          w = Math.max(w, 0.6);
        }
        if (t.length > 0)
          add("type", t.join(", "), Math.min(w, 1) * INK_SHARE * box, {
            node: taAt.node,
            on: "words",
            props,
            type: {
              size: tm.size,
              weight: tm.weight,
              lineHeight: tm.lineHeight,
            },
          });
      }
    }

    // A further member of a group holds other content than its partner: where
    // that starts (a row centring one line, or two) is content too.
    const insets = M.unplaced.has(p.mock)
      ? []
      : contentInsetDiffs(M, A, p.mock, p.app, geo, saidPadding);
    for (const x of insets) {
      // Where what it holds starts: its own padding on that edge, when that
      // computes to what is seen (else a wrapper's, or a child's margin).
      const at = /^content inset (left|top) (-?[\d.]+) → (-?[\d.]+)/.exec(x)!;
      const mockAt = Number(at[2]);
      const seen = Number(at[3]);
      const axis: Axis = at[1] === "left" ? "x" : "y";
      add(
        "spacing",
        x,
        Math.abs(seen - mockAt) * (axis === "x" ? H : W),
        self([{ prop: `padding-${at[1]}`, mock: { px: mockAt }, seen }], p.app),
      );
      moved[axis].inset = seen - mockAt;
      cancelling[axis].push(diffs.at(-1)!);
    }
    // Only where neither side paints a box: a card's own edge moves with it.
    const painted =
      unread ||
      (lm !== null && paintsBox(lm)) ||
      (la !== null && paintsBox(la));
    for (const axis of ["x", "y"] as const) {
      if (painted) break;
      const { start, inset } = moved[axis];
      if (start === undefined || inset === undefined) continue;
      if (Math.abs(start + inset) > geo) continue;
      for (const d of cancelling[axis]) {
        d.visible = 0;
        d.cancels = true;
      }
    }

    const g = groupOfRep.get(`${p.mock}:${p.app}`);
    return {
      mock: p.mock,
      app: p.app,
      how: p.how,
      area: p.area,
      ...(g
        ? {
            group: {
              mock: g.mock.length,
              app: g.app.length,
              stands: g.app.filter((id) => id === p.app || !pairedApp.has(id)),
            },
          }
        : {}),
      // In the order a reader weighs them (stable within an aspect).
      differences: diffs.sort(
        (x, y) => ASPECTS.indexOf(x.aspect) - ASPECTS.indexOf(y.aspect),
      ),
      unread,
    };
  });
  return [...judgePage(M, A, mock, app, tol), ...pairs];
}

/**
 * The pairs held by a paired container on both sides: mock ids whose nearest
 * paired ancestor is `sm` and whose pair's is `sa` — those whose place there
 * can be compared (not `unplaced`).
 */
function heldPairs(
  M: SideIndex,
  A: SideIndex,
  sm: number,
  sa: number,
): number[] {
  return (M.pairedIn.get(sm) ?? []).filter(
    (x) =>
      M.scope[x] === sm &&
      A.scope[M.pairOf.get(x)!] === sa &&
      !M.unplaced.has(x),
  );
}

type Axis = "x" | "y";
const SIZE = { x: "w", y: "h" } as const;

/** Whether `id` is `anc` or inside it. */
function inside(side: SideIndex, id: number, anc: number): boolean {
  for (let p: number | null = id; p !== null; p = side.nodes[p]!.parent)
    if (p === anc) return true;
  return false;
}

/**
 * Whether something this side draws alone (a leftover) sits inside `scope`
 * between `from` and `to` on `axis`, beside `cross` on the other axis: a gap
 * that holds it is that leftover's difference, already reported missing or
 * extra — not a spacing difference.
 */
function leftoverBetween(
  side: SideIndex,
  scope: number,
  axis: Axis,
  from: number,
  to: number,
  cross: NodeBox,
): boolean {
  const other: Axis = axis === "x" ? "y" : "x";
  for (const id of side.leftovers) {
    const b = side.nodes[id]!.box;
    if (b[SIZE[axis]] <= 0) continue;
    if (b[axis] < from - 1 || b[axis] + b[SIZE[axis]] > to + 1) continue;
    const overlap =
      Math.min(b[other] + b[SIZE[other]], cross[other] + cross[SIZE[other]]) -
      Math.max(b[other], cross[other]);
    if (overlap <= 0) continue;
    if (inside(side, id, scope)) return true;
  }
  return false;
}

/**
 * Where a container's content starts, each side: the least offset of what it
 * holds from its own edge on `axis` — its padding as drawn, whatever wrapper
 * carries it. Null when it holds no pair, or when something one side draws
 * alone comes before its content there (that leftover is the difference).
 */
function contentStart(
  M: SideIndex,
  A: SideIndex,
  sm: number,
  sa: number,
  held: readonly number[],
  axis: Axis,
): { m: number; a: number } | null {
  if (held.length === 0) return null;
  const cm = M.nodes[sm]!.box;
  const ca = A.nodes[sa]!.box;
  let m = Infinity;
  let a = Infinity;
  for (const x of held) {
    m = Math.min(m, M.nodes[x]!.box[axis] - cm[axis]);
    a = Math.min(a, A.nodes[M.pairOf.get(x)!]!.box[axis] - ca[axis]);
  }
  if (
    leftoverBetween(M, sm, axis, cm[axis], cm[axis] + m, cm) ||
    leftoverBetween(A, sa, axis, ca[axis], ca[axis] + a, ca)
  )
    return null;
  return { m, a };
}

/**
 * Reading order of boxes, as a rank each (0 first, every rank distinct):
 * lines top to bottom — a box joins the line it overlaps by half its height,
 * else starts the next — each line left to right, ties by the given order.
 */
function readingOrder(boxes: readonly NodeBox[]): number[] {
  const byY = boxes
    .map((_, i) => i)
    .sort(
      (i, j) =>
        boxes[i]!.y + boxes[i]!.h / 2 - (boxes[j]!.y + boxes[j]!.h / 2) ||
        i - j,
    );
  const lines: number[][] = [];
  for (const i of byY) {
    const b = boxes[i]!;
    const last = lines.at(-1);
    const head = last === undefined ? undefined : boxes[last[0]!]!;
    if (
      head !== undefined &&
      Math.min(head.y + head.h, b.y + b.h) - Math.max(head.y, b.y) >
        0.5 * Math.min(head.h, b.h)
    )
      last!.push(i);
    else lines.push([i]);
  }
  const rank: number[] = new Array(boxes.length).fill(0);
  let r = 0;
  for (const line of lines)
    for (const i of line.sort((a, b) => boxes[a]!.x - boxes[b]!.x || a - b))
      rank[i] = r++;
  return rank;
}

/**
 * The mock ids among `held` that moved: outside the longest run keeping its
 * reading order on both sides (so one element moved is one, not every one
 * after it).
 */
function movedIn(
  M: SideIndex,
  A: SideIndex,
  sm: number,
  sa: number,
  held: readonly number[],
): ReadonlySet<number> {
  const key = `${sm}:${sa}`;
  const hit = MOVED.get(M)?.get(key);
  if (hit) return hit;
  const rm = readingOrder(held.map((x) => M.nodes[x]!.box));
  const ra = readingOrder(held.map((x) => A.nodes[M.pairOf.get(x)!]!.box));
  const order = held.map((_, i) => i).sort((i, j) => rm[i]! - rm[j]! || i - j);
  // Longest strictly increasing run of app ranks, in mock order (O(n log n)).
  const tails: number[] = [];
  const tailIdx: number[] = [];
  const prevOf: number[] = new Array(order.length).fill(-1);
  order.forEach((i, k) => {
    const v = ra[i]!;
    let lo = 0;
    let hi = tails.length;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (tails[mid]! < v) lo = mid + 1;
      else hi = mid;
    }
    tails[lo] = v;
    tailIdx[lo] = k;
    prevOf[k] = lo > 0 ? tailIdx[lo - 1]! : -1;
  });
  const keep = new Set<number>();
  for (let k = tailIdx[tails.length - 1] ?? -1; k >= 0; k = prevOf[k]!)
    keep.add(held[order[k]!]!);
  const moved = new Set(held.filter((x) => !keep.has(x)));
  if (!MOVED.has(M)) MOVED.set(M, new Map());
  MOVED.get(M)!.set(key, moved);
  return moved;
}
const MOVED = new WeakMap<SideIndex, Map<string, ReadonlySet<number>>>();

/**
 * Where a paired element sits, on each axis: from the paired element before
 * it in its paired container (to its left on the same line, else above it),
 * else from where that container's content starts — read the same way on
 * both sides. The content start itself is the container's own spacing
 * (`content inset`, on its own verdict), so a padding that differs is said
 * once, never again on every element it moves. A gap holding something one
 * side draws alone is that leftover's, not a spacing difference.
 */
function insetDiffs(
  M: SideIndex,
  A: SideIndex,
  m: number,
  a: number,
  geo: number,
): string[] {
  const sm = M.scope[m] ?? null;
  if (sm === null) return [];
  const sa = M.pairOf.get(sm)!;
  if (A.scope[a] !== sa || M.unplaced.has(m)) return [];
  const bm = M.nodes[m]!.box;
  const ba = A.nodes[a]!.box;
  const held = heldPairs(M, A, sm, sa);
  const siblings = held.filter((x) => x !== m);
  const sameLine = (p: NodeBox, q: NodeBox): boolean =>
    Math.min(p.y + p.h, q.y + q.h) - Math.max(p.y, q.y) >
    0.5 * Math.min(p.h, q.h);
  /** The paired element before `own` on `axis` among `among` (to its left on its line, else above it), on one side. */
  const before = (
    side: SideIndex,
    own: NodeBox,
    among: readonly number[],
    axis: Axis,
  ): number | null => {
    let best: number | null = null;
    let bestEdge = -Infinity;
    for (const x of among) {
      const b = side.nodes[x]!.box;
      const ok =
        axis === "x"
          ? sameLine(b, own) && b.x + b.w <= own.x + 1
          : b.y + b.h <= own.y + 1 &&
            Math.min(b.x + b.w, own.x + own.w) - Math.max(b.x, own.x) > 0;
      const edge = axis === "x" ? b.x + b.w : b.y + b.h;
      if (ok && edge > bestEdge) [best, bestEdge] = [x, edge];
    }
    return best;
  };
  const siblingsA = siblings.map((x) => M.pairOf.get(x)!);
  const out: string[] = [];
  // Moved: outside the longest run of what the container holds that keeps
  // its reading order on both sides — a swap is said here, once, never as gaps.
  if (movedIn(M, A, sm, sa, held).has(m))
    out.push(`order moved in ${partName(M.nodes[sm]!, A.nodes[sa]!)}`);
  for (const axis of ["x", "y"] as const) {
    const size = SIZE[axis];
    const prev = before(M, bm, siblings, axis);
    const prevA = before(A, ba, siblingsA, axis);
    // Another element before it on one side (the order differs — said
    // above — or a line wraps elsewhere): no gap to compare on this axis.
    if ((prev === null ? null : M.pairOf.get(prev)!) !== prevA) continue;
    let dm: number;
    let da: number;
    let from: string;
    if (prev !== null) {
      const pm = M.nodes[prev]!.box;
      const pa = A.nodes[M.pairOf.get(prev)!]!.box;
      // After an element whose own size differs on this axis (said on its
      // own verdict), the gap is a difference only when the pitch (start to
      // start) differs too: content narrower than a fixed cell moves the gap
      // and keeps the pitch; a flow row keeps the gap and moves the pitch.
      const resized = Math.abs(pa[size] - pm[size]) > geo;
      if (
        leftoverBetween(M, sm, axis, pm[axis] + pm[size], bm[axis], bm) ||
        leftoverBetween(A, sa, axis, pa[axis] + pa[size], ba[axis], ba)
      )
        continue;
      if (
        resized &&
        Math.abs(ba[axis] - pa[axis] - (bm[axis] - pm[axis])) <= geo
      )
        continue;
      dm = bm[axis] - (pm[axis] + pm[size]);
      da = ba[axis] - (pa[axis] + pa[size]);
      from = `after ${partName(M.nodes[prev]!, A.nodes[M.pairOf.get(prev)!]!)}`;
    } else {
      const start = contentStart(M, A, sm, sa, held, axis);
      if (start === null) continue;
      dm = bm[axis] - M.nodes[sm]!.box[axis] - start.m;
      da = ba[axis] - A.nodes[sa]!.box[axis] - start.a;
      from = `from the ${axis === "x" ? "left" : "top"} of ${partName(M.nodes[sm]!, A.nodes[sa]!)}'s content`;
    }
    if (Math.abs(da - dm) > geo)
      out.push(
        `${axis === "x" ? "across" : "down"} ${fmtNum(Math.round(dm * 10) / 10)} → ${fmtNum(Math.round(da * 10) / 10)} ${from}`,
      );
  }
  return out;
}

/**
 * A container's own content inset that differs, on each axis: where what it
 * holds starts from its left and top edge. Said here once — never on each
 * element it moves — and not when its padding already says it.
 */
function contentInsetDiffs(
  M: SideIndex,
  A: SideIndex,
  m: number,
  a: number,
  geo: number,
  /** The left and top padding differences already reported (mock, app). */
  saidPadding: { x: [number, number] | null; y: [number, number] | null },
): string[] {
  const held = heldPairs(M, A, m, a);
  const out: string[] = [];
  for (const axis of ["x", "y"] as const) {
    const s = contentStart(M, A, m, a, held, axis);
    if (s === null || Math.abs(s.a - s.m) <= geo) continue;
    const pad = saidPadding[axis];
    if (pad && Math.abs(pad[1] - pad[0] - (s.a - s.m)) <= geo) continue;
    out.push(
      `content inset ${axis === "x" ? "left" : "top"} ${fmtNum(Math.round(s.m * 10) / 10)} → ${fmtNum(Math.round(s.a * 10) / 10)}`,
    );
  }
  return out;
}

/** What a reader calls a pair: its words or name on either side, else its glyph, else the mock's element. */
export function partName(m: TreeNode, a?: TreeNode): string {
  for (const n of a ? [m, a] : [m])
    for (const x of n.names)
      if (nameKey(x.text) !== null)
        return x.text.length > 28 ? `${x.text.slice(0, 27)}…` : x.text;
  if (m.glyph !== undefined) return `${m.el} ${m.glyph}`;
  return m.el;
}

// --- the roll-up -----------------------------------------------------------------

/** Pairs judged different for one cause: the same elements on both sides (by signature), the same aspects. */
export interface PartVerdict {
  name: string;
  how: How[];
  aspects: Aspect[];
  verdicts: PairVerdict[];
}

export interface AreaVerdict {
  area: string;
  pairs: number;
  different: PartVerdict[];
  missing: Leftover[];
  extra: Leftover[];
}

export function rollUp(arg: {
  verdicts: readonly PairVerdict[];
  result: MatchResult;
  mock: ElementTree;
  app: ElementTree;
}): AreaVerdict[] {
  const { verdicts, result: r, mock, app } = arg;
  const areas = [
    ...new Set([
      ...mock.areas.map((a) => a.name),
      ...verdicts.map((v) => v.area),
      ...r.missing.map((l) => l.area),
      ...r.extra.map((l) => l.area),
    ]),
  ];
  return areas
    .map((area) => {
      const here = verdicts.filter((v) => v.area === area);
      const parts = new Map<string, PartVerdict>();
      for (const v of here) {
        if (v.differences.length === 0) continue;
        const aspects = ASPECTS.filter((x) =>
          v.differences.some((d) => d.aspect === x),
        );
        const m = mock.nodes[v.mock]!;
        const a = app.nodes[v.app]!;
        const key = `${m.sig}|${a.sig}|${aspects.join(",")}`;
        const part = parts.get(key);
        if (part) {
          part.verdicts.push(v);
          if (!part.how.includes(v.how)) part.how.push(v.how);
        } else
          parts.set(key, {
            name: partName(m, a),
            how: [v.how],
            aspects,
            verdicts: [v],
          });
      }
      // One name for a collapsed part: its element when its members say different words.
      for (const p of parts.values())
        if (p.verdicts.length > 1) {
          const names = new Set(
            p.verdicts.map((v) =>
              partName(mock.nodes[v.mock]!, app.nodes[v.app]!),
            ),
          );
          if (names.size > 1) p.name = mock.nodes[p.verdicts[0]!.mock]!.el;
        }
      return {
        area,
        pairs: here.length,
        // In document order: a reader goes down the area as it is drawn.
        different: [...parts.values()].sort(
          (x, y) => x.verdicts[0]!.mock - y.verdicts[0]!.mock,
        ),
        missing: r.missing.filter((l) => l.area === area),
        extra: r.extra.filter((l) => l.area === area),
      };
    })
    .filter((a) => a.pairs + a.missing.length + a.extra.length > 0);
}

const partLabel = (p: PartVerdict): string =>
  `${p.name}${p.verdicts.length > 1 ? ` ×${p.verdicts.length}` : ""} [${p.how.join("/")}]`;

/** `bottom bar: different (Play [order]: shape, icon; …) · 2 extra` — the first `shown` parts. */
export function areaLine(a: AreaVerdict, shown = Infinity): string {
  const same =
    a.different.length === 0 && a.missing.length === 0 && a.extra.length === 0;
  const parts = a.different
    .slice(0, shown)
    .map((p) => `${partLabel(p)}: ${p.aspects.join(", ")}`);
  if (a.different.length > shown)
    parts.push(`… +${a.different.length - shown} more`);
  const left = [
    ...(a.missing.length > 0 ? [`${a.missing.length} missing`] : []),
    ...(a.extra.length > 0 ? [`${a.extra.length} extra`] : []),
  ];
  return `${a.area}: ${same ? "same" : "different"}${parts.length > 0 ? ` (${parts.join("; ")})` : ""} — ${a.pairs} pair(s), ${a.pairs - a.different.reduce((n, p) => n + p.verdicts.length, 0)} same${left.length > 0 ? ` · ${left.join(" · ")}` : ""}`;
}

/**
 * The verdict block: per area its roll-up line, then each differing part with
 * its differences (the first instance's values) and its crops; `full` lists
 * the same pairs too, for the file.
 */
export function verdictText(arg: {
  areas: readonly AreaVerdict[];
  mock: ElementTree;
  app: ElementTree;
  crops?: ReadonlyMap<PairVerdict, string>;
  /** Every verdict, so `full` lists the pairs judged the same too. */
  same?: readonly PairVerdict[];
  shown?: number;
  full?: boolean;
  files?: string;
}): string {
  const { areas, mock, app } = arg;
  const shown = arg.shown ?? Infinity;
  const all = areas.flatMap((a) => a.different);
  const pairs = areas.reduce((n, a) => n + a.pairs, 0);
  const diffPairs = all.reduce((n, p) => n + p.verdicts.length, 0);
  const out = [
    `pair verdicts (mock → app, how each pair was made in [ ]${arg.files ? `; ${arg.files}` : ""}):`,
    `  ${pairs} pair(s): ${pairs - diffPairs} same, ${diffPairs} different in ${all.length} part(s)`,
  ];
  if (
    areas.some((a) => a.different.some((p) => p.verdicts.some((v) => v.unread)))
  )
    out.push(
      "  (some looks were not read: shape, colour, spacing inside and type unjudged for those)",
    );
  for (const a of areas) {
    out.push(`  ${areaLine(a, shown)}`);
    for (const p of a.different.slice(0, shown)) {
      const v = p.verdicts[0]!;
      out.push(
        `    ✗ ${partLabel(p)}  ${nodeText(mock.nodes[v.mock]!)}  ↔  ${nodeText(app.nodes[v.app]!)}${v.group ? `  (group ×${v.group.mock} ↔ ×${v.group.app})` : ""}`,
      );
      for (const d of v.differences)
        out.push(`        ${d.aspect.padEnd(8)} ${d.what}`);
      const crop = arg.crops?.get(v);
      if (crop)
        out.push(
          `        crop     ${crop}${p.verdicts.length > 1 ? ` (+${p.verdicts.length - 1} more in the file)` : ""}`,
        );
      if (arg.full)
        for (const w of p.verdicts.slice(1)) {
          out.push(
            `      also ${nodeText(mock.nodes[w.mock]!)}  ↔  ${nodeText(app.nodes[w.app]!)}`,
          );
          for (const d of w.differences)
            out.push(`        ${d.aspect.padEnd(8)} ${d.what}`);
          const c = arg.crops?.get(w);
          if (c) out.push(`        crop     ${c}`);
        }
    }
    if (arg.full && arg.same)
      for (const v of arg.same.filter(
        (x) => x.area === a.area && x.differences.length === 0,
      )) {
        const c = arg.crops?.get(v);
        out.push(
          `    = ${partName(mock.nodes[v.mock]!, app.nodes[v.app]!)} [${v.how}]  ${nodeText(mock.nodes[v.mock]!)}  ↔  ${nodeText(app.nodes[v.app]!)}${v.unread ? "  (look unread)" : ""}${c ? `  crop ${c}` : ""}`,
        );
      }
  }
  return out.join("\n");
}

/** The roll-up as the run's closing summary: one line per area. */
export function rollUpLines(
  areas: readonly AreaVerdict[],
  shown = 6,
): string[] {
  return areas.map((a) => areaLine(a, shown));
}
