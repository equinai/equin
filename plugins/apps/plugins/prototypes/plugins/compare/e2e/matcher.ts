// Pairs the mock's elements with the app's, so each area of the view is
// compared with its counterpart — or named as missing (the mock draws it, the
// app does not) or extra (the app draws it, the mock does not). A pure
// function over two element trees (./tree.ts), so it is tested on trees
// dumped from saved builds.
//
// The rules, most reliable first; each pair records which made it:
//
//   pin       a mapping entry or a `match` correction names both elements;
//   region    the same layout area on both sides (sidebar, top strip, main,
//             bottom bar, a floating panel — ./areas.ts), by its edges;
//   text      the same words (a heading, a nav row, a pill "≡ Queue" and a
//             button whose words are "Queue");
//   name      the same name where one side names it by aria-label, title or
//             alt (the mock's "≡ Queue" pill and the app's icon button
//             labelled "Queue");
//   group     repeated siblings (rows ×38, rows ×27): the groups pair, and
//             a representative of each is compared — the rest are the
//             same part with other content, and a member drawing something
//             no compared one does is compared too (`also`);
//   order     inside a paired container, between elements already paired,
//             the elements left pair in order when they play the same role
//             (the mock's Play disc between Previous and Next meets the
//             app's Play icon button between its own);
//   contents  a container whose paired elements all sit in one container on
//             the other side pairs with it (a card the app draws as a bare
//             wrapper around the same title and buttons).
//
// What is left is reported, never guessed: missing or extra, the topmost
// element of each unpaired subtree, repeated siblings counted together.
// Pairs made by position alone ("order") need the same role on both sides;
// otherwise the two stay unpaired, each reported.
//
// Each rule pairs only inside a pair already made (the scope): a node pairs
// with a node under its nearest paired ancestor's counterpart, and — when
// both sides have that area — in the same area. Words repeated within a
// scope (a tag name on every row) pair only when both sides repeat them
// equally, in order.

import type { ElementTree, NodeRole, TreeNode } from "./tree";
import { lookKeys } from "./compared";
import { colorDistance } from "./values";

export type How =
  "root" | "pin" | "region" | "text" | "name" | "group" | "order" | "contents";

export const HOWS: readonly How[] = [
  "pin",
  "region",
  "text",
  "name",
  "group",
  "order",
  "contents",
];

/** A pin (`split: false`) pairs two nodes; a split keeps a mock node from pairing with that app node (null: with any). */
export interface Correction {
  mock: number;
  app: number | null;
  split: boolean;
}

export interface Pair {
  mock: number;
  app: number;
  how: How;
  /** The mock node's area. */
  area: string;
}

/** Two repeated groups paired: every member, the first pair their representative. */
export interface GroupPair {
  mock: number[];
  app: number[];
  rep: { mock: number; app: number };
  /** Further members compared, each for a look no compared one has (`compareEveryLook`). */
  also: { mock: number; app: number }[];
  area: string;
  /**
   * Its members are labels, not content: every member of one side pairs by
   * its words (a nav list, a tag list), so a member the other side does not
   * say is an item of its own — reported missing or extra, never folded in
   * as the same part with other content.
   */
  labels?: true;
}

export interface Leftover {
  /** The topmost unpaired node. */
  id: number;
  /** Instances: unpaired repeated siblings are one leftover. */
  ids: number[];
  area: string;
  /** Unpaired nodes inside it, folded into it. */
  holds: number;
  /** A decision on this side covers it (its selector). */
  decided?: string;
}

/** A leftover icon or words whose counterpart draws them itself (the mock's own `▶` in its Play button, the app's svg inside its button). */
export interface Absorbed {
  side: "mock" | "app";
  id: number;
  /** The paired node on the other side drawing it itself; for a `surface`, its own side's paired node. */
  by: number;
  /** A wrapper on its paired ancestor's own box, read as that ancestor's surface. */
  surface?: true;
}

export interface MatchResult {
  pairs: Pair[];
  groups: GroupPair[];
  missing: Leftover[];
  extra: Leftover[];
  absorbed: Absorbed[];
  /** Pins naming a node already paired otherwise, or the same node twice: the first wins. */
  conflicts: string[];
}

// --- the trees, indexed ------------------------------------------------------

interface Side {
  tree: ElementTree;
  nodes: readonly TreeNode[];
  kids: number[][];
  depth: number[];
  area: string[];
  areaNames: Set<string>;
  /** Repeated sibling groups (same parent, same sig, 3 or more): their members. */
  groups: number[][];
  groupOf: Map<number, number>;
  /** Each node's drawn extent: its box joined with every descendant's (a scrolled list's full length). */
  extent: NodeBoxLike[];
}

type NodeBoxLike = { x: number; y: number; w: number; h: number };

const MIN_GROUP = 3;
/** How much closer in fill (ΔE) an inner box must be than the outer one to take its pair. */
const NESTED_MARGIN_DE = 3;

function indexSide(tree: ElementTree): Side {
  const nodes = tree.nodes;
  nodes.forEach((n, i) => {
    if (n.id !== i) throw new Error(`element tree: node ${i} has id ${n.id}`);
    if (n.parent !== null && n.parent >= i)
      throw new Error(
        `element tree: node ${i}'s parent ${n.parent} is not before it`,
      );
  });
  const kids: number[][] = nodes.map(() => []);
  const depth: number[] = nodes.map(() => 0);
  for (const n of nodes) {
    if (n.parent === null) continue;
    kids[n.parent]!.push(n.id);
    depth[n.id] = depth[n.parent]! + 1;
  }
  // Areas are assigned once the regions are paired (matchTrees).
  const area: string[] = nodes.map(() => "page");
  const groups: number[][] = [];
  const groupOf = new Map<number, number>();
  for (const ks of kids) {
    const bySig = new Map<string, number[]>();
    for (const k of ks) {
      const sig = nodes[k]!.sig;
      bySig.set(sig, [...(bySig.get(sig) ?? []), k]);
    }
    for (const members of bySig.values()) {
      if (members.length < MIN_GROUP) continue;
      for (const m of members) groupOf.set(m, groups.length);
      groups.push(members);
    }
  }
  const extent: NodeBoxLike[] = nodes.map((n) => ({ ...n.box }));
  for (let i = nodes.length - 1; i > 0; i--) {
    const p = nodes[i]!.parent!;
    const a = extent[p]!;
    const b = extent[i]!;
    const x = Math.min(a.x, b.x);
    const y = Math.min(a.y, b.y);
    extent[p] = {
      x,
      y,
      w: Math.max(a.x + a.w, b.x + b.w) - x,
      h: Math.max(a.y + a.h, b.y + b.h) - y,
    };
  }
  return {
    extent,
    tree,
    nodes,
    kids,
    depth,
    area,
    areaNames: new Set(tree.areas.map((a) => a.name)),
    groups,
    groupOf,
  };
}

const INTERACTIVE = new Set<NodeRole>([
  "button",
  "link",
  "textbox",
  "select",
  "checkbox",
  "radio",
  "switch",
  "tab",
  "slider",
  "menuitem",
]);

/** Words folded for comparison: accents and case dropped, every run of symbols one space. */
function foldWords(text: string): string {
  return text
    .normalize("NFKD")
    .replace(/\p{M}/gu, "")
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim();
}

/** A name as matched: case and accents folded, symbols dropped; null when nothing is left to match on (symbols, a number alone). */
export function nameKey(text: string): string | null {
  const k = foldWords(text);
  if (k.length < 2 || !/\p{L}/u.test(k)) return null;
  return k;
}

