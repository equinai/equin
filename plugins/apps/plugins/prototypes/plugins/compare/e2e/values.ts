// How one measured value of the mock is compared with the app's: lengths and
// weights as signed differences, colours as ΔE, words as equal or not. Shared
// by a part's own properties (part-metrics.ts) and its drawn children
// (children.ts).

import {
  deltaE,
  usage,
} from "@plugins/framework/plugins/tooling/plugins/e2e-harness/e2e";
import type { Rgba } from "@plugins/framework/plugins/tooling/plugins/e2e-harness/plugins/page-ready/core";

/** A colour as the page resolved it: sRGB 0–255 + alpha 0–1, and the computed text. */
export interface RawColor {
  css: string;
  rgba: [number, number, number, number] | null;
}

/** How a value's two sides are compared. */
export type ValueKind =
  "px" | "weight" | "opacity" | "color" | "text" | "family" | "lineHeight";

export interface Tolerance {
  /** Lengths: box, padding, gaps, offsets, font size, line height, tracking, radius, border width, icon size. */
  px: number;
  /** Colours: ΔE, worst of the two composites (over black, over white). */
  de: number;
  /** Font and icon weight, in weight units (0 = exact). */
  weight: number;
  /** Opacity, 0–1. */
  opacity: number;
}

export const DEFAULT_TOLERANCE: Tolerance = {
  px: 0.5,
  de: 3,
  weight: 0,
  opacity: 0.01,
};

/** `px=0.5,de=3,weight=0` → a full tolerance (unnamed keys keep their default). */
export function parseTolerance(raw: string | undefined): Tolerance {
  const tol = { ...DEFAULT_TOLERANCE };
  if (raw === undefined) return tol;
  for (const pair of raw.split(",")) {
    const [key, value, ...rest] = pair.split("=").map((s) => s.trim());
    const num = Number(value);
    if (
      !key ||
      value === undefined ||
      value === "" ||
      rest.length > 0 ||
      !Number.isFinite(num) ||
      num < 0
    ) {
      usage(
        `--metrics-tolerance expects <key>=<non-negative number>,… — got "${pair}"`,
      );
    }
    if (!(key in tol)) {
      usage(
        `--metrics-tolerance: unknown key "${key}" (keys: ${Object.keys(tol).join(", ")})`,
      );
    }
    tol[key as keyof Tolerance] = num;
  }
  return tol;
}

export const fmtNum = (n: number): string =>
  Number.isInteger(n) ? String(n) : n.toFixed(2).replace(/0+$/, "");

function rgba(c: RawColor, key: string, side: string): Rgba {
  if (!c.rgba) {
    throw new Error(
      `${key}: the ${side}'s colour "${c.css}" could not be resolved to sRGB`,
    );
  }
  const [r, g, b, a] = c.rgba;
  return { r, g, b, a };
}

function fmtColor(c: Rgba): string {
  const hex = `#${[c.r, c.g, c.b]
    .map((v) =>
      Math.round(Math.min(255, Math.max(0, v)))
        .toString(16)
        .padStart(2, "0"),
    )
    .join("")}`;
  return c.a >= 0.999 ? hex : `${hex}/${fmtNum(Math.round(c.a * 100) / 100)}`;
}

/** ΔE of the two colours composited over black and over white — the worse. */
function colorDelta(a: Rgba, b: Rgba): number {
  const over = (c: Rgba, bg: number): Rgba => ({
    r: c.r * c.a + bg * (1 - c.a),
    g: c.g * c.a + bg * (1 - c.a),
    b: c.b * c.a + bg * (1 - c.a),
    a: 1,
  });
  return Math.max(
    deltaE(over(a, 0), over(b, 0)),
    deltaE(over(a, 255), over(b, 255)),
  );
}

/** ΔE between two resolved colours (the worse composite, as values compare); null when either could not be resolved. */
export function colorDistance(a: RawColor, b: RawColor): number | null {
  if (!a.rgba || !b.rgba) return null;
  const [ar, ag, ab, aa] = a.rgba;
  const [br, bg, bb, ba] = b.rgba;
  return colorDelta(
    { r: ar, g: ag, b: ab, a: aa },
    { r: br, g: bg, b: bb, a: ba },
  );
}

/** A resolved colour as `#rrggbb` (with `/alpha` when not opaque). */
export function colorHex(c: RawColor): string {
  if (!c.rgba) return c.css;
  const [r, g, b, a] = c.rgba;
  return fmtColor({ r, g, b, a });
}

/**
 * One family, however its font file or @font-face names it: case-folded, the
 * variable-font suffix dropped — "Inter Variable", "Inter VF" and "Inter" are
 * one family drawn from different files.
 */
export function familyKey(family: string): string {
  return family
    .trim()
    .toLowerCase()
    .replace(/[\s-]+(variable|vf|var)$/, "");
}

/** One compared value, as the table prints it. */
export interface Compared {
  mock: string;
  app: string;
  /** Signed app − mock for numbers, ΔE for colours, `≠` for words. */
  delta: string;
  ok: boolean;
}

export type RawValue = number | string | RawColor;

/** Compare one value of the mock with the app's under `kind`'s rule. */
export function compareValue(
  kind: ValueKind,
  m: RawValue,
  a: RawValue,
  tol: Tolerance,
  key: string,
): Compared {
  if (kind === "color") {
    const cm = rgba(m as RawColor, key, "mock");
    const ca = rgba(a as RawColor, key, "app");
    const d = colorDelta(cm, ca);
    return {
      mock: fmtColor(cm),
      app: fmtColor(ca),
      delta: `ΔE ${d.toFixed(1)}`,
      ok: d <= tol.de,
    };
  }
  if (typeof m === "number" && typeof a === "number") {
    const d = a - m;
    const limit =
      kind === "weight"
        ? tol.weight
        : kind === "opacity"
          ? tol.opacity
          : tol.px;
    return {
      mock: fmtNum(m),
      app: fmtNum(a),
      delta:
        d === 0
          ? "0"
          : `${d > 0 ? "+" : ""}${fmtNum(Math.round(d * 100) / 100)}`,
      ok: Math.abs(d) <= limit + 1e-9,
    };
  }
  const sm = String(m);
  const sa = String(a);
  const same = kind === "family" ? familyKey(sm) === familyKey(sa) : sm === sa;
  return { mock: sm, app: sa, delta: same ? "" : "≠", ok: same };
}

/** One row of the metrics table: one value of one part (or of one of its drawn children). */
export interface MetricRow extends Compared {
  /** How the entry names the app side: `dv.search`, `slot:slider`, or its label. */
  part: string;
  /** The row's subject: the entry's key, or `<key> › <child>` for a drawn child. */
  key: string;
  prop: string;
  /**
   * For an entry's own `x` / `y`: the mapped part it is read inside (the
   * inset from that part's edge, ./positions.ts), or absent when nothing
   * holds it on both sides and it is read from the frame.
   */
  relativeTo?: string;
  /**
   * Neither side could be read the way this property needs (an icon drawn as
   * an unnamed svg): printed, never counted off, and listed under what the run
   * did not measure.
   */
  unread?: true;
  /** For a type or ink property: the element each side read it off (`self`, `span.truncate`, `no words`). */
  wordsFrom?: { mock: string; app: string };
  /**
   * For an entry's own property: where the app's value comes from — the
   * winning declaration and the token (and its group) feeding it, or that no
   * token does (./value-source.ts `describeSource`). Printed under an off row.
   */
  appSource?: string;
  /** The theme settings that value reads (the spacing scale aside): what a claim that nothing sets it answers for (./gap-claims.ts). */
  appSettings?: string[];
}
