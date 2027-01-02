/**
 * The colour arithmetic a contrast floor needs, in plain JS on every host (the
 * server paints the first frame from the same resolution as the browser): read
 * a token's CSS colour value, measure its WCAG contrast against a surface, and
 * lift or deepen its lightness until it reads.
 *
 * Reads the colour syntaxes token values are written in: `#rgb[a]` /
 * `#rrggbb[aa]`, `rgb()` / `rgba()`, `hsl()` / `hsla()`, `oklch()`, `oklab()`,
 * `color-mix(in <oklab | oklch | srgb | srgb-linear>, …)`, `transparent`,
 * `black`, `white`, and `var(--x[, fallback])` through the caller's lookup.
 * Anything else (`currentColor`, a named colour, `lab()`, a keyword) is
 * `undefined`: not measurable, which the caller reports rather than guesses.
 */

/** A colour in gamma-encoded sRGB, each channel 0..1 (out-of-gamut values allowed), with alpha. */
export interface Rgba {
  r: number;
  g: number;
  b: number;
  a: number;
}

/** A CSS custom property's value, by name (`--card`), or `undefined` when nothing declares it. */
export type VarLookup = (name: string) => string | undefined;

const MAX_VAR_DEPTH = 16;

/** Parse a CSS colour value; `undefined` when it is not a colour this module reads. */
export function parseColor(
  value: string,
  lookup: VarLookup = () => undefined,
  depth = 0,
): Rgba | undefined {
  if (depth > MAX_VAR_DEPTH) return undefined;
  const v = value.trim();
  const lower = v.toLowerCase();
  if (lower === "transparent") return { r: 0, g: 0, b: 0, a: 0 };
  if (lower === "black") return { r: 0, g: 0, b: 0, a: 1 };
  if (lower === "white") return { r: 1, g: 1, b: 1, a: 1 };
  if (v.startsWith("#")) return parseHex(v.slice(1));
  const call = /^([a-z-]+)\((.*)\)$/is.exec(v);
  if (call === null) return undefined;
  const fn = call[1]!.toLowerCase();
  const body = call[2]!;
  switch (fn) {
    case "var": {
      const [name, ...rest] = splitTopLevel(body, ",");
      const resolved = lookup(name!.trim());
      if (resolved !== undefined)
        return parseColor(resolved, lookup, depth + 1);
      return rest.length > 0
        ? parseColor(rest.join(","), lookup, depth + 1)
        : undefined;
    }
    case "rgb":
    case "rgba": {
      const args = colorArgs(body);
      if (args === undefined) return undefined;
      const [r, g, b] = args.channels.map((c) => channel(c, 255));
      return withAlpha({ r: r! / 255, g: g! / 255, b: b! / 255 }, args.alpha);
    }
    case "hsl":
    case "hsla": {
      const args = colorArgs(body);
      if (args === undefined) return undefined;
      const h = hue(args.channels[0]!);
      const s = channel(args.channels[1]!, 100) / 100;
      const l = channel(args.channels[2]!, 100) / 100;
      return withAlpha(hslToRgb(h, s, l), args.alpha);
    }
    case "oklch": {
      const args = colorArgs(body);
      if (args === undefined) return undefined;
      const L = channel(args.channels[0]!, 1);
      const C = channel(args.channels[1]!, 0.4);
      const H = hue(args.channels[2]!);
      return withAlpha(oklabToRgb(oklchToOklab({ L, C, H })), args.alpha);
    }
    case "oklab": {
      const args = colorArgs(body);
      if (args === undefined) return undefined;
      const L = channel(args.channels[0]!, 1);
      const a = channel(args.channels[1]!, 0.4);
      const b = channel(args.channels[2]!, 0.4);
      return withAlpha(oklabToRgb({ L, a, b }), args.alpha);
    }
    case "color-mix":
      return parseColorMix(body, lookup, depth);
    default:
      return undefined;
  }
}

function parseHex(hex: string): Rgba | undefined {
  if (!/^[0-9a-f]+$/i.test(hex)) return undefined;
  const full =
    hex.length === 3 || hex.length === 4
      ? [...hex].map((c) => c + c).join("")
      : hex;
  if (full.length !== 6 && full.length !== 8) return undefined;
  const at = (i: number) => parseInt(full.slice(i, i + 2), 16) / 255;
  return { r: at(0), g: at(2), b: at(4), a: full.length === 8 ? at(6) : 1 };
}