/** How much two boxes overlap: their intersection over their union. */
function iou(
  p: { x: number; y: number; w: number; h: number },
  q: { x: number; y: number; w: number; h: number },
): number {
  const w = Math.max(0, Math.min(p.x + p.w, q.x + q.w) - Math.max(p.x, q.x));
  const h = Math.max(0, Math.min(p.y + p.h, q.y + q.h) - Math.max(p.y, q.y));
  const inter = w * h;
  const union = p.w * p.h + q.w * q.h - inter;
  return union <= 0 ? 0 : inter / union;
}

/** A region pairs with a box that covers at least this share of it, and it of the box. */
const REGION_IOU = 0.6;
/** A wrapper this close to its paired ancestor's box is that ancestor's surface. */
const SAME_BOX_IOU = 0.9;
/**
 * How far apart, as a share of their containers' drawn extents, two elements
 * paired by order alone may sit: across (a chip at a toolbar's left and one
 * at its middle are different chips) and down (looser — a list runs to its
 * own length on each side).
 */
const ORDER_NEAR_X = 0.15;
const ORDER_NEAR_Y = 0.5;
/** …and be of about the same size: a "Show more" button is not a full-width group header (shapeCost: e² ≈ 7× in width and height together). */
const ORDER_SHAPE = 2;

/**
 * The outermost node drawing an area's box: the side's own area element when
 * it has one, else the node overlapping the box most (the app's sidebar is an
 * absolute panel its layout never tiles, so its areas say only `page`).
 */
function regionNode(
  side: Side,
  box: { x: number; y: number; w: number; h: number },
): number | null {
  let best: { id: number; score: number } | null = null;
  for (const n of side.nodes) {
    if (n.parent === null) continue;
    const score = iou(n.box, box);
    // Outermost first: a wrapper on the very same box wins over its child.
    if (score >= REGION_IOU && (best === null || score > best.score + 0.01))
      best = { id: n.id, score };
  }
  return best?.id ?? null;
}

/** A folded member of a repeated group, as `compareEveryLook` weighs it. */
interface FoldedMember {
  id: number;
  fresh: number;
  all: number;
  roles: string;
  words: ReadonlySet<string>;
}

// --- the matcher -------------------------------------------------------------

