import {
  composite,
  contrastRatio,
  liftToContrast,
  parseColor,
  type Rgba,
} from "./color";
import {
  CONTRAST_FLOOR_RATIO,
  SURFACE_FLOORS,
  type ContrastFloor,
  type SurfaceUse,
  type TokenGroupSpec,
} from "./define-token-group";
import type { MergedGroupValues } from "./merge-group-values";

export type Scheme = "light" | "dark";

/**
 * A floored token that does not read on its surfaces, and why it was left so:
 *
 * - `set-below-floor` — the theme set it itself; its value is kept as written.
 * - `unreachable` — no lightness reads on every surface (surfaces on both
 *   sides of it); the value reads on the page first, then on each that can join.
 * - `unmeasurable` — the token or none of its surfaces is a colour this
 *   engine reads (`currentColor`); the value is kept.
 */
export interface ContrastMiss {
  reason: "set-below-floor" | "unreachable" | "unmeasurable";
  groupId: string;
  token: string;
  scheme: Scheme;
  floor: ContrastFloor;
  /** The value painted. */
  value: string;
  /** Its contrast on the surface it misses most on, when measurable. */
  ratio?: number;
  /** That surface's var. */
  worstOn?: string;
  /** What it needs there. */
  min?: number;
}

/** A surface of a theme in one scheme: its colour on the page, opaque. */
interface Surface {
  name: string;
  color: Rgba;
  use: SurfaceUse;
}

/** The page, under every translucent surface. */
const PAGE = "--background";
/** The theme's body text. */
const INK = "--foreground";

/**
 * The surfaces a theme paints in one scheme: every token declaring `surface`,
 * of any group. Left out: a well or a highlight the theme's own body text is
 * lost on (under 3:1), which is a fill with an ink of its own (Chord's gold
 * hover, the light sidebar default under a dark-only theme's unused light
 * scheme). Never a panel: accent text is drawn on a card whatever its ink.
 * Tokens painting one colour for one use count once.
 */
function surfacesOf(
  groups: readonly TokenGroupSpec[],
  lookup: (name: string) => string | undefined,
): Surface[] {
  const page = parseColor(`var(${PAGE})`, lookup);
  const ink = parseColor(`var(${INK})`, lookup);
  const found: Surface[] = [];
  for (const g of groups) {
    for (const [key, field] of Object.entries(g.schema)) {
      if (field.surface === undefined) continue;
      const name = g.vars[key]!;
      const fill = parseColor(`var(${name})`, lookup);
      if (fill === undefined) continue;
      if (fill.a < 1 && (page === undefined || page.a < 1)) continue;
      const color = fill.a < 1 ? composite(fill, page!) : fill;
      if (
        ink !== undefined &&
        field.surface !== "panel" &&
        contrastRatio(ink, color) < CONTRAST_FLOOR_RATIO.mark
      )
        continue;
      found.push({ name, color, use: field.surface });
    }
  }
  // The page, then panels, then wells: when one lightness cannot serve all,
  // the first ones win. By name within a kind, and one colour counted once only
  // after that, so the order groups register in never changes a colour.
  const rank = (x: Surface) =>
    x.name === PAGE ? 0 : { panel: 1, well: 2, highlight: 3 }[x.use];
  found.sort((a, b) => rank(a) - rank(b) || (a.name < b.name ? -1 : 1));
  const seen = new Set<string>();
  return found.filter(({ use, color }) => {
    const id = `${use} ${color.r} ${color.g} ${color.b}`;
    if (seen.has(id)) return false;
    seen.add(id);
    return true;
  });
}