/** `r g b / a` or `r, g, b, a` → the three channels and the alpha text. */
function colorArgs(
  body: string,
): { channels: string[]; alpha: string | undefined } | undefined {
  const [main, slashAlpha] = splitTopLevel(body, "/");
  const parts = main!.includes(",")
    ? splitTopLevel(main!, ",").map((p) => p.trim())
    : main!.trim().split(/\s+/);
  if (parts.length < 3 || parts.length > 4) return undefined;
  if (parts.some((p) => p === "none" || !/^-?[0-9.]/.test(p))) return undefined;
  return {
    channels: parts.slice(0, 3),
    alpha: slashAlpha?.trim() ?? parts[3],
  };
}

/** A hue in degrees, normalised to [0, 360): `deg` or bare, `turn`, `rad`, `grad`. */
function hue(text: string): number {
  const m = /^(-?[0-9.]+)(deg|turn|rad|grad)?$/.exec(text.trim());
  if (m === null) return NaN;
  const n = parseFloat(m[1]!);
  const deg =
    m[2] === "turn"
      ? n * 360
      : m[2] === "rad"
        ? (n * 180) / Math.PI
        : m[2] === "grad"
          ? n * 0.9
          : n;
  return ((deg % 360) + 360) % 360;
}

/** A number or a percentage of `full`. */
function channel(text: string, full: number): number {
  const t = text.trim();
  return t.endsWith("%") ? (parseFloat(t) / 100) * full : parseFloat(t);
}

function withAlpha(
  rgb: { r: number; g: number; b: number },
  alpha: string | undefined,
): Rgba {
  return { ...rgb, a: alpha === undefined ? 1 : channel(alpha, 1) };
}

/** Split on `sep` outside parentheses. */
function splitTopLevel(text: string, sep: string): string[] {
  const out: string[] = [];
  let depth = 0;
  let start = 0;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (c === "(") depth++;
    else if (c === ")") depth--;
    else if (c === sep && depth === 0) {
      out.push(text.slice(start, i));
      start = i + 1;
    }
  }
  out.push(text.slice(start));
  return out;
}

function parseColorMix(
  body: string,
  lookup: VarLookup,
  depth: number,
): Rgba | undefined {
  const [space, first, second] = splitTopLevel(body, ",").map((p) => p.trim());
  if (space === undefined || first === undefined || second === undefined) {
    return undefined;
  }
  const spaceMatch = /^in\s+([a-z-]+)\s*(.*)$/i.exec(space);
  // A hue interpolation method (`longer hue`) is not mixed here: unmeasurable
  // rather than the shorter-hue answer.
  if (spaceMatch === null || spaceMatch[2] !== "") return undefined;
  const spaceName = spaceMatch[1]!.toLowerCase();
  const item = (text: string) => {
    const after = /\s+(-?[0-9.]+)%$/.exec(text);
    if (after !== null) {
      return {
        color: text.slice(0, after.index),
        pct: parseFloat(after[1]!) / 100,
      };
    }
    const before = /^(-?[0-9.]+)%\s+/.exec(text);
    return before === null
      ? { color: text, pct: undefined }
      : {
          color: text.slice(before[0].length),
          pct: parseFloat(before[1]!) / 100,
        };
  };
  const a = item(first);
  const b = item(second);
  const ca = parseColor(a.color, lookup, depth + 1);
  const cb = parseColor(b.color, lookup, depth + 1);
  if (ca === undefined || cb === undefined) return undefined;
  let pa = a.pct;
  let pb = b.pct;
  if (pa === undefined && pb === undefined) pa = pb = 0.5;
  else if (pa === undefined) pa = 1 - pb!;
  else if (pb === undefined) pb = 1 - pa;
  const sum = pa + pb!;
  if (sum <= 0) return undefined;
  // Percentages summing under 100% scale the result's alpha (CSS Color 5).
  const alphaScale = Math.min(1, sum);
  const wa = pa / sum;
  const wb = pb! / sum;
  const alpha = ca.a * wa + cb.a * wb;
  // Premultiplied interpolation, as CSS mixes.
  const pre = (x: number[], al: number) => x.map((n) => n * al);
  const unpre = (x: number[]) =>
    alpha === 0 ? x.map(() => 0) : x.map((n) => n / alpha);
  const mix = (xa: number[], xb: number[]) =>
    unpre(pre(xa, ca.a).map((n, i) => n * wa + pre(xb, cb.a)[i]! * wb));
  let rgb: { r: number; g: number; b: number };
  switch (spaceName) {
    case "srgb": {
      const [r, g, bl] = mix([ca.r, ca.g, ca.b], [cb.r, cb.g, cb.b]);
      rgb = { r: r!, g: g!, b: bl! };
      break;
    }
    case "srgb-linear": {
      const lin = (c: Rgba) => [toLinear(c.r), toLinear(c.g), toLinear(c.b)];
      const [r, g, bl] = mix(lin(ca), lin(cb)).map(fromLinear);
      rgb = { r: r!, g: g!, b: bl! };
      break;
    }
    case "oklab": {
      const la = rgbToOklab(ca);
      const lb = rgbToOklab(cb);
      const [L, aa, bb] = mix([la.L, la.a, la.b], [lb.L, lb.a, lb.b]);
      rgb = oklabToRgb({ L: L!, a: aa!, b: bb! });
      break;
    }
    case "oklch": {
      const la = oklabToOklch(rgbToOklab(ca));
      const lb = oklabToOklch(rgbToOklab(cb));
      // A transparent or grey side takes the other's hue (CSS "missing" hue).
      const ha = ca.a === 0 || la.C < 1e-4 ? lb.H : la.H;
      const hb = cb.a === 0 || lb.C < 1e-4 ? la.H : lb.H;
      let dh = hb - ha;
      if (dh > 180) dh -= 360;
      if (dh < -180) dh += 360;
      const [L, C] = mix([la.L, la.C], [lb.L, lb.C]);
      rgb = oklabToRgb(oklchToOklab({ L: L!, C: C!, H: ha + dh * wb }));
      break;
    }
    default:
      return undefined;
  }
  return { ...rgb, a: alpha * alphaScale };
}