export function matchTrees(arg: {
  mock: ElementTree;
  app: ElementTree;
  corrections?: readonly Correction[];
}): MatchResult {
  const M = indexSide(arg.mock);
  const A = indexSide(arg.app);
  if (M.nodes.length === 0 || A.nodes.length === 0)
    throw new Error("element tree: a side has no root");
  const m2a = new Map<number, number>();
  const a2m = new Map<number, number>();
  const pairs: Pair[] = [];
  const conflicts: string[] = [];
  const coveredM = new Set<number>();
  const coveredA = new Set<number>();
  const groupPairs: GroupPair[] = [];
  const pairedGroupsM = new Set<number>();
  const pairedGroupsA = new Set<number>();
  /** Members of a label group no word paired: they and their insides are never paired by position alone. */
  const distinctM = new Set<number>();
  const distinctA = new Set<number>();
  const howOfM = new Map<number, How>();
  /** Whether a label group's paired members pair by their words (else by name). */
  const labelsByWords = new Map<GroupPair, boolean>();
  const splits = (arg.corrections ?? []).filter((c) => c.split);
  const forbidden = (m: number, a: number): boolean =>
    splits.some((s) => s.mock === m && (s.app === null || s.app === a));
  const keptApart = (m: number): boolean =>
    splits.some((s) => s.mock === m && s.app === null);

  /** The areas paired as regions: only these constrain a pair. */
  const regions = new Map<string, { mock: number; app: number }>();
  const sameArea = (m: number, a: number): boolean => {
    const am = M.area[m]!;
    const aa = A.area[a]!;
    return am === aa || !regions.has(am) || !regions.has(aa);
  };
  const free = (m: number, a: number): boolean =>
    !m2a.has(m) &&
    !a2m.has(a) &&
    !coveredM.has(m) &&
    !coveredA.has(a) &&
    !forbidden(m, a);
  const pair = (m: number, a: number, how: How): void => {
    m2a.set(m, a);
    a2m.set(a, m);
    pairs.push({ mock: m, app: a, how, area: M.area[m]! });
    howOfM.set(m, how);
    queue.push([m, a]);
  };

  /** The nearest paired proper ancestor (the root is always paired). */
  const scopeOf = (
    side: Side,
    paired: Map<number, number>,
    id: number,
  ): number => {
    for (let p = side.nodes[id]!.parent; p !== null; p = side.nodes[p]!.parent)
      if (paired.has(p)) return p;
    return 0;
  };
  const isUnder = (side: Side, id: number, anc: number): boolean => {
    for (let p: number | null = id; p !== null; p = side.nodes[p]!.parent)
      if (p === anc) return true;
    return false;
  };
  /** Nodes of `side` under `root` (not itself) whose nearest paired ancestor is `root`, in document order. */
  const inScope = (
    side: Side,
    paired: Map<number, number>,
    covered: Set<number>,
    root: number,
  ): number[] => {
    const out: number[] = [];
    const walk = (id: number): void => {
      for (const k of side.kids[id]!) {
        if (covered.has(k) || paired.has(k)) continue;
        out.push(k);
        walk(k);
      }
    };
    walk(root);
    return out;
  };

  const queue: [number, number][] = [];
  pair(0, 0, "root");

  // 1. Pins.
  for (const c of arg.corrections ?? []) {
    if (!M.nodes[c.mock] || (c.app !== null && !A.nodes[c.app]))
      throw new Error(
        `correction names node ${c.mock} ↔ ${c.app}, outside the trees`,
      );
    if (c.split || c.app === null) continue;
    if (forbidden(c.mock, c.app)) {
      conflicts.push(
        `pin ${M.nodes[c.mock]!.el} ↔ ${A.nodes[c.app]!.el}: a split keeps them apart`,
      );
      continue;
    }
    if (m2a.has(c.mock) || a2m.has(c.app)) {
      const was = m2a.get(c.mock);
      if (was !== c.app)
        conflicts.push(
          `pin ${M.nodes[c.mock]!.el} ↔ ${A.nodes[c.app]!.el}: ${was !== undefined ? `the mock element is pinned to ${A.nodes[was]!.el} already` : `the app element is pinned to ${M.nodes[a2m.get(c.app)!]!.el} already`}`,
        );
      continue;
    }
    pair(c.mock, c.app, "pin");
  }

  // 2. Regions: each of the mock's layout areas, and the app node on the
  // same edges covering the same box. An app node's area is then the region
  // it sits in — the app's own layout need not tile its box for it.
  // Each node's area is the region it sits in (its own box may scroll
  // out of the area's: a shelf's tiles past its right edge).
  A.area.fill("page");
  M.area.fill("page");
  for (const a of M.tree.areas) {
    if (a.name === "page") continue;
    const box = { x: a.x, y: a.y, w: a.width, h: a.height };
    const m = regionNode(M, box);
    const y = regionNode(A, box);
    if (m === null || y === null || !free(m, y)) continue;
    pair(m, y, "region");
    regions.set(a.name, { mock: m, app: y });
  }
  for (const [side, key] of [
    [A, "app"],
    [M, "mock"],
  ] as const) {
    const roots = new Set([...regions.values()].map((r) => r[key]));
    for (const [name, r] of regions) {
      const stack = [r[key]];
      while (stack.length > 0) {
        const id = stack.pop()!;
        side.area[id] = name;
        for (const k of side.kids[id]!) if (!roots.has(k)) stack.push(k);
      }
    }
  }

  // 3–5 per scope, then containers by contents, until nothing pairs.
  const looksM = lookKeys(M.nodes);
  const looksA = lookKeys(A.nodes);
  do {
    for (;;) {
      while (queue.length > 0) {
        const [sm, sa] = queue.shift()!;
        byName(sm, sa);
        byGroup(sm, sa);
        byOrder(sm, sa);
      }
      if (!byContents()) break;
    }
    foldSiblingGroups(M, m2a, coveredM, pairedGroupsM, "mock");
    foldSiblingGroups(A, a2m, coveredA, pairedGroupsA, "app");
  } while (compareEveryLook());
  pairNestedBoxes();

  /**
   * One more member of a repeated group to compare: a folded member drawing
   * something — an artist line, a chip, an avatar — of a place and look that
   * no element left standing has, so that nothing looked at it. It pairs with
   * the other side's folded member of about the same size, holding no pair
   * made elsewhere, that is most surely the same thing: the one saying the
   * same words (the same song), else holding the same kinds of element, else
   * drawing the most such looks too, else the most looks at all (the fullest
   * row: a song without an artist says nothing of how the app draws one).
   * What it then holds pairs by the same rules, or is reported missing or
   * extra. False when no look is left, or no
   * group has a member left on both sides to show it (./compared.ts then
   * names it unmeasured). Each call unfolds a look for good, so it ends.
   */
  function compareEveryLook(): boolean {
    const unseen = (
      looks: readonly (string | null)[],
      covered: Set<number>,
    ): Set<string> => {
      const seen = new Set<string>();
      const all = new Set<string>();
      looks.forEach((k, id) => {
        if (k !== null) (covered.has(id) ? all : seen).add(k);
      });
      return new Set([...all].filter((k) => !seen.has(k)));
    };
    const newM = unseen(looksM, coveredM);
    const newA = unseen(looksA, coveredA);
    if (newM.size + newA.size === 0) return false;
    /**
     * A group's folded members, each with the looks it draws (the unseen
     * ones, and all), the kinds of element it holds, and the words only it
     * says among them ("youtube", said by every row, tells none apart).
     */
    const folded = (
      side: Side,
      paired: Map<number, number>,
      covered: Set<number>,
      looks: readonly (string | null)[],
      fresh: ReadonlySet<string>,
      members: readonly number[],
    ): FoldedMember[] => {
      const saidBy = new Map<string, number>();
      const out = members
        .filter((id) => covered.has(id) && !paired.has(id))
        .map((id) => {
          const has = new Set<string>();
          const roles = new Set<string>();
          const words = new Set<string>();
          const stack = [id];
          while (stack.length > 0) {
            const k = stack.pop()!;
            const n = side.nodes[k]!;
            if (looks[k] !== null) has.add(looks[k]!);
            if (n.role !== "group") roles.add(n.role);
            for (const x of n.names) {
              const key = x.from === "words" ? nameKey(x.text) : null;
              if (key !== null) words.add(key);
            }
            stack.push(...side.kids[k]!);
          }
          for (const w of words) saidBy.set(w, (saidBy.get(w) ?? 0) + 1);
          return {
            id,
            fresh: [...has].filter((k) => fresh.has(k)).length,
            all: has.size,
            roles: [...roles].sort().join(" "),
            words,
          };
        });
      return out.map((x) => ({
        ...x,
        words: new Set([...x.words].filter((w) => saidBy.get(w) === 1)),
      }));
    };
    let next = null as {
      gp: GroupPair;
      m: number;
      a: number;
      rank: number[];
    } | null;
    /** Whether `x` outranks `y`: the first place they differ decides. */
    const above = (x: readonly number[], y: readonly number[]): boolean => {
      const i = x.findIndex((v, k) => v !== y[k]);
      return i >= 0 && x[i]! > y[i]!;
    };
    for (const gp of groupPairs) {
      const ms = folded(M, m2a, coveredM, looksM, newM, gp.mock);
      const as = folded(A, a2m, coveredA, looksA, newA, gp.app);
      for (const m of ms)
        for (const a of as) {
          const fresh = m.fresh + a.fresh;
          if (fresh === 0) continue;
          let shared = 0;
          for (const w of m.words) if (a.words.has(w)) shared++;
          const rank = [
            shared,
            m.roles === a.roles ? 1 : 0,
            fresh,
            m.all + a.all,
          ];
          if (next !== null && !above(rank, next.rank)) continue;
          // A folded group and an open one, a row and a whole section drawn
          // by the same wrapper, are not the same part with other content;
          // and what either holds paired already must sit in the other.
          if (
            shapeCost(M.nodes[m.id]!.box, A.nodes[a.id]!.box) > ORDER_SHAPE ||
            forbidden(m.id, a.id) ||
            pairedUnder(M, m2a, m.id).some(
              (x) => !isUnder(A, m2a.get(x)!, a.id),
            ) ||
            pairedUnder(A, a2m, a.id).some(
              (y) => !isUnder(M, a2m.get(y)!, m.id),
            )
          )
            continue;
          next = { gp, m: m.id, a: a.id, rank };
        }
    }
    if (next === null) return false;
    unfold(M, m2a, coveredM, next.m);
    unfold(A, a2m, coveredA, next.a);
    next.gp.also.push({ mock: next.m, app: next.a });
    pair(next.m, next.a, "group");
    return true;
  }

  /** The paired nodes inside `id`. */
  function pairedUnder(
    side: Side,
    paired: Map<number, number>,
    id: number,
  ): number[] {
    const out: number[] = [];
    const stack = [...side.kids[id]!];
    while (stack.length > 0) {
      const k = stack.pop()!;
      if (paired.has(k)) out.push(k);
      stack.push(...side.kids[k]!);
    }
    return out;
  }

  /** Undoes {@link coverGroup}: like it, stops at what is paired, whose insides are settled already. */
  function unfold(
    side: Side,
    paired: Map<number, number>,
    covered: Set<number>,
    root: number,
  ): void {
    const stack = [root];
    while (stack.length > 0) {
      const id = stack.pop()!;
      covered.delete(id);
      stack.push(...side.kids[id]!.filter((k) => !paired.has(k)));
    }
  }

  /**
   * One box on one side, two nested on the other (a bar the mock draws as
   * its fill alone, the app as a track holding a fill): the pair by order or
   * contents took the outer one. Of the nested boxes — each the single
   * drawn child of the one before, saying no words — the one painted
   * closest to the lone box pairs (fill ΔE; with no fill on either, the
   * outer one stays): the track is then what the app draws more, extra.
   */
  function pairNestedBoxes(): void {
    const chain = (
      side: Side,
      paired: Map<number, number>,
      covered: Set<number>,
      id: number,
    ): number[] => {
      const out = [id];
      const role = side.nodes[id]!.role;
      if (role !== "box") return out;
      for (let cur = id; ;) {
        const ks = side.kids[cur]!.filter((k) => !covered.has(k));
        if (ks.length !== 1) return out;
        const k = ks[0]!;
        const n = side.nodes[k]!;
        if (paired.has(k) || n.role !== role) return out;
        if (n.names.some((x) => x.from === "words")) return out;
        out.push(k);
        cur = k;
      }
    };
    /** How far two boxes' paint is: the same when neither fills, ΔE when both do. */
    const fillGap = (x: TreeNode, y: TreeNode): number => {
      const fx = x.look?.fill ?? null;
      const fy = y.look?.fill ?? null;
      if (fx === null && fy === null) return 0;
      if (fx === null || fy === null) return 1000;
      return colorDistance(fx, fy) ?? 1000;
    };
    /** `inner` lies inside `outer` and shares its height or its width (a fill in its track). */
    const subBox = (inner: TreeNode["box"], outer: TreeNode["box"]): boolean =>
      inner.x >= outer.x - 1 &&
      inner.y >= outer.y - 1 &&
      inner.x + inner.w <= outer.x + outer.w + 1 &&
      inner.y + inner.h <= outer.y + outer.h + 1 &&
      (Math.abs(inner.h - outer.h) <= 1 || Math.abs(inner.w - outer.w) <= 1);
    for (const p of pairs) {
      if (p.how !== "order" && p.how !== "contents") continue;
      const cm = chain(M, m2a, coveredM, p.mock);
      const ca = chain(A, a2m, coveredA, p.app);
      if (cm.length > 1 === ca.length > 1) continue;
      const [lone, many, loneSide, manySide] =
        cm.length > 1
          ? ([p.app, cm, A, M] as const)
          : ([p.mock, ca, M, A] as const);
      if (loneSide.nodes[lone]!.role !== "box") continue;
      let best = many[0]!;
      let bestGap = fillGap(loneSide.nodes[lone]!, manySide.nodes[best]!);
      for (let i = 1; i < many.length; i++) {
        const c = many[i]!;
        if (!subBox(manySide.nodes[c]!.box, manySide.nodes[many[i - 1]!]!.box))
          break;
        const g = fillGap(loneSide.nodes[lone]!, manySide.nodes[c]!);
        const ok = manySide === A ? !forbidden(lone, c) : !forbidden(c, lone);
        // Clearly closer, past what tells two colours apart at all.
        if (ok && g + NESTED_MARGIN_DE < bestGap) [best, bestGap] = [c, g];
      }
      if (best === many[0]) continue;
      const was = manySide === A ? p.app : p.mock;
      if (manySide === A) {
        a2m.delete(p.app);
        p.app = best;
        a2m.set(best, p.mock);
        m2a.set(p.mock, best);
      } else {
        m2a.delete(p.mock);
        p.mock = best;
        m2a.set(best, p.app);
        a2m.set(p.app, best);
        if (howOfM.has(was)) {
          howOfM.set(best, howOfM.get(was)!);
          howOfM.delete(was);
        }
      }
      // A group whose representative or member moved follows it.
      const key = manySide === A ? "app" : "mock";
      for (const g of groupPairs) {
        if (g.rep[key] === was) g.rep = { ...g.rep, [key]: best };
        g.also = g.also.map((x) =>
          x[key] === was ? { ...x, [key]: best } : x,
        );
        g[key] = g[key].map((id) => (id === was ? best : id));
      }
    }
  }

  /**
   * A repeated group split over several containers (a heat map's rows, each
   * holding its own cells) is one part: an unpaired group of the same
   * signature as a paired one, under its paired ancestor (not the root), joins it —
   * the same part with other content, neither missing nor extra.
   */
  function foldSiblingGroups(
    side: Side,
    paired: Map<number, number>,
    covered: Set<number>,
    pairedGroups: Set<number>,
    name: "mock" | "app",
  ): void {
    for (let gi = 0; gi < side.groups.length; gi++) {
      if (pairedGroups.has(gi)) continue;
      // A member paired by its own words (a row's label) stays paired.
      const members = side.groups[gi]!.filter((id) => !paired.has(id));
      if (members.length === 0 || members.some((id) => covered.has(id)))
        continue;
      const sig = side.nodes[members[0]!]!.sig;
      const scope = scopeOf(side, paired, members[0]!);
      const candidates = groupPairs.filter((g) => {
        const rep = name === "mock" ? g.rep.mock : g.rep.app;
        // Its rows may be paired themselves (the first row by contents):
        // the group's own scope holds the paired group's.
        return (
          side.nodes[rep]!.sig === sig &&
          scope !== 0 &&
          isUnder(side, scopeOf(side, paired, rep), scope)
        );
      });
      // Several paired groups of that signature (a row's label and its cells
      // drawn as the same button): each member votes for the one whose
      // representative is closest in size; the most votes take the group.
      const votes = new Map<GroupPair, number>();
      for (const id of members) {
        let best: GroupPair | undefined;
        let bestCost = Infinity;
        for (const g of candidates) {
          const rep = name === "mock" ? g.rep.mock : g.rep.app;
          const cost = shapeCost(side.nodes[id]!.box, side.nodes[rep]!.box);
          if (cost < bestCost) [best, bestCost] = [g, cost];
        }
        if (best) votes.set(best, (votes.get(best) ?? 0) + 1);
      }
      const gp = [...votes].sort((p, q) => q[1] - p[1])[0]?.[0];
      if (gp === undefined) continue;
      pairedGroups.add(gi);
      // Labels: a named member no word paired is an item of its own, left
      // uncovered to be reported, unless a member compared later pairs it;
      // the rest join the group as its content.
      if (gp.labels) {
        const [, rest] = splitWorded(side, members, labelsByWords.get(gp)!);
        if (name === "mock") gp.mock = [...gp.mock, ...rest];
        else gp.app = [...gp.app, ...rest];
        coverGroup(side, covered, paired, rest, -1);
        continue;
      }
      if (name === "mock") gp.mock = [...gp.mock, ...members];
      else gp.app = [...gp.app, ...members];
      coverGroup(side, covered, paired, members, -1);
    }
  }

  /**
   * A label group's unpaired members: those named the way its paired members
   * are — by words when they pair by their words (a nav row "Most played"),
   * by any name when they pair by name (an icon-only "Settings" among
   * icon-only rows) — are items of their own; the rest (a heat map's cells,
   * named only by an aria-label, sharing the row labels' element) are its
   * content.
   */
  function splitWorded(
    side: Side,
    ids: number[],
    byWords: boolean,
  ): [number[], number[]] {
    const worded = (id: number): boolean =>
      side.nodes[id]!.names.some(
        (x) => (!byWords || x.from === "words") && nameKey(x.text) !== null,
      );
    return [ids.filter(worded), ids.filter((id) => !worded(id))];
  }

  function markDistinct(_side: Side, set: Set<number>, ids: number[]): void {
    for (const id of ids) set.add(id);
  }

  /** Inside a label group's member no word paired (itself included, while it stays unpaired). */
  function inDistinct(
    side: Side,
    paired: Map<number, number>,
    roots: Set<number>,
    id: number,
  ): boolean {
    for (let p: number | null = id; p !== null; p = side.nodes[p]!.parent) {
      if (roots.has(p)) return !paired.has(p);
      if (paired.has(p) && p !== id) return false;
    }
    return false;
  }

  /** Every member of one side's group pairs by its words (text or name). */
  function isLabelGroup(gi: number, gj: number): boolean {
    const byWords = (h: How | undefined): boolean =>
      h === "text" || h === "name";
    const mockAll = M.groups[gi]!.every((id) => byWords(howOfM.get(id)));
    const appAll = A.groups[gj]!.every((id) => {
      const m = a2m.get(id);
      return m !== undefined && byWords(howOfM.get(m));
    });
    return mockAll || appAll;
  }

  function byName(sm: number, sa: number): void {
    const cm = inScope(M, m2a, coveredM, sm);
    const ca = inScope(A, a2m, coveredA, sa);
    if (cm.length === 0 || ca.length === 0) return;
    type Carrier = { id: number; from: string };
    /**
     * Per key, its occurrences: the nodes carrying it, those nested on one
     * path (a button and the label inside it, a heading and its link) one
     * occurrence — which of them pairs is chosen against the other side.
     */
    const index = (side: Side, ids: number[]) => {
      const carriers = new Map<string, Carrier[]>();
      for (const id of ids) {
        const seen = new Set<string>();
        for (const n of side.nodes[id]!.names) {
          const k = nameKey(n.text);
          if (k === null || seen.has(k)) continue;
          seen.add(k);
          carriers.set(k, [...(carriers.get(k) ?? []), { id, from: n.from }]);
        }
      }
      const out = new Map<string, Carrier[][]>();
      for (const [k, cs] of carriers) {
        const chains: Carrier[][] = [];
        for (const c of cs) {
          const chain = chains.find((ch) => isUnder(side, c.id, ch[0]!.id));
          if (chain) chain.push(c);
          else chains.push([c]);
        }
        out.set(k, chains);
      }
      return out;
    };
    const im = index(M, cm);
    const ia = index(A, ca);
    /** The members of two occurrences that pair: free, in one area, the same role first, then the closest in size. */
    const pick = (xs: Carrier[], ys: Carrier[]): [Carrier, Carrier] | null => {
      let best: { x: Carrier; y: Carrier; cost: number } | null = null;
      for (const x of xs)
        for (const y of ys) {
          if (!free(x.id, y.id) || !sameArea(x.id, y.id)) continue;
          const cost =
            (M.nodes[x.id]!.role === A.nodes[y.id]!.role ? 0 : 10) +
            shapeCost(M.nodes[x.id]!.box, A.nodes[y.id]!.box);
          if (best === null || cost < best.cost) best = { x, y, cost };
        }
      return best === null ? null : [best.x, best.y];
    };
    // Unique words first: the surest pairs claim their nodes before a repeated key.
    const keys = [...im.keys()]
      .filter((k) => ia.has(k))
      .sort((x, y) => im.get(x)!.length - im.get(y)!.length);
    for (const k of keys) {
      const xs = im.get(k)!;
      const ys = ia.get(k)!;
      if (xs.length !== ys.length) continue;
      // Repeated equally on both sides: paired in order, roles alike.
      if (
        xs.length > 1 &&
        xs.some(
          (x, i) => M.nodes[x[0]!.id]!.role !== A.nodes[ys[i]![0]!.id]!.role,
        )
      )
        continue;
      xs.forEach((x, i) => {
        const p = pick(x, ys[i]!);
        if (p === null) return;
        const [a, b] = p;
        pair(
          a.id,
          b.id,
          a.from === "words" && b.from === "words" ? "text" : "name",
        );
      });
    }
  }

  function groupsInScope(
    side: Side,
    paired: Map<number, number>,
    done: Set<number>,
    scope: number,
  ): number[] {
    const out: number[] = [];
    side.groups.forEach((members, gi) => {
      if (done.has(gi)) return;
      const parent = side.nodes[members[0]!]!.parent!;
      const s = paired.has(parent) ? parent : scopeOf(side, paired, parent);
      if (s === scope) out.push(gi);
    });
    return out;
  }

  function coverGroup(
    side: Side,
    covered: Set<number>,
    paired: Map<number, number>,
    members: number[],
    rep: number,
  ): void {
    for (const m of members) {
      if (m === rep || paired.has(m)) continue;
      // A mock element split from everything stays out, to be reported.
      if (side === M && keptApart(m)) continue;
      const stack = [m];
      while (stack.length > 0) {
        const id = stack.pop()!;
        if (paired.has(id)) continue;
        covered.add(id);
        stack.push(...side.kids[id]!);
      }
    }
  }

  function byGroup(sm: number, sa: number): void {
    const gm = groupsInScope(M, m2a, pairedGroupsM, sm);
    const ga = groupsInScope(A, a2m, pairedGroupsA, sa);
    if (gm.length === 0 || ga.length === 0) return;
    const takeA = new Set<number>();
    const link = (
      gi: number,
      gj: number,
      rep: { mock: number; app: number },
      labels: boolean,
    ): void => {
      pairedGroupsM.add(gi);
      pairedGroupsA.add(gj);
      takeA.add(gj);
      if (!m2a.has(rep.mock)) pair(rep.mock, rep.app, "group");
      const byWords = M.groups[gi]!.some((id) => howOfM.get(id) === "text");
      if (labels) {
        const [wm, restM] = splitWorded(
          M,
          M.groups[gi]!.filter((id) => !m2a.has(id)),
          byWords,
        );
        const [wa, restA] = splitWorded(
          A,
          A.groups[gj]!.filter((id) => !a2m.has(id)),
          byWords,
        );
        markDistinct(M, distinctM, wm);
        markDistinct(A, distinctA, wa);
        coverGroup(M, coveredM, m2a, restM, rep.mock);
        coverGroup(A, coveredA, a2m, restA, rep.app);
      } else {
        coverGroup(M, coveredM, m2a, M.groups[gi]!, rep.mock);
        coverGroup(A, coveredA, a2m, A.groups[gj]!, rep.app);
      }
      const gp: GroupPair = {
        mock: M.groups[gi]!.filter((id) => !distinctM.has(id)),
        app: A.groups[gj]!.filter((id) => !distinctA.has(id)),
        rep,
        also: [],
        area: M.area[rep.mock]!,
        ...(labels ? { labels: true as const } : {}),
      };
      groupPairs.push(gp);
      if (labels) labelsByWords.set(gp, byWords);
    };
    // Linked by a member already paired (by its words).
    for (const gi of gm) {
      for (const mm of M.groups[gi]!) {
        const am = m2a.get(mm);
        if (am === undefined) continue;
        const gj = A.groupOf.get(am);
        if (gj === undefined || !ga.includes(gj) || takeA.has(gj)) continue;
        link(gi, gj, { mock: mm, app: am }, isLabelGroup(gi, gj));
        break;
      }
    }
    // Else by role and shape: the closest unpaired group in the scope.
    const scopeBox = M.nodes[sm]!.box;
    const appScopeBox = A.nodes[sa]!.box;
    const cand: { gi: number; gj: number; cost: number }[] = [];
    for (const gi of gm) {
      if (pairedGroupsM.has(gi)) continue;
      const x = M.nodes[M.groups[gi]![0]!]!;
      for (const gj of ga) {
        if (takeA.has(gj)) continue;
        const y = A.nodes[A.groups[gj]![0]!]!;
        if (!sameArea(x.id, y.id) || forbidden(x.id, y.id)) continue;
        if (
          inDistinct(M, m2a, distinctM, x.id) ||
          inDistinct(A, a2m, distinctA, y.id)
        )
          continue;
        const shape = shapeCost(x.box, y.box);
        const place =
          Math.abs(
            rel(x.box.x, scopeBox.x, scopeBox.w) -
              rel(y.box.x, appScopeBox.x, appScopeBox.w),
          ) +
          Math.abs(
            rel(x.box.y, scopeBox.y, scopeBox.h) -
              rel(y.box.y, appScopeBox.y, appScopeBox.h),
          );
        // A tile that is one button on one side and a card holding a button
        // on the other is the same tile: a role apart costs. Two things a
        // person acts on or reads differently (a chip and an image) are not
        // paired by shape and place alone: they need a role in common inside.
        // A plain box says nothing against a role (a cell drawn as a button).
        const plain = (r: NodeRole): boolean => r === "box" || r === "group";
        if (
          !rolesAlike(x.role, y.role) &&
          !plain(x.role) &&
          !plain(y.role) &&
          !shareRole(M, x.id, A, y.id)
        )
          continue;
        const cost = shape + place + (rolesAlike(x.role, y.role) ? 0 : 0.5);
        if (cost <= 1.5) cand.push({ gi, gj, cost });
      }
    }
    cand.sort((p, q) => p.cost - q.cost);
    for (const c of cand) {
      if (pairedGroupsM.has(c.gi) || takeA.has(c.gj)) continue;
      const ra = A.groups[c.gj]!.find(
        (id) => !a2m.has(id) && !coveredA.has(id),
      );
      const rm =
        ra === undefined
          ? undefined
          : M.groups[c.gi]!.find(
              (id) => !m2a.has(id) && !coveredM.has(id) && !forbidden(id, ra),
            );
      if (rm === undefined || ra === undefined) continue;
      link(c.gi, c.gj, { mock: rm, app: ra }, false);
    }
  }

  function byOrder(sm: number, sa: number): void {
    /** The meaningful nodes under `id`: paired ones (anchors) and drawing / role nodes, through pure containers. */
    const frontier = (
      side: Side,
      paired: Map<number, number>,
      covered: Set<number>,
      id: number,
    ): number[] => {
      const out: number[] = [];
      for (const k of side.kids[id]!) {
        if (covered.has(k)) continue;
        if (paired.has(k) || side.nodes[k]!.role !== "group") out.push(k);
        else out.push(...frontier(side, paired, covered, k));
      }
      return out;
    };
    let xs = frontier(M, m2a, coveredM, sm);
    let ys = frontier(A, a2m, coveredA, sa);
    for (let round = 0; round < 64; round++) {
      alignInOrder(xs, ys, sm, sa);
      const expand = (
        side: Side,
        paired: Map<number, number>,
        covered: Set<number>,
        list: number[],
      ) => {
        let changed = false;
        const out = list.flatMap((id) => {
          if (paired.has(id) || side.kids[id]!.length === 0) return [id];
          const f = frontier(side, paired, covered, id);
          if (f.length === 0) return [id];
          changed = true;
          return f;
        });
        return { out, changed };
      };
      const em = expand(M, m2a, coveredM, xs);
      const ea = expand(A, a2m, coveredA, ys);
      if (!em.changed && !ea.changed) return;
      xs = em.out;
      ys = ea.out;
    }
  }

  /** Pair the unpaired nodes of two sequences in order, between anchors paired with each other, by equal role. */
  function alignInOrder(
    xs: number[],
    ys: number[],
    sm: number,
    sa: number,
  ): void {
    // Where each sits in its container's drawn extent: a pair by order alone
    // must also sit in about the same place (a chip at the toolbar's left
    // edge is not the chip at its middle).
    const em = M.extent[sm]!;
    const ea = A.extent[sa]!;
    /** How close two elements sit, 1 (same place) down to 0 (the limit); null past it. */
    const near = (x: number, y: number): number | null => {
      const bx = M.nodes[x]!.box;
      const by = A.nodes[y]!.box;
      // Along whichever line they align on — start, centre or end: words
      // of other lengths start at the same place, a centred button is
      // centred on both sides.
      const along = (
        p0: number,
        p1: number,
        e0: { at: number; size: number },
        q0: number,
        q1: number,
        e1: { at: number; size: number },
      ): number =>
        Math.min(
          ...[0, 0.5, 1].map((f) =>
            Math.abs(
              rel(p0 + f * (p1 - p0), e0.at, e0.size) -
                rel(q0 + f * (q1 - q0), e1.at, e1.size),
            ),
          ),
        );
      const dx = along(
        bx.x,
        bx.x + bx.w,
        { at: em.x, size: em.w },
        by.x,
        by.x + by.w,
        { at: ea.x, size: ea.w },
      );
      const dy = along(
        bx.y,
        bx.y + bx.h,
        { at: em.y, size: em.h },
        by.y,
        by.y + by.h,
        { at: ea.y, size: ea.h },
      );
      if (dx > ORDER_NEAR_X || dy > ORDER_NEAR_Y) return null;
      if (shapeCost(bx, by) > ORDER_SHAPE) return null;
      return 1 - (dx / ORDER_NEAR_X + dy / ORDER_NEAR_Y) / 2;
    };
    const posA = new Map(ys.map((y, j) => [y, j]));
    // Anchors: x paired to a y in this sequence; keep the longest chain in order on both sides.
    const anchors: [number, number][] = [];
    xs.forEach((x, i) => {
      const a = m2a.get(x);
      const j = a === undefined ? undefined : posA.get(a);
      if (j !== undefined) anchors.push([i, j]);
    });
    const chain = longestIncreasing(anchors);
    let pi = 0;
    let pj = 0;
    for (const [ai, aj] of [
      ...chain,
      [xs.length, ys.length] as [number, number],
    ]) {
      const segM = xs.slice(pi, ai).filter((x) => !m2a.has(x));
      const segA = ys.slice(pj, aj).filter((y) => !a2m.has(y));
      for (const [x, y] of lcsBy(segM, segA, (x, y) =>
        M.nodes[x]!.role === A.nodes[y]!.role &&
        M.nodes[x]!.role !== "group" &&
        !inDistinct(M, m2a, distinctM, x) &&
        !inDistinct(A, a2m, distinctA, y) &&
        free(x, y) &&
        sameArea(x, y)
          ? near(x, y)
          : null,
      ))
        pair(x, y, "order");
      pi = ai + 1;
      pj = aj + 1;
    }
  }

  /** Containers whose paired nodes sit in one container on the other side. Returns whether any paired. */
  function byContents(): boolean {
    let any = false;
    for (let m = M.nodes.length - 1; m > 0; m--) {
      if (m2a.has(m) || coveredM.has(m)) continue;
      const inner = pairedUnder(M, m2a, m);
      if (inner.length < 2) continue;
      const partners = inner.map((x) => m2a.get(x)!);
      const lca = lowestCommonAncestor(A, partners);
      if (lca === null || a2m.has(lca) || coveredA.has(lca)) continue;
      // Up from the lowest common ancestor through unpaired containers
      // holding nothing else paired: the one drawing m's box most closely
      // (a group header that is a button around the label's row).
      let a = lca;
      let best = shapeCost(M.nodes[m]!.box, A.nodes[lca]!.box);
      for (
        let p = A.nodes[lca]!.parent;
        p !== null && !a2m.has(p) && !coveredA.has(p);
        p = A.nodes[p]!.parent
      ) {
        if (pairedUnder(A, a2m, p).length !== pairedUnder(A, a2m, lca).length)
          break;
        const score = shapeCost(M.nodes[m]!.box, A.nodes[p]!.box);
        if (score < best) {
          best = score;
          a = p;
        }
      }
      // The counterpart must hold no paired node from outside m, and sit in m's scope.
      const theirs = pairedUnder(A, a2m, a);
      if (theirs.some((y) => !isUnder(M, a2m.get(y)!, m))) continue;
      const scope = m2a.get(scopeOf(M, m2a, m))!;
      if (!isUnder(A, a, scope) || a === scope) continue;
      if (!free(m, a)) continue;
      if (inDistinct(M, m2a, distinctM, m) || inDistinct(A, a2m, distinctA, a))
        continue;
      pair(m, a, "contents");
      any = true;
    }
    return any;
  }

  // 6. What is left.
  const wrappers: Absorbed[] = [];
  const sameBoxAsScope = (
    side: Side,
    paired: Map<number, number>,
    id: number,
  ): boolean =>
    iou(side.nodes[id]!.box, side.nodes[scopeOf(side, paired, id)]!.box) >=
    SAME_BOX_IOU;
  const leftovers = (
    side: Side,
    paired: Map<number, number>,
    covered: Set<number>,
  ): number[] => {
    const out: number[] = [];
    const walk = (id: number, inLeftover: boolean): void => {
      for (const k of side.kids[id]!) {
        // A folded member's insides are folded with it, but one of them can
        // be paired by its own words (a shelf's title button): what that one
        // holds is looked at like any pair's.
        if (covered.has(k) || paired.has(k)) {
          walk(k, false);
          continue;
        }
        const n = side.nodes[k]!;
        // A wrapper on its paired ancestor's own box (a panel's inner
        // surface, a page background under the root) is that area's surface,
        // read with it: not a part of its own.
        // A decided one stays a leftover: its decision is what covers it.
        if (
          !inLeftover &&
          n.role === "box" &&
          !n.decided &&
          sameBoxAsScope(side, paired, k)
        ) {
          wrappers.push({
            side: side === M ? "mock" : "app",
            id: k,
            by: scopeOf(side, paired, k),
            surface: true,
          });
          walk(k, false);
          continue;
        }
        const counts = n.role !== "group" && !n.sample;
        if (counts && !inLeftover) out.push(k);
        walk(k, inLeftover || counts);
      }
    };
    walk(0, false);
    return out;
  };
  const absorbed: Absorbed[] = [];
  const report = (
    side: Side,
    other: Side,
    paired: Map<number, number>,
    covered: Set<number>,
    sideName: "mock" | "app",
  ): Leftover[] => {
    const tops = leftovers(side, paired, covered).filter((id) => {
      const n = side.nodes[id]!;
      // Words or a glyph only (a heading's words count as words): read
      // with the pair when the other side's element draws them itself.
      if (n.role !== "icon" && n.role !== "text" && n.role !== "heading")
        return true;
      if (n.draws.length === 0 || n.decided) return true;
      const p = scopeOf(side, paired, id);
      const q = paired.get(p);
      if (q === undefined || p === 0) return true;
      const them = other.nodes[q]!;
      if (!n.draws.every((d) => them.draws.includes(d))) return true;
      // Nothing unpaired inside it is lost with it.
      const stack = [...side.kids[id]!];
      while (stack.length > 0) {
        const k = stack.pop()!;
        if (paired.has(k) || covered.has(k)) continue;
        if (side.nodes[k]!.role !== "group") return true;
        stack.push(...side.kids[k]!);
      }
      // Words are read with the pair only when the other side says them too
      // (a glyph's shape is step 4's: the other side drawing an icon is enough).
      if (n.role !== "icon") {
        // Folded as names are, numbers kept (a count "237" in a "237 songs" pill).
        const own = n.names
          .filter((x) => x.from === "words")
          .map((x) => foldWords(x.text));
        const theirs = them.names.map((x) => foldWords(x.text));
        if (
          own.length === 0 ||
          !own.every(
            (k) => k !== "" && theirs.some((t) => ` ${t} `.includes(` ${k} `)),
          )
        )
          return true;
      }
      absorbed.push({ side: sideName, id, by: q });
      return false;
    });
    // Repeated siblings are one leftover, and so is one part drawn in several
    // members of a group (a source tag in every row's title): the same place
    // and look, the nth of them in its member.
    const looks = side === M ? looksM : looksA;
    const nth = new Map<string, number>();
    const partKey = (id: number): string => {
      const own = side.groupOf.get(id);
      if (own !== undefined) return `g${own}`;
      const look = looks[id];
      if (look === null || look === undefined) return `n${id}`;
      for (
        let p = side.nodes[id]!.parent;
        p !== null;
        p = side.nodes[p]!.parent
      ) {
        const g = side.groupOf.get(p);
        if (g === undefined) continue;
        const at = `${p} ${look}`;
        const i = nth.get(at) ?? 0;
        nth.set(at, i + 1);
        return `p${g} ${i} ${side.nodes[id]!.decided?.selector ?? ""} ${look}`;
      }
      return `n${id}`;
    };
    const byGroup = new Map<string, number[]>();
    for (const id of tops) {
      const key = partKey(id);
      byGroup.set(key, [...(byGroup.get(key) ?? []), id]);
    }
    return [...byGroup.values()].map((ids) => {
      const id = ids[0]!;
      let holds = 0;
      for (const top of ids) {
        const stack = [...side.kids[top]!];
        while (stack.length > 0) {
          const k = stack.pop()!;
          if (paired.has(k) || covered.has(k)) continue;
          if (side.nodes[k]!.role !== "group") holds++;
          stack.push(...side.kids[k]!);
        }
      }
      const dec = side.nodes[id]!.decided;
      return {
        id,
        ids,
        area: side.area[id]!,
        holds,
        ...(dec ? { decided: dec.selector } : {}),
      };
    });
  };

  // Areas are known once the regions are: each pair is in its mock node's.
  for (const p of pairs) p.area = M.area[p.mock]!;
  for (const g of groupPairs) g.area = M.area[g.rep.mock]!;
  return {
    pairs: pairs.filter((p) => p.how !== "root"),
    groups: groupPairs,
    missing: report(M, A, m2a, coveredM, "mock"),
    extra: report(A, M, a2m, coveredA, "app"),
    absorbed: [...absorbed, ...wrappers],
    conflicts,
  };
}