/**
 * Enforce every token's `contrastFloor` on a resolved theme, per scheme.
 *
 * - A value the theme set itself is kept as written; under its floor, it is
 *   a miss (`set-below-floor`).
 * - The values it did not set are a group's DESIGNED set for this scheme. When
 *   some miss on the theme's surfaces and the schema's set for the OTHER
 *   scheme misses on fewer, the group takes that set: a theme that paints dark
 *   surfaces in its light scheme (a dark-only app) wears the dark defaults as
 *   designed, all of them, so a ramp stays a ramp rather than its light steps
 *   squeezed onto one lightness.
 * - Each still missing is moved in lightness, hue kept, by the least amount
 *   that reads on all its surfaces (`oklch(…)`); where no lightness does, on
 *   the page, then each surface that can join, and it is reported
 *   (`unreachable`).
 *
 * The surfaces are the theme's own (`surfacesOf`): a floor names none.
 *
 * Reads every group's values at once, since the surfaces (`--card`) and
 * what a value refers to (`var(--primary)`) may sit in other groups. Surfaces
 * are never floored themselves, so the order tokens are visited in does not
 * matter.
 */
export function applyContrastFloors(
  groups: readonly TokenGroupSpec[],
  merged: Record<string, MergedGroupValues>,
): { values: Record<string, GroupSchemeValues>; misses: ContrastMiss[] } {
  const values: Record<string, GroupSchemeValues> = {};
  for (const g of groups) {
    const m = merged[g.id]!;
    values[g.id] = { light: { ...m.light }, dark: { ...m.dark } };
  }
  assertNoFlooredSurface(groups);
  const misses: ContrastMiss[] = [];
  for (const scheme of ["light", "dark"] as const) {
    const byVar = new Map<string, string>();
    for (const g of groups) {
      for (const [key, name] of Object.entries(g.vars)) {
        byVar.set(name, merged[g.id]![scheme][key]!);
      }
    }
    const lookup = (name: string) => byVar.get(name);
    const surfaces = surfacesOf(groups, lookup);
    for (const g of groups) {
      const out = values[g.id]![scheme];
      const floored: Floored[] = [];
      for (const [token, field] of Object.entries(g.schema)) {
        const floor = field.contrastFloor;
        if (floor === undefined) continue;
        // A layer laid over every surface (a pressed button's tint): what the
        // colour is read against is that layer composited on each surface.
        // A layer this engine cannot read leaves no surface: unmeasurable.
        const layer =
          floor.over === undefined
            ? undefined
            : parseColor(`var(${floor.over})`, lookup);
        floored.push({
          token,
          floor,
          surfaces:
            floor.over !== undefined && layer === undefined
              ? []
              : surfaces.flatMap((x) => {
                  const min = SURFACE_FLOORS[x.use][floor.role];
                  if (min === undefined) return [];
                  const color =
                    layer === undefined ? x.color : composite(layer, x.color);
                  return [{ ...x, color, min }];
                }),
          set: merged[g.id]!.set[scheme].has(token),
          other:
            scheme === "light"
              ? (field.darkDefault ?? field.default)
              : field.default,
        });
      }
      if (floored.length === 0) continue;

      const unset = floored.filter((f) => !f.set);
      const missing = (pick: (f: Floored) => string) =>
        unset.filter((f) => !reads(pick(f), f, lookup)).length;
      if (missing((f) => f.other) < missing((f) => out[f.token]!)) {
        for (const f of unset) out[f.token] = f.other;
      }

      for (const f of floored) {
        const value = out[f.token]!;
        const base = {
          groupId: g.id,
          token: f.token,
          scheme,
          floor: f.floor,
          value,
        };
        const fg = parseColor(value, lookup);
        if (fg === undefined || f.surfaces.length === 0) {
          misses.push({ ...base, reason: "unmeasurable" });
          continue;
        }
        const worst = worstSurface(fg, f.surfaces);
        if (worst.ratio >= worst.min) continue;
        if (f.set) {
          misses.push({
            ...base,
            reason: "set-below-floor",
            ratio: worst.ratio,
            worstOn: worst.name,
            min: worst.min,
          });
          continue;
        }
        const lifted = liftAsFarAsPossible(fg, f.surfaces);
        if (lifted !== undefined) out[f.token] = lifted.css;
        const still = worstSurface(lifted?.color ?? fg, f.surfaces);
        if (still.ratio < still.min) {
          misses.push({
            ...base,
            value: out[f.token]!,
            reason: "unreachable",
            ratio: still.ratio,
            worstOn: still.name,
            min: still.min,
          });
        }
      }
    }
  }
  return { values, misses };
}

