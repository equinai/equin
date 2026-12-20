/**
 * The areas of a view — sidebar, top strip, main, bottom bar, a floating
 * panel — read off the mock's own layout, so a report can say "the sidebar:
 * 4 differences" before it lists them. Generic: nothing names an app. An area
 * is a band the layout TILES its box with (children laid edge to edge, no gap,
 * no padding: chrome); content is not tiled (gaps, padding, a scrolling
 * flow), so the split stops there. A fixed panel, or an absolute one casting
 * a shadow, is a floating area of its own.
 */

import type { Box } from "./positions";

export interface Area extends Box {
  /** What a reader calls it: `sidebar`, `top strip`, `main`, `bottom bar`, `floating panel`… */
  name: string;
  /** The element drawing it: `aside.nav`, `div.player`. */
  element: string;
  floating: boolean;
  /**
   * How far down its content reaches when it scrolls (a main column 700px
   * tall over 2,000px of content): a part below the fold is still in it.
   * Equal to `height` when nothing in it scrolls.
   */
  reach: number;
}

/**
 * Read in the mock's document (self-contained: it runs in the page). Boxes
 * are viewport-relative, as the metrics pass reads the mock's parts.
 */
export function readAreasInPage(): Area[] {
  const vw = document.documentElement.clientWidth;
  const vh = document.documentElement.clientHeight;
  const TOL = 2;
  const describe = (el: Element): string => {
    const cls = [...el.classList].slice(0, 2).join(".");
    return `${el.tagName.toLowerCase()}${cls ? `.${cls}` : ""}`;
  };
  const boxOf = (el: Element): Box => {
    const r = el.getBoundingClientRect();
    return { x: r.left, y: r.top, width: r.width, height: r.height };
  };
  const shown = (el: Element): boolean => {
    const r = el.getBoundingClientRect();
    if (r.width < 1 || r.height < 1) return false;
    return el.checkVisibility({
      opacityProperty: true,
      visibilityProperty: true,
    });
  };
  const positioned = (el: Element): string => getComputedStyle(el).position;
  const flowKids = (el: Element): Element[] =>
    [...el.children].filter(
      (k) =>
        shown(k) &&
        positioned(k) !== "fixed" &&
        positioned(k) !== "absolute" &&
        !(k instanceof HTMLScriptElement || k instanceof HTMLStyleElement),
    );
  const areas: Area[] = [];

  /**
   * The kids partition `box`: each inside it, no two overlapping, their areas
   * summing to its own (a row of bands, a column of strips, or a grid of
   * both — a sidebar and a main over a full-width bar). Gaps or padding
   * leave area uncovered: content, not chrome — null.
   */
  const tiles = (
    box: Box,
    kids: Element[],
  ): { el: Element; box: Box }[] | null => {
    if (kids.length < 2) return null;
    const items = kids.map((el) => ({ el, box: boxOf(el) }));
    const inside = (b: Box): boolean =>
      b.x >= box.x - TOL &&
      b.y >= box.y - TOL &&
      b.x + b.width <= box.x + box.width + TOL &&
      b.y + b.height <= box.y + box.height + TOL;
    if (!items.every((it) => inside(it.box))) return null;
    const overlap = (p: Box, q: Box): number =>
      Math.max(0, Math.min(p.x + p.width, q.x + q.width) - Math.max(p.x, q.x)) *
      Math.max(
        0,
        Math.min(p.y + p.height, q.y + q.height) - Math.max(p.y, q.y),
      );
    for (let i = 0; i < items.length; i++) {
      for (let j = i + 1; j < items.length; j++) {
        if (
          overlap(items[i]!.box, items[j]!.box) >
          TOL * Math.max(box.width, box.height)
        )
          return null;
      }
    }
    const covered = items.reduce(
      (n, it) => n + it.box.width * it.box.height,
      0,
    );
    const whole = box.width * box.height;
    // Edge rounding only: a 2px tolerance along every edge of the box.
    if (Math.abs(whole - covered) > TOL * 2 * (box.width + box.height))
      return null;
    return items;
  };

  /** What a reader calls a tile, from where it sits in the box it tiles. */
  const nameTile = (b: Box, parent: Box, largest: boolean): string => {
    if (largest) return "main";
    const left = Math.abs(b.x - parent.x) <= TOL;
    const right = Math.abs(b.x + b.width - (parent.x + parent.width)) <= TOL;
    const top = Math.abs(b.y - parent.y) <= TOL;
    const bottom = Math.abs(b.y + b.height - (parent.y + parent.height)) <= TOL;
    const narrow = b.width <= parent.width / 3;
    const tall = b.height >= parent.height / 2;
    const wide = b.width >= parent.width / 2;
    const short = b.height <= parent.height / 4;
    if (narrow && tall && left) return "sidebar";
    if (narrow && tall && right) return "right panel";
    if (wide && short && top) return "top strip";
    if (wide && short && bottom) return "bottom bar";
    return "panel";
  };

  /** The height its content runs to, through the scrollers inside it. */
  const reachOf = (el: Element, box: Box): number => {
    let reach = box.height;
    const consider = (e: Element): void => {
      const oy = getComputedStyle(e).overflowY;
      if (oy !== "auto" && oy !== "scroll") return;
      const top = e.getBoundingClientRect().top - box.y;
      reach = Math.max(reach, top + e.scrollHeight);
    };
    consider(el);
    for (const e of el.querySelectorAll("*")) consider(e);
    return Math.max(
      reach,
      el === document.body ? document.documentElement.scrollHeight - box.y : 0,
    );
  };

  const split = (el: Element, name: string, depth: number): void => {
    const box = boxOf(el);
    let node = el;
    // Descend through wrappers: one flowing child holding the whole box.
    for (;;) {
      const kids = flowKids(node);
      if (kids.length !== 1) break;
      const kb = boxOf(kids[0]!);
      if (
        Math.abs(kb.width - box.width) > TOL ||
        Math.abs(kb.height - box.height) > TOL
      ) {
        break;
      }
      node = kids[0]!;
    }
    // Only the page and its main tile split: a chrome tile (a sidebar, a
    // strip) is one area whatever it holds.
    const splits = depth < 4 && (name === "page" || name === "main");
    const parts = splits ? tiles(box, flowKids(node)) : null;
    if (parts === null) {
      areas.push({
        name,
        element: describe(node),
        floating: false,
        ...box,
        reach: reachOf(node, box),
      });
      return;
    }
    const largestAt = parts.reduce(
      (best, p, i) =>
        p.box.width * p.box.height >
        parts[best]!.box.width * parts[best]!.box.height
          ? i
          : best,
      0,
    );
    parts.forEach((p, i) =>
      split(p.el, nameTile(p.box, box, i === largestAt), depth + 1),
    );
  };

  split(document.body, "page", 0);

  // Floating panels: fixed, or absolute with a shadow — a sizable surface
  // drawn over the layout (a player bar pinned to the bottom, an open menu).
  const floats = new Set<Element>();
  for (const el of document.body.querySelectorAll("*")) {
    const pos = positioned(el);
    if (pos !== "fixed" && pos !== "absolute") continue;
    if (!shown(el)) continue;
    const b = boxOf(el);
    if (b.width < 120 || b.height < 32) continue;
    if (b.width >= vw - TOL && b.height >= vh - TOL) continue;
    const shadow = getComputedStyle(el).boxShadow;
    if (pos === "absolute" && (shadow === "none" || shadow === "")) continue;
    // The outermost such surface only.
    let inner = false;
    for (let p = el.parentElement; p; p = p.parentElement) {
      if (floats.has(p)) {
        inner = true;
        break;
      }
    }
    if (inner) continue;
    floats.add(el);
    const name =
      pos === "fixed" && b.width >= vw * 0.9
        ? b.y + b.height >= vh - TOL
          ? "bottom bar"
          : b.y <= TOL
            ? "top strip"
            : "floating panel"
        : "floating panel";
    areas.push({
      name,
      element: describe(el),
      floating: true,
      ...b,
      reach: b.height,
    });
  }

  // Two areas one name: told apart by their element.
  const counts = new Map<string, number>();
  for (const a of areas) counts.set(a.name, (counts.get(a.name) ?? 0) + 1);
  return areas.map((a) =>
    (counts.get(a.name) ?? 0) > 1
      ? { ...a, name: `${a.name} (${a.element})` }
      : a,
  );
}

const PAGE = "page";

/**
 * The area a part's box belongs to, by its centre: the smallest floating
 * panel holding it, else the layout area holding it, else the area whose
 * scrolled content reaches it (below the fold), else `page`.
 */
export function areaOf(box: Box | null, areas: readonly Area[]): string {
  if (box === null) return PAGE;
  const cx = box.x + box.width / 2;
  const cy = box.y + box.height / 2;
  const holds = (a: Area, height: number): boolean =>
    cx >= a.x && cx <= a.x + a.width && cy >= a.y && cy <= a.y + height;
  const floating = areas
    .filter((a) => a.floating && holds(a, a.height))
    .sort((a, b) => a.width * a.height - b.width * b.height);
  if (floating[0]) return floating[0].name;
  const laid = areas.find((a) => !a.floating && holds(a, a.height));
  if (laid) return laid.name;
  const reached = areas.find((a) => !a.floating && holds(a, a.reach));
  return reached?.name ?? PAGE;
}