/** How far apart two boxes' sizes are: the log ratios of their widths and heights, summed (0 = the same size). */
function shapeCost(p: NodeBoxLike, q: NodeBoxLike): number {
  return (
    Math.abs(Math.log(Math.max(1, p.w) / Math.max(1, q.w))) +
    Math.abs(Math.log(Math.max(1, p.h) / Math.max(1, q.h)))
  );
}

const rel = (v: number, start: number, size: number): number =>
  size <= 0 ? 0 : (v - start) / size;

/** Non-interactive roles pair with each other in a repeated group (a row is a box on one side, a plain container on the other). */
/** Whether two subtrees (each node with its insides) hold a role in common that a person acts on. */
function shareRole(X: Side, x: number, Y: Side, y: number): boolean {
  const roles = (side: Side, id: number): Set<NodeRole> => {
    const out = new Set<NodeRole>();
    const stack = [id];
    while (stack.length > 0) {
      const k = stack.pop()!;
      if (INTERACTIVE.has(side.nodes[k]!.role)) out.add(side.nodes[k]!.role);
      stack.push(...side.kids[k]!);
    }
    return out;
  };
  const rx = roles(X, x);
  return [...roles(Y, y)].some((r) => rx.has(r));
}

function rolesAlike(a: NodeRole, b: NodeRole): boolean {
  return a === b || (!INTERACTIVE.has(a) && !INTERACTIVE.has(b));
}

