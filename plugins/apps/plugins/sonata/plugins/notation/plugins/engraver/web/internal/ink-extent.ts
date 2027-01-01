import { elements, textOf, type XmlNode } from "./xml";

// How high and low a system's ink reaches, read from its SVG: the worker has
// no DOM to ask for a `getBBox()`, and asking the page would lay every system
// out there. Covers what Verovio writes: paths of M / L / C / Z in absolute
// coordinates, polygons, ellipses, glyph references and text.

/** Smallest and largest of some y values. */
export interface Extent {
  min: number;
  max: number;
}

const EMPTY: Extent = { min: Infinity, max: -Infinity };

const join = (a: Extent, b: Extent): Extent => ({
  min: Math.min(a.min, b.min),
  max: Math.max(a.max, b.max),
});

const numbers = (s: string): number[] =>
  (s.match(/-?\d+(?:\.\d+)?/g) ?? []).map(Number);

interface Box {
  x: Extent;
  y: Extent;
}

/** The extremes of a cubic Bézier along one axis, its start left out. */
function cubic(p0: number, p1: number, p2: number, p3: number): number[] {
  const out = [p3];
  const a = -p0 + 3 * p1 - 3 * p2 + p3;
  const b = 2 * (p0 - 2 * p1 + p2);
  const c = p1 - p0;
  const roots: number[] = [];
  if (Math.abs(a) < 1e-9) {
    if (Math.abs(b) > 1e-9) roots.push(-c / b);
  } else {
    const d = b * b - 4 * a * c;
    if (d >= 0)
      roots.push((-b + Math.sqrt(d)) / (2 * a), (-b - Math.sqrt(d)) / (2 * a));
  }
  for (const t of roots) {
    if (t <= 0 || t >= 1) continue;
    const u = 1 - t;
    out.push(
      u * u * u * p0 + 3 * u * u * t * p1 + 3 * u * t * t * p2 + t * t * t * p3,
    );
  }
  return out;
}

const span = (values: readonly number[]): Extent =>
  values.reduce<Extent>((e, v) => join(e, { min: v, max: v }), EMPTY);

/** The box of a path's outline, its stroke left out (as `getBBox` does). */
export function pathBox(d: string): Box {
  const xs: number[] = [];
  const ys: number[] = [];
  let x = 0;
  let y = 0;
  for (const m of d.matchAll(/([A-Za-z])([^A-Za-z]*)/g)) {
    const v = numbers(m[2]!);
    switch (m[1]!) {
      case "M":
      case "L":
        for (let i = 0; i + 1 < v.length; i += 2) {
          x = v[i]!;
          y = v[i + 1]!;
          xs.push(x);
          ys.push(y);
        }
        break;
      case "C":
        for (let i = 0; i + 5 < v.length; i += 6) {
          xs.push(...cubic(x, v[i]!, v[i + 2]!, v[i + 4]!));
          ys.push(...cubic(y, v[i + 1]!, v[i + 3]!, v[i + 5]!));
          x = v[i + 4]!;
          y = v[i + 5]!;
        }
        break;
      case "Z":
        break;
      default:
        throw new Error(`[engraver] a path command it cannot read: "${m[1]}"`);
    }
  }
  return { x: span(xs), y: span(ys) };
}

/** A `translate(x, y) scale(s, s)`, as Verovio places every glyph. */
export function glyphPlace(use: XmlNode): {
  x: number;
  y: number;
  scale: number;
} {
  const v = numbers(use.attrs.transform ?? "");
  if (v.length !== 4)
    throw new Error(
      `[engraver] a glyph placed in a way it cannot read: "${use.attrs.transform}"`,
    );
  return { x: v[0]!, y: v[1]!, scale: v[2]! };
}

/** Ascent and descent of the text fonts, per unit of font size. */
const TEXT_ASCENT = 0.8;
const TEXT_DESCENT = 0.27;

function largestFont(node: XmlNode): number {
  const own = numbers(node.attrs["font-size"] ?? "")[0] ?? 0;
  return Math.max(own, ...elements(node).map(largestFont));
}

/**
 * The extent of everything drawn under `node`. `glyphBox` gives a referenced
 * glyph's box in its own units (y upwards).
 */
export function inkExtent(
  node: XmlNode,
  glyphBox: (use: XmlNode) => Box,
): Extent {
  if (node.attrs.visibility === "hidden") return EMPTY;
  switch (node.name) {
    case "g": {
      const turn = node.attrs.transform?.startsWith("rotate(")
        ? numbers(node.attrs.transform)
        : null;
      if (turn !== null) return turnedExtent(node, turn, glyphBox);
      return elements(node).reduce(
        (e, c) => join(e, inkExtent(c, glyphBox)),
        EMPTY,
      );
    }
    case "path":
      return pathBox(node.attrs.d ?? "").y;
    case "polygon":
    case "polyline":
      return span(numbers(node.attrs.points ?? "").filter((_, i) => i % 2));
    case "ellipse": {
      const [cy, ry] = [Number(node.attrs.cy), Number(node.attrs.ry)];
      return { min: cy - ry, max: cy + ry };
    }
    case "circle": {
      const [cy, r] = [Number(node.attrs.cy), Number(node.attrs.r)];
      return { min: cy - r, max: cy + r };
    }
    case "rect": {
      const y = Number(node.attrs.y);
      return { min: y, max: y + Number(node.attrs.height) };
    }
    case "use": {
      const at = glyphPlace(node);
      const { y } = glyphBox(node);
      return { min: at.y - y.max * at.scale, max: at.y - y.min * at.scale };
    }
    case "text": {
      if (textOf(node).trim() === "") return EMPTY;
      const y = Number(node.attrs.y);
      const size = largestFont(node);
      return { min: y - TEXT_ASCENT * size, max: y + TEXT_DESCENT * size };
    }
    case "title":
    case "desc":
      return EMPTY;
    default:
      throw new Error(`[engraver] an SVG element it cannot read: ${node.name}`);
  }
}

/** A group turned by `rotate(angle cx,cy)`: an arpeggio's wavy line. */
function turnedExtent(
  group: XmlNode,
  [angle, cx, cy]: readonly number[],
  glyphBox: (use: XmlNode) => Box,
): Extent {
  const rad = (angle! * Math.PI) / 180;
  const ys: number[] = [];
  for (const use of elements(group)) {
    if (use.name !== "use")
      throw new Error(`[engraver] a turned <${use.name}> it cannot read`);
    const at = glyphPlace(use);
    const box = glyphBox(use);
    for (const gx of [box.x.min, box.x.max])
      for (const gy of [box.y.min, box.y.max]) {
        const dx = at.x + gx * at.scale - cx!;
        const dy = at.y - gy * at.scale - cy!;
        ys.push(cy! + dx * Math.sin(rad) + dy * Math.cos(rad));
      }
  }
  return span(ys);
}
