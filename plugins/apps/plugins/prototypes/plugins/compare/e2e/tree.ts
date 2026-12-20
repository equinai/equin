// Each side's element tree, as the matcher (./matcher.ts) pairs it: every
// visible element that draws something by itself (its own words, a glyph, an
// icon, an image, a control, a painted box — the coverage pass's rule, one
// copy in page-kit.ts), every element with a role a person acts on or reads
// by (a button, a link, a heading, a field), and every element holding two
// or more of those (a row, a toolbar, a card's body). A pure wrapper holding
// one such element is passed through, so the app's extra <div>s and the
// mock's bare markup come out as the same shape.
//
// Read IN the measured document (`elementTreeInPage`, serialized: no imports,
// only `window.__pmKit`), then matched as plain data — so a tree dumped from a
// saved build is a test fixture.

import type { Frame } from "playwright";
import { readAreasInPage, type Area } from "./areas";
import { installPageKit, MAX_CHILDREN_IN_PAGE, type PageKit } from "./page-kit";

/**
 * What a node is to a reader, the matcher's unit of "same kind": the role it
 * plays (from its ARIA role or tag), else what it draws (`icon`, `text`,
 * `box`), else `group` — a container drawing nothing itself.
 */
export type NodeRole =
  | "button"
  | "link"
  | "heading"
  | "textbox"
  | "select"
  | "checkbox"
  | "radio"
  | "switch"
  | "tab"
  | "slider"
  | "menuitem"
  | "option"
  | "row"
  | "image"
  | "icon"
  | "text"
  | "box"
  | "control"
  | "group";