function lowestCommonAncestor(side: Side, ids: number[]): number | null {
  if (ids.length === 0) return null;
  const chain = (id: number): number[] => {
    const out: number[] = [];
    for (let p: number | null = id; p !== null; p = side.nodes[p]!.parent)
      out.unshift(p);
    return out;
  };
  let common = chain(ids[0]!);
  for (const id of ids.slice(1)) {
    const c = chain(id);
    let i = 0;
    while (i < common.length && i < c.length && common[i] === c[i]) i++;
    common = common.slice(0, i);
  }
  return common.at(-1) ?? null;
}

/** The longest chain of (i, j) increasing in both, in i order. */
function longestIncreasing(points: [number, number][]): [number, number][] {
  const n = points.length;
  if (n === 0) return [];
  const len = new Array<number>(n).fill(1);
  const prev = new Array<number>(n).fill(-1);
  for (let i = 0; i < n; i++)
    for (let k = 0; k < i; k++)
      if (points[k]![1] < points[i]![1] && len[k]! + 1 > len[i]!) {
        len[i] = len[k]! + 1;
        prev[i] = k;
      }
  let best = 0;
  for (let i = 1; i < n; i++) if (len[i]! > len[best]!) best = i;
  const out: [number, number][] = [];
  for (let i = best; i !== -1; i = prev[i]!) out.unshift(points[i]!);
  return out;
}