function hslToRgb(h: number, s: number, l: number) {
  const k = (n: number) => (n + h / 30) % 12;
  const a = s * Math.min(l, 1 - l);
  const f = (n: number) =>
    l - a * Math.max(-1, Math.min(k(n) - 3, Math.min(9 - k(n), 1)));
  return { r: f(0), g: f(8), b: f(4) };
}

function toLinear(c: number): number {
  const s = Math.sign(c);
  const x = Math.abs(c);
  return s * (x <= 0.04045 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4);
}

function fromLinear(c: number): number {
  const s = Math.sign(c);
  const x = Math.abs(c);
  return s * (x <= 0.0031308 ? x * 12.92 : 1.055 * x ** (1 / 2.4) - 0.055);
}

export interface Oklab {
  L: number;
  a: number;
  b: number;
}

export interface Oklch {
  L: number;
  C: number;
  H: number;
}

export function rgbToOklab(c: { r: number; g: number; b: number }): Oklab {
  const r = toLinear(c.r);
  const g = toLinear(c.g);
  const b = toLinear(c.b);
  const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b);
  const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b);
  const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
  return {
    L: 0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s,
    a: 1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s,
    b: 0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s,
  };
}

export function oklabToRgb(c: Oklab): { r: number; g: number; b: number } {
  const l = (c.L + 0.3963377774 * c.a + 0.2158037573 * c.b) ** 3;
  const m = (c.L - 0.1055613458 * c.a - 0.0638541728 * c.b) ** 3;
  const s = (c.L - 0.0894841775 * c.a - 1.291485548 * c.b) ** 3;
  return {
    r: fromLinear(4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s),
    g: fromLinear(-1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s),
    b: fromLinear(-0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s),
  };
}

export function oklabToOklch(c: Oklab): Oklch {
  const H = (Math.atan2(c.b, c.a) * 180) / Math.PI;
  return { L: c.L, C: Math.hypot(c.a, c.b), H: H < 0 ? H + 360 : H };
}

export function oklchToOklab(c: Oklch): Oklab {
  const h = (c.H * Math.PI) / 180;
  return { L: c.L, a: c.C * Math.cos(h), b: c.C * Math.sin(h) };
}

const clamp01 = (x: number) => Math.min(1, Math.max(0, x));