export interface NodeBox {
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface TreeNode {
  id: number;
  /** The nearest ancestor kept in the tree; null for the root. */
  parent: number | null;
  role: NodeRole;
  /** For a reader: `button.btn.sm[Queue]` — tag, two classes, the hook or name it carries. */
  el: string;
  /**
   * What it is called, each a separate way to match it: its words (its own,
   * or — for a role named by its content, a button, a link, a heading — its
   * whole subtree's), its aria-label, its title, an image's alt. Raw; the
   * matcher normalises them.
   */
  names: { from: "words" | "label" | "title" | "alt"; text: string }[];
  /** Its own drawing: `box`, `text`, `icon` (a glyph or symbol run of its own, or an svg), `image`, `control`. */
  draws: string[];
  /** The glyph it draws itself: a Material name, an svg's data-icon, a symbol (`▶`). */
  glyph?: string;
  /** Siblings sharing it are a repeated group (rows, tiles, chips): tag, first class, hook, role. */
  sig: string;
  /** Viewport-relative, as the areas are read. */
  box: NodeBox;
  /** The mapping's sample content selects this element itself. */
  sample?: true;
  /** A decision on this side (`on: mock` / `app`) covers it: the selector, and whether it selects this element (not an ancestor). */
  decided?: { selector: string; root: boolean };
  /** Indexes into the pin list whose selector picked this element. */
  pins?: number[];
}

export interface ElementTree {
  /** The view's size (the frame's viewport, or the inline counterpart's box). */
  view: { w: number; h: number };
  /** The side's layout areas (./areas.ts), the same boxes the nodes are in. */
  areas: Area[];
  nodes: TreeNode[];
}

/** One element a pin names on this side: the selector and which match (0-based). */
export interface PinSelector {
  selector: string;
  nth: number;
}

/**
 * Runs IN a side's document after installPageKit: the element tree under
 * `root` (null: the body), each pin's element force-kept and marked.
 * `pins` that match nothing are returned in `missingPins`.
 */
export function elementTreeInPage(arg: {
  root: string | null;
  pins: PinSelector[];
  sampleContent: string[];
  decided: string[];
}): {
  nodes: TreeNode[];
  view: { w: number; h: number };
  missingPins: number[];
} {
  const kit = (window as unknown as { __pmKit: PageKit }).__pmKit;
  const scope =
    arg.root === null ? document.body : document.querySelector(arg.root);
  if (!scope) throw new Error(`element tree: root ${arg.root} not found`);
  const rootBox = scope.getBoundingClientRect();
  const view =
    arg.root === null
      ? { w: innerWidth, h: innerHeight }
      : { w: Math.round(rootBox.width), h: Math.round(rootBox.height) };
  const ox = arg.root === null ? 0 : rootBox.left;
  const oy = arg.root === null ? 0 : rootBox.top;

  const pinsOf = new Map<Element, number[]>();
  const missingPins: number[] = [];
  arg.pins.forEach((p, i) => {
    const el = scope.querySelectorAll(p.selector)[p.nth];
    if (!el) {
      missingPins.push(i);
      return;
    }
    pinsOf.set(el, [...(pinsOf.get(el) ?? []), i]);
  });
  const sample = new Set<Element>();
  for (const sel of arg.sampleContent)
    for (const el of scope.querySelectorAll(sel)) sample.add(el);
  const decidedRoot = new Map<Element, string>();
  for (const sel of arg.decided)
    for (const el of scope.querySelectorAll(sel))
      if (!decidedRoot.has(el)) decidedRoot.set(el, sel);

  const SKIP = new Set([
    "script",
    "style",
    "link",
    "meta",
    "template",
    "noscript",
    "head",
  ]);
  const ROLES: Record<string, TreeNode["role"]> = {
    button: "button",
    link: "link",
    heading: "heading",
    textbox: "textbox",
    searchbox: "textbox",
    combobox: "select",
    listbox: "select",
    checkbox: "checkbox",
    radio: "radio",
    switch: "switch",
    tab: "tab",
    slider: "slider",
    menuitem: "menuitem",
    menuitemcheckbox: "menuitem",
    menuitemradio: "menuitem",
    option: "option",
    row: "row",
    img: "image",
  };
  const IMAGE = new Set(["img", "picture", "video", "canvas", "iframe"]);
  const roleOf = (el: Element, draws: string[]): TreeNode["role"] => {
    const explicit = el.getAttribute("role")?.split(/\s+/)[0];
    if (explicit && explicit in ROLES) return ROLES[explicit]!;
    const tag = el.tagName.toLowerCase();
    if (tag === "button") return "button";
    if (tag === "a" && el.hasAttribute("href")) return "link";
    if (/^h[1-6]$/.test(tag)) return "heading";
    if (tag === "textarea") return "textbox";
    if (tag === "select") return "select";
    if (tag === "input") {
      const type = (el.getAttribute("type") ?? "text").toLowerCase();
      if (type === "checkbox") return "checkbox";
      if (type === "radio") return "radio";
      if (type === "range") return "slider";
      if (["button", "submit", "reset"].includes(type)) return "button";
      return "textbox";
    }
    if (tag === "svg") return "icon";
    if (IMAGE.has(tag)) return "image";
    if (draws.includes("control")) return "control";
    if (draws.includes("box")) return "box";
    if (draws.includes("text")) return "text";
    if (draws.includes("icon")) return "icon";
    return "group";
  };
  // Named by their content (ARIA's "name from content" roles): the words of
  // the whole subtree; any other node is named by its own words only.
  const NAMED_BY_CONTENT = new Set<TreeNode["role"]>([
    "button",
    "link",
    "heading",
    "tab",
    "menuitem",
    "option",
    "checkbox",
    "radio",
    "switch",
  ]);
  const clip = (s: string, n: number): string =>
    s.length > n ? `${s.slice(0, n - 1)}…` : s;
  const subtreeWords = (el: Element): string => {
    const parts: string[] = [];
    const walk = (e: Element): void => {
      if (!kit.visible(e)) return;
      for (const r of kit.ownRuns(e)) if (r.icon === null) parts.push(r.text);
      for (const c of e.children) walk(c);
    };
    walk(el);
    return parts.join(" ").replace(/\s+/g, " ").trim();
  };
  /** The first run of words in its subtree (symbols and icon glyphs passed over). */
  const firstWords = (el: Element): string => {
    if (!kit.visible(el)) return "";
    for (const r of kit.ownRuns(el))
      if (r.icon === null && !r.symbol) return r.text;
    for (const c of el.children) {
      const w = firstWords(c);
      if (w !== "") return w;
    }
    return "";
  };
  const hookOf = (el: Element): string | null =>
    el.getAttribute("data-part") ?? el.getAttribute("data-slot");

  const nodes: TreeNode[] = [];
  /**
   * Walk `el`: the kept nodes of its subtree, as (element, children) — an
   * element is kept when it draws, plays a role, is pinned, decided or
   * sample content, or holds two or
   * more kept nodes; otherwise its kept descendants pass up to its parent.
   */
  type Built = {
    el: Element;
    kids: Built[];
    draws: string[];
    role: TreeNode["role"];
    glyph?: string;
  };
  const build = (el: Element): Built[] => {
    const tag = el.tagName.toLowerCase();
    if (SKIP.has(tag)) return [];
    if (el instanceof SVGElement && tag !== "svg") return [];
    if (!kit.visible(el)) return [];
    const kids: Built[] =
      tag === "svg" ? [] : [...el.children].flatMap((c) => build(c));
    const drawn = kit.drawsOf(el);
    const draws = drawn.filter((d) => d !== "text" && d !== "icon");
    let glyph: string | undefined;
    if (tag === "svg") {
      // An svg of no size draws nothing (the coverage pass's rule).
      if (drawn.length === 0) return [];
      draws.push("icon");
      glyph = kit.svgIcon(el).glyph;
    } else {
      for (const r of kit.ownRuns(el)) {
        if (r.icon !== null || r.symbol) {
          glyph ??= r.icon?.glyph ?? r.text;
          if (!draws.includes("icon")) draws.push("icon");
        } else if (!draws.includes("text")) draws.push("text");
      }
    }
    const role = roleOf(el, draws);
    const keep =
      draws.length > 0 ||
      role !== "group" ||
      pinsOf.has(el) ||
      // A decision's or the sample content's own element carries its
      // selector to what it holds, even as a bare wrapper.
      decidedRoot.has(el) ||
      sample.has(el) ||
      kids.length >= 2;
    if (!keep) return kids;
    return [
      { el, kids, draws, role, ...(glyph === undefined ? {} : { glyph }) },
    ];
  };

  const emit = (
    b: Built,
    parent: number | null,
    decided: { selector: string } | null,
  ): void => {
    const el = b.el;
    const own = decidedRoot.get(el);
    const dec = own !== undefined ? { selector: own } : decided;
    let r = el.getBoundingClientRect();
    // A `display: contents` element has no box of its own: what it holds is
    // where it draws.
    if (r.width === 0 && r.height === 0) {
      const range = document.createRange();
      range.selectNodeContents(el);
      r = range.getBoundingClientRect();
    }
    const names: TreeNode["names"] = [];
    const words = NAMED_BY_CONTENT.has(b.role)
      ? subtreeWords(el)
      : kit
          .ownRuns(el)
          .filter((x) => x.icon === null)
          .map((x) => x.text)
          .join(" ");
    if (words !== "") names.push({ from: "words", text: clip(words, 80) });
    // A heading holding a link ("Saved in December · See all ›") is also
    // called by its own words alone.
    // Its leading words alone, too (a heading's title before its link).
    if (NAMED_BY_CONTENT.has(b.role)) {
      const own = kit
        .ownRuns(el)
        .filter((x) => x.icon === null && !x.symbol)
        .map((x) => x.text)
        .join(" ");
      const lead = own !== "" ? own : firstWords(el);
      if (lead !== "" && lead !== words)
        names.push({ from: "words", text: clip(lead, 80) });
    }
    const label = el.getAttribute("aria-label");
    if (label) names.push({ from: "label", text: clip(label, 80) });
    const title = el.getAttribute("title");
    if (title) names.push({ from: "title", text: clip(title, 80) });
    const alt = el.getAttribute("alt");
    if (alt) names.push({ from: "alt", text: clip(alt, 80) });
    const tag = el.tagName.toLowerCase();
    const cls = [...el.classList].filter((c) => !c.includes(":"));
    const hook = hookOf(el);
    const shown = hook ?? label ?? null;
    const id = nodes.length;
    nodes.push({
      id,
      parent,
      role: b.role,
      el: `${tag}${cls
        .slice(0, 2)
        .map((c) => `.${c}`)
        .join("")}${shown === null ? "" : `[${clip(shown, 24)}]`}`,
      names,
      draws: b.draws,
      ...(b.glyph === undefined ? {} : { glyph: b.glyph }),
      sig: `${tag}.${cls[0] ?? ""}|${hook ?? ""}|${b.role}`,
      box: {
        x: Math.round((r.left - ox) * 10) / 10,
        y: Math.round((r.top - oy) * 10) / 10,
        w: Math.round(r.width * 10) / 10,
        h: Math.round(r.height * 10) / 10,
      },
      ...(sample.has(el) ? { sample: true as const } : {}),
      ...(dec === null
        ? {}
        : { decided: { selector: dec.selector, root: own !== undefined } }),
      ...(pinsOf.has(el) ? { pins: pinsOf.get(el)! } : {}),
    });
    for (const k of b.kids) emit(k, id, dec);
  };

  const top = build(scope);
  // One root: the scope itself, kept whatever it draws.
  if (top.length === 1 && top[0]!.el === scope) emit(top[0]!, null, null);
  else emit({ el: scope, kids: top, draws: [], role: "group" }, null, null);
  return { nodes, view, missingPins };
}

/**
 * One side's tree, read in its document: the nodes (pins marked) and the
 * layout areas — read from the body, so a counterpart drawn inline in the
 * canvas page (`root` set) has none.
 */
export async function readTree(
  scope: { frame: Frame; root: string | null },
  arg: { pins: PinSelector[]; sampleContent: string[]; decided: string[] },
): Promise<{ tree: ElementTree; missingPins: number[] }> {
  await scope.frame.evaluate(installPageKit, MAX_CHILDREN_IN_PAGE);
  const areas =
    scope.root === null ? await scope.frame.evaluate(readAreasInPage) : [];
  const res = await scope.frame.evaluate(elementTreeInPage, {
    root: scope.root,
    ...arg,
  });
  return {
    tree: { view: res.view, areas, nodes: res.nodes },
    missingPins: res.missingPins,
  };
}