/**
 * The longest common subsequence of two lists: `alike` scores a possible
 * pair from 0 to 1 (null: no pair). The most pairs win; among as many, the
 * highest summed score (the date pairs with the date, not with the tag
 * before it).
 */
function lcsBy<X, Y>(
  xs: readonly X[],
  ys: readonly Y[],
  alike: (x: X, y: Y) => number | null,
): [X, Y][] {
  const n = xs.length;
  const m = ys.length;
  if (n === 0 || m === 0) return [];
  // One more pair always outweighs any sum of scores.
  const PAIR = Math.min(n, m) + 1;
  const best: Float64Array[] = Array.from(
    { length: n + 1 },
    () => new Float64Array(m + 1),
  );
  const score: (number | null)[][] = xs.map((x) => ys.map((y) => alike(x, y)));
  for (let i = n - 1; i >= 0; i--)
    for (let j = m - 1; j >= 0; j--) {
      const s = score[i]![j]!;
      best[i]![j] = Math.max(
        best[i + 1]![j]!,
        best[i]![j + 1]!,
        s === null ? 0 : PAIR + s + best[i + 1]![j + 1]!,
      );
    }
  const out: [X, Y][] = [];
  let i = 0;
  let j = 0;
  while (i < n && j < m) {
    const s = score[i]![j]!;
    if (s !== null && best[i]![j] === PAIR + s + best[i + 1]![j + 1]!) {
      out.push([xs[i]!, ys[j]!]);
      i++;
      j++;
    } else if (best[i + 1]![j]! >= best[i]![j + 1]!) i++;
    else j++;
  }
  return out;
}