function inGamut(c: { r: number; g: number; b: number }): boolean {
  const e = 1e-4;
  return [c.r, c.g, c.b].every((x) => x >= -e && x <= 1 + e);
}

/** WCAG relative luminance of an opaque colour (channels clamped to the sRGB gamut, as a screen shows it). */
function luminance(c: { r: number; g: number; b: number }): number {
  const [r, g, b] = [c.r, c.g, c.b].map((x) => toLinear(clamp01(x)));
  return 0.2126 * r! + 0.7152 * g! + 0.0722 * b!;
}

/** `top` drawn over `under` (source-over); `under`'s own alpha is ignored. */
export function composite(top: Rgba, under: Rgba): Rgba {
  const a = top.a;
  return {
    r: top.r * a + under.r * (1 - a),
    g: top.g * a + under.g * (1 - a),
    b: top.b * a + under.b * (1 - a),
    a: 1,
  };
}

/** WCAG 2 contrast ratio of `fg` drawn on the opaque `bg` (1..21). */
export function contrastRatio(fg: Rgba, bg: Rgba): number {
  const seen = fg.a < 1 ? composite(fg, bg) : fg;
  const l1 = luminance(seen);
  const l2 = luminance(bg);
  return (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05);
}

/** The colour at lightness `L`, its chroma reduced until it is in the sRGB gamut. */
function atLightness(base: Oklch, L: number) {
  let lo = 0;
  let hi = base.C;
  const rgbAt = (C: number) => oklabToRgb(oklchToOklab({ L, C, H: base.H }));
  if (inGamut(rgbAt(hi))) return { C: hi, rgb: rgbAt(hi) };
  // 14 halvings: chroma to ~2e-5 of its value, far under a visible step.
  for (let i = 0; i < 14; i++) {
    const mid = (lo + hi) / 2;
    if (inGamut(rgbAt(mid))) lo = mid;
    else hi = mid;
  }
  return { C: lo, rgb: rgbAt(lo) };
}

function oklchCss(L: number, C: number, H: number, a: number): string {
  const n = (x: number, d: number) => Number(x.toFixed(d)).toString();
  const alpha = a < 1 ? ` / ${n(a, 3)}` : "";
  return `oklch(${n(L, 3)} ${n(C, 3)} ${n(H, 1)}${alpha})`;
}

/**
 * `fg`, moved in lightness (hue kept, chroma kept where the gamut allows) by
 * the least amount that makes it read on every surface at that surface's `min` — lighter
 * or darker, whichever is the smaller move. `undefined` when no lightness
 * reaches it on all of them (surfaces on both sides of it).
 */
export function liftToContrast(
  fg: Rgba,
  surfaces: readonly { color: Rgba; min: number }[],
): { css: string; color: Rgba } | undefined {
  const base = oklabToOklch(rgbToOklab(fg));
  const reads = (L: number) => {
    const { rgb } = atLightness(base, L);
    const c = { ...rgb, a: fg.a };
    // A hair above the floor, so rounding the written value cannot drop below it.
    return surfaces.every((s) => contrastRatio(c, s.color) >= s.min * 1.01);
  };
  const search = (to: number): number | undefined => {
    if (!reads(to)) return undefined;
    let near = base.L;
    let far = to;
    // 16 halvings: lightness to ~1.5e-5, under the written value's 3 decimals.
    for (let i = 0; i < 16; i++) {
      const mid = (near + far) / 2;
      if (reads(mid)) far = mid;
      else near = mid;
    }
    return far;
  };
  const candidates = [search(1), search(0)].filter(
    (L): L is number => L !== undefined,
  );
  if (candidates.length === 0) return undefined;
  const L = candidates.reduce((best, x) =>
    Math.abs(x - base.L) < Math.abs(best - base.L) ? x : best,
  );
  const { C } = atLightness(base, L);
  const css = oklchCss(L, C, base.H, fg.a);
  return { css, color: parseColor(css)! };
}

/** How far apart two colours look: Euclidean distance in Oklab (ΔE OK; ~0.02 is a just-noticeable step). */
export function deltaEOk(x: Rgba, y: Rgba): number {
  const a = rgbToOklab(x);
  const b = rgbToOklab(y);
  return Math.hypot(a.L - b.L, a.a - b.a, a.b - b.b);
}