/**
 * `fg` lifted to read on every surface; where no lightness does, on the
 * surfaces taken in order, leaving out each one that cannot join those before
 * it. Once one of a kind is left out, no lesser kind is served: a well would
 * move the colour further from a card it already misses on. `undefined` when
 * it reads on none of them at any lightness.
 */
function liftAsFarAsPossible(
  fg: Rgba,
  surfaces: readonly FlooredSurface[],
): { css: string; color: Rgba } | undefined {
  const all = liftToContrast(fg, surfaces);
  if (all !== undefined) return all;
  let best: { css: string; color: Rgba } | undefined;
  const kept: FlooredSurface[] = [];
  let leftOut: SurfaceUse | undefined;
  for (const x of surfaces) {
    if (leftOut !== undefined && x.use !== leftOut) break;
    const lifted = liftToContrast(fg, [...kept, x]);
    if (lifted === undefined) {
      leftOut = x.use;
      continue;
    }
    kept.push(x);
    best = lifted;
  }
  return best;
}

/**
 * No flaw: a floor reads its surfaces' MERGED values, so a surface that is
 * itself floored would be measured before its own lift — the result would
 * depend on which was visited first. Asserted rather than ordered: no token
 * is both drawn on a surface and one.
 */
function assertNoFlooredSurface(groups: readonly TokenGroupSpec[]): void {
  const floored = new Set<string>();
  for (const g of groups) {
    for (const [k, f] of Object.entries(g.schema)) {
      if (f.contrastFloor === undefined) continue;
      floored.add(g.vars[k]!);
      if (f.surface !== undefined) {
        throw new Error(
          `contrast floors: ${g.id}.${k} is a surface and is itself floored — a floored token is never a surface`,
        );
      }
    }
  }
  for (const g of groups) {
    for (const [k, f] of Object.entries(g.schema)) {
      const over = f.contrastFloor?.over;
      if (over !== undefined && floored.has(over)) {
        throw new Error(
          `contrast floors: ${g.id}.${k} is drawn on ${over}, which is itself floored — a floored token is never a surface`,
        );
      }
    }
  }
}

type GroupSchemeValues = {
  light: Record<string, string>;
  dark: Record<string, string>;
};

interface FlooredSurface extends Surface {
  min: number;
}

interface Floored {
  token: string;
  floor: ContrastFloor;
  /** The theme's surfaces, under its layer, each with the ratio it needs there. */
  surfaces: FlooredSurface[];
  /** Set by the theme in this scheme. */
  set: boolean;
  /** The schema's value for the other scheme. */
  other: string;
}

function reads(
  value: string,
  f: Floored,
  lookup: (n: string) => string | undefined,
): boolean {
  const c = parseColor(value, lookup);
  if (c === undefined || f.surfaces.length === 0) return false;
  const worst = worstSurface(c, f.surfaces);
  return worst.ratio >= worst.min;
}

/** The surface `fg` falls furthest short on (or clears by least). */
function worstSurface(
  fg: Rgba,
  surfaces: readonly FlooredSurface[],
): { name: string; ratio: number; min: number } {
  let worst = { name: surfaces[0]!.name, ratio: Infinity, min: 1 };
  for (const x of surfaces) {
    const ratio = contrastRatio(fg, x.color);
    if (ratio / x.min < worst.ratio / worst.min)
      worst = { name: x.name, ratio, min: x.min };
  }
  return worst;
}