// --- the report ----------------------------------------------------------------

const clipText = (s: string, n: number): string =>
  s.length > n ? `${s.slice(0, n - 1)}…` : s;

/** A node for a reader: its element, then what it shows (its words or name, else its glyph). */
export function nodeText(n: TreeNode): string {
  const name = n.names[0]?.text;
  const shows = name !== undefined ? `"${clipText(name, 32)}"` : n.glyph;
  return `${n.el}${shows === undefined ? "" : ` ${shows}`}`;
}

function leftoverText(l: Leftover, side: ElementTree): string {
  const n = side.nodes[l.id]!;
  const names = new Set(l.ids.map((id) => nodeText(side.nodes[id]!)));
  return `${nodeText(n)}${l.ids.length > 1 ? ` ×${l.ids.length}` : ""}${names.size > 1 ? ` (${names.size} different)` : ""}${l.holds > 0 ? ` (+${l.holds} inside)` : ""}${l.decided ? ` [decided: ${l.decided}]` : ""}`;
}

/** Per area: how many pairs and how each was made, and what is missing or extra. */
export interface AreaSummary {
  area: string;
  pairs: number;
  by: Partial<Record<How, number>>;
  groups: number;
  missing: Leftover[];
  extra: Leftover[];
}

export function summarizeByArea(
  r: MatchResult,
  mock: ElementTree,
): AreaSummary[] {
  const order = [
    ...new Set([
      ...mock.areas.map((a) => a.name),
      ...r.pairs.map((p) => p.area),
      ...r.missing.map((l) => l.area),
      ...r.extra.map((l) => l.area),
    ]),
  ];
  return order
    .map((area) => {
      const pairs = r.pairs.filter((p) => p.area === area);
      const by: Partial<Record<How, number>> = {};
      for (const p of pairs) by[p.how] = (by[p.how] ?? 0) + 1;
      return {
        area,
        pairs: pairs.length,
        by,
        groups: r.groups.filter((g) => g.area === area).length,
        missing: r.missing.filter((l) => l.area === area),
        extra: r.extra.filter((l) => l.area === area),
      };
    })
    .filter((s) => s.pairs + s.missing.length + s.extra.length > 0);
}

const byText = (by: Partial<Record<How, number>>): string =>
  HOWS.filter((h) => (by[h] ?? 0) > 0)
    .map((h) => `${h} ${by[h]}`)
    .join(", ");

/**
 * The transcript's block: per area, the pairs by how they were made and every
 * missing and extra element (the first `shown` per list; `full` lists every
 * pair too, for the file).
 */
export function matchText(arg: {
  result: MatchResult;
  mock: ElementTree;
  app: ElementTree;
  shown?: number;
  full?: boolean;
  files?: string;
}): string {
  const { result: r, mock, app } = arg;
  const shown = arg.shown ?? Infinity;
  const undecidedOf = (ls: readonly Leftover[]) =>
    ls.filter((l) => l.decided === undefined).length;
  const further = r.groups.reduce((n, g) => n + g.also.length, 0);
  const all: Partial<Record<How, number>> = {};
  for (const p of r.pairs) all[p.how] = (all[p.how] ?? 0) + 1;
  const out = [
    `matched areas (mock ↔ app${arg.files ? `; ${arg.files}` : ""}):`,
    `  ${mock.nodes.length} mock and ${app.nodes.length} app elements: ${r.pairs.length} paired (${byText(all)}), ${r.groups.length} repeated group(s) compared by a representative${further > 0 ? ` and ${further} further member(s)` : ""}, ${r.missing.length} missing (${undecidedOf(r.missing)} not decided), ${r.extra.length} extra (${undecidedOf(r.extra)} not decided)`,
  ];
  for (const c of r.conflicts) out.push(`  CONFLICT ${c}`);
  for (const s of summarizeByArea(r, mock)) {
    out.push(
      `  ${s.area}: ${s.pairs} paired${s.pairs > 0 ? ` (${byText(s.by)})` : ""}${s.groups > 0 ? `, ${s.groups} group(s)` : ""} · ${s.missing.length} missing · ${s.extra.length} extra`,
    );
    if (arg.full) {
      for (const p of r.pairs.filter((x) => x.area === s.area))
        out.push(
          `    ${p.how.padEnd(8)} ${nodeText(mock.nodes[p.mock]!)}  ↔  ${nodeText(app.nodes[p.app]!)}`,
        );
      for (const g of r.groups.filter((x) => x.area === s.area))
        out.push(
          `    group    ${nodeText(mock.nodes[g.rep.mock]!)} ×${g.mock.length}  ↔  ${nodeText(app.nodes[g.rep.app]!)} ×${g.app.length}${g.also.map((x) => `\n             also ${nodeText(mock.nodes[x.mock]!)}  ↔  ${nodeText(app.nodes[x.app]!)}`).join("")}`,
        );
    }
    const list = (label: string, ls: Leftover[], side: ElementTree) => {
      for (const l of ls.slice(0, shown))
        out.push(`    ${label}  ${leftoverText(l, side)}`);
      if (ls.length > shown)
        out.push(`    ${label}  … +${ls.length - shown} more`);
    };
    list("missing", s.missing, mock);
    list("extra  ", s.extra, app);
  }
  return out.join("\n");
}
