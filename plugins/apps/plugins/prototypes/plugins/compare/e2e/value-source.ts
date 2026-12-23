// Where the app's value of a measured property comes from — so a row that is
// off says which theme setting decides it, not just by how much.
//
// A row like `padding-left 4 vs 10` sent agents to hand CSS even when a token
// group already owned that padding. So for each app entry, in the same pause
// as its measurement, the run reads the CSS declaration that wins for each
// property (./cascade.ts), takes the part of it that sets
// the measured longhand (`padding: var(--py) var(--px)` → `var(--px)` for
// padding-left), follows its `var(--x)`s through their own declarations
// (resolved where the declaration sits, a fallback taken when the var is not
// set), and names the token group that declares each var (`defineTokenGroup`,
// read statically from the checkout — token-usage's reader).
//
// The answer is one of:
// - `token` — the value IS a token, set by the theme (`:root`, `.dark`,
//   `[data-theme-scope]`): a theme setting;
// - `overridden` — the value is a token, but the app's own CSS sets the
//   token's value here, not the theme: a hand override;
// - `derived` — an expression over tokens (`calc(var(--spacing) * 2.5)`,
//   Tailwind's `px-2.5`, a type role's `max(…, var(--line-height-control) …)`):
//   no token holds this value alone;
// - `literal` — a value no token feeds (`10px` in the app's own CSS): a gap;
// - `none` — no author declaration, or only a reset (`@layer base`, `*`): the
//   browser's default, or (a box) the layout.

import type { CDPSession } from "playwright";
import { listCandidateSources } from "@plugins/framework/plugins/tooling/plugins/checks/core";
import { tokenGroupsDeclaredIn } from "@plugins/plugin-meta/plugins/token-usage/core";

// --- CDP shapes (the parts read here) ----------------------------------------

export interface CdpProperty {
  name: string;
  value: string;
  important?: boolean;
  disabled?: boolean;
  parsedOk?: boolean;
  /** Present for a declaration as written; absent for a longhand Blink expanded from a shorthand. */
  range?: unknown;
  text?: string;
}
export interface CdpStyle {
  cssProperties: CdpProperty[];
}
export interface CdpRuleMatch {
  rule: {
    origin: string;
    selectorList: { text: string };
    style: CdpStyle;
    /** The `@layer`s the rule sits in, outermost first. */
    layers?: { text: string }[];
  };
}
export interface CdpMatched {
  inlineStyle?: CdpStyle;
  attributesStyle?: CdpStyle;
  matchedCSSRules?: CdpRuleMatch[];
  /** The ancestors' styles, the nearest first. */
  inherited?: { inlineStyle?: CdpStyle; matchedCSSRules?: CdpRuleMatch[] }[];
}

// --- which declarations set a property ------------------------------------

export const SIDES = ["top", "right", "bottom", "left"] as const;
export type Side = (typeof SIDES)[number];
/** Logical names for a side, the page being left-to-right, top-to-bottom. */
const LOGICAL: Record<
  Side,
  { axis: "block" | "inline"; edge: "start" | "end" }
> = {
  top: { axis: "block", edge: "start" },
  right: { axis: "inline", edge: "end" },
  bottom: { axis: "block", edge: "end" },
  left: { axis: "inline", edge: "start" },
};

/** What a measured prop is, for finding the declarations that set it. */
type Aspect =
  | { kind: "simple"; names: string[] }
  | { kind: "box"; box: "padding" | "margin"; side: Side }
  | { kind: "border"; part: "width" | "style" | "color"; side: Side }
  | { kind: "radius" }
  | { kind: "gap"; axis: "row" | "column" };

function aspectOf(prop: string, borderSide: Side): Aspect | null {
  const pad = /^(padding|margin)-(top|right|bottom|left)$/.exec(prop);
  if (pad)
    return {
      kind: "box",
      box: pad[1] as "padding" | "margin",
      side: pad[2] as Side,
    };
  const bw = /^border-(top|right|bottom|left)-width$/.exec(prop);
  if (bw) return { kind: "border", part: "width", side: bw[1] as Side };
  switch (prop) {
    case "border-style":
      return { kind: "border", part: "style", side: borderSide };
    case "border-color":
      return { kind: "border", part: "color", side: borderSide };
    case "border-radius":
      return { kind: "radius" };
    case "row-gap":
      return { kind: "gap", axis: "row" };
    case "column-gap":
      return { kind: "gap", axis: "column" };
    case "width":
      return { kind: "simple", names: ["width", "inline-size"] };
    case "height":
      return { kind: "simple", names: ["height", "block-size"] };
    // The bounds a box can be held at: what decides a height or width its
    // own declaration does not.
    case "min-height":
      return { kind: "simple", names: ["min-height", "min-block-size"] };
    case "max-height":
      return { kind: "simple", names: ["max-height", "max-block-size"] };
    case "min-width":
      return { kind: "simple", names: ["min-width", "min-inline-size"] };
    case "max-width":
      return { kind: "simple", names: ["max-width", "max-inline-size"] };
    case "font-size":
    case "font-weight":
    case "line-height":
    case "font-family":
      return { kind: "simple", names: [prop, "font"] };
    case "background-color":
      return { kind: "simple", names: ["background-color", "background"] };
    case "letter-spacing":
    case "text-transform":
    case "color":
    case "box-shadow":
    case "opacity":
      return { kind: "simple", names: [prop] };
    default:
      // x, y: where layout put the box — no one declaration.
      return null;
  }
}

/** Every property name whose declaration can set the aspect. */
function namesOf(a: Aspect): string[] {
  switch (a.kind) {
    case "simple":
      return a.names;
    case "box": {
      const { axis, edge } = LOGICAL[a.side];
      return [
        `${a.box}-${a.side}`,
        `${a.box}-${axis}-${edge}`,
        `${a.box}-${axis}`,
        a.box,
      ];
    }
    case "border": {
      const { axis, edge } = LOGICAL[a.side];
      return [
        `border-${a.side}-${a.part}`,
        `border-${axis}-${edge}-${a.part}`,
        `border-${axis}-${a.part}`,
        `border-${a.part}`,
        `border-${a.side}`,
        `border-${axis}-${edge}`,
        `border-${axis}`,
        "border",
      ];
    }
    case "radius":
      return [
        "border-top-left-radius",
        "border-start-start-radius",
        "border-radius",
      ];
    case "gap":
      return [`${a.axis}-gap`, `grid-${a.axis}-gap`, "gap", "grid-gap"];
  }
}

/** `value` split at top-level whitespace (never inside parentheses). */
export function splitTopLevel(value: string, sep = /\s/): string[] {
  const out: string[] = [];
  let depth = 0;
  let cur = "";
  for (const ch of value.trim()) {
    if (ch === "(") depth++;
    if (ch === ")") depth--;
    if (depth === 0 && sep.test(ch)) {
      if (cur !== "") out.push(cur);
      cur = "";
    } else cur += ch;
  }
  if (cur !== "") out.push(cur);
  return out;
}

const BORDER_STYLES = new Set([
  "none",
  "hidden",
  "dotted",
  "dashed",
  "solid",
  "double",
  "groove",
  "ridge",
  "inset",
  "outset",
]);
const isLength = (t: string): boolean =>
  /^-?[\d.]+[a-z%]*$/i.test(t) ||
  /^(thin|medium|thick)$/i.test(t) ||
  /^(calc|min|max|clamp)\(/i.test(t);

/** The 1–4 value box rule: which value sets `side`. */
function boxValue(tokens: string[], side: Side): string | null {
  const i = SIDES.indexOf(side);
  const n = tokens.length;
  if (n < 1 || n > 4) return null;
  const pick = n === 1 ? 0 : n === 2 ? i % 2 : n === 3 ? (i === 3 ? 1 : i) : i;
  return tokens[pick] ?? null;
}

/**
 * The part of a declaration that sets the aspect: the declaration's whole
 * value for a longhand, the side's value of a box shorthand, the component of
 * a `border` shorthand. Null when the parts cannot be told apart (a `font`
 * shorthand, two vars in a `border` with one slot left): the whole value is
 * then judged.
 */
export function componentOf(
  a: Aspect,
  name: string,
  value: string,
): string | null {
  const tokens = splitTopLevel(value);
  if (tokens.length <= 1) return value.trim();
  const twoEnds = (edge: "start" | "end"): string | null =>
    tokens.length > 2
      ? null
      : (tokens[edge === "start" || tokens.length === 1 ? 0 : 1] ?? null);
  switch (a.kind) {
    case "simple":
      return a.names[0] === name ? value.trim() : null;
    case "box": {
      if (name === a.box) return boxValue(tokens, a.side);
      if (name === `${a.box}-${LOGICAL[a.side].axis}`) {
        return twoEnds(LOGICAL[a.side].edge);
      }
      return value.trim();
    }
    case "gap":
      if (name === "gap" || name === "grid-gap") {
        return tokens.length > 2
          ? null
          : (tokens[a.axis === "row" ? 0 : tokens.length - 1] ?? null);
      }
      return value.trim();
    case "radius":
      if (name === "border-radius") {
        return splitTopLevel(splitTopLevel(value, /\//)[0] ?? "")[0] ?? null;
      }
      return value.trim();
    case "border": {
      const { axis, edge } = LOGICAL[a.side];
      if (name === `border-${a.part}`) return boxValue(tokens, a.side);
      if (name === `border-${axis}-${a.part}`) return twoEnds(edge);
      if (name.endsWith(`-${a.part}`)) return value.trim();
      // A `border` / `border-<side>` shorthand: width, style and colour in
      // any order. A var could be any of them: vars fill the slots no plain
      // token took, in the written order width, style, colour.
      const slots: Record<"width" | "style" | "color", string | null> = {
        width: null,
        style: null,
        color: null,
      };
      const vars: string[] = [];
      for (const t of tokens) {
        if (/^var\(/i.test(t)) vars.push(t);
        else if (BORDER_STYLES.has(t.toLowerCase())) slots.style = t;
        else if (isLength(t)) slots.width = t;
        else slots.color = t;
      }
      const open = (["width", "style", "color"] as const).filter(
        (k) => slots[k] === null,
      );
      if (vars.length > open.length) return null;
      // One var, two slots open: which one it fills is not written.
      if (vars.length > 0 && vars.length < open.length) {
        return slots[a.part] ?? null;
      }
      open.forEach((k, i) => (slots[k] = vars[i] ?? null));
      return slots[a.part];
    }
  }
}

/** Properties an element takes from its parent when nothing declares them on it. */
export const INHERITED: ReadonlySet<string> = new Set([
  "font-size",
  "font-weight",
  "line-height",
  "font-family",
  "letter-spacing",
  "text-transform",
  "color",
]);

// --- the winning declaration -----------------------------------------------

export interface Declaration {
  name: string;
  value: string;
  /** The rule's selector, `style attribute`, or `<selector> (inherited)`. */
  where: string;
}

interface Block {
  style: CdpStyle;
  where: string;
  userAgent: boolean;
  /** A reset rule: Tailwind's preflight (`@layer base`) or a `*` rule. */
  reset: boolean;
  /** The rule's layer path; null when unlayered. */
  layer: string | null;
  inline: boolean;
}

/** The declaration that wins on one element. */
export interface Winner extends Declaration {
  /** The browser's own stylesheet sets it. */
  userAgent: boolean;
  reset: boolean;
}

/** An element's cascade and its ancestors': who sets what, read off the page (./cascade.ts). */
export interface Cascade {
  /** Levels: 0 is the element, n its n-th ancestor. */
  depth: number;
  /** The declaration that wins at `level` among those of any of `names`; null when nothing declares one. */
  winner(level: number, names: readonly string[]): Winner | null;
}

interface Found extends Winner {
  /** 0 = the element, n = its n-th ancestor (CDP `inherited[n-1]`). */
  level: number;
}

/** One element's style blocks, lowest precedence first: presentational hints, rules in cascade order, the style attribute. */
function blocksOf(
  m: { inlineStyle?: CdpStyle; matchedCSSRules?: CdpRuleMatch[] },
  attributes: CdpStyle | undefined,
  suffix: string,
): Block[] {
  const plain = { userAgent: false, reset: false, layer: null };
  return [
    ...(attributes
      ? [
          {
            ...plain,
            style: attributes,
            where: `attributes${suffix}`,
            inline: false,
          },
        ]
      : []),
    ...(m.matchedCSSRules ?? []).map((r) => {
      const layer =
        r.rule.layers && r.rule.layers.length > 0
          ? r.rule.layers.map((l) => l.text).join(".")
          : null;
      const selector = r.rule.selectorList.text;
      return {
        style: r.rule.style,
        where: `${selector}${suffix}`,
        userAgent: r.rule.origin === "user-agent",
        reset:
          (layer !== null && /(^|\.)(base|preflight|reset)$/.test(layer)) ||
          /^\s*\*/.test(selector),
        layer,
        inline: false,
      };
    }),
    ...(m.inlineStyle
      ? [
          {
            ...plain,
            style: m.inlineStyle,
            where: `style attribute${suffix}`,
            inline: true,
          },
        ]
      : []),
  ];
}

/**
 * The declaration that wins among `blocks` for any of `names`. Normal
 * declarations: the last one (blocks come in cascade order, layers included).
 * `!important` ones beat every normal one, and among them the order turns
 * over: the style attribute's first, then a layered one over an unlayered
 * one, an earlier layer over a later one, and the last one within a layer.
 * Inside a block the declarations are read as written (a longhand Blink
 * expanded out of a shorthand is skipped: its shorthand is read instead).
 */
function winnerIn(
  blocks: readonly Block[],
  names: readonly string[],
): Winner | null {
  let normal: Winner | null = null;
  let important: { d: Winner; rank: number } | null = null;
  const layerOrder: string[] = [];
  for (const b of blocks) {
    if (b.layer !== null && !layerOrder.includes(b.layer)) {
      layerOrder.push(b.layer);
    }
    const props = b.style.cssProperties;
    const written = props.some((p) => p.range !== undefined)
      ? props.filter((p) => p.range !== undefined)
      : props;
    for (const p of written) {
      if (p.disabled || p.parsedOk === false || !names.includes(p.name))
        continue;
      const d = {
        name: p.name,
        value: p.value.replace(/\s*!important\s*$/, ""),
        where: b.where,
        userAgent: b.userAgent,
        reset: b.reset,
      };
      if (!p.important) {
        normal = d;
        continue;
      }
      // Higher wins: the style attribute, then layers earliest-first, then unlayered.
      const rank = b.inline
        ? Number.MAX_SAFE_INTEGER
        : b.layer === null
          ? 0
          : 1_000_000 - layerOrder.indexOf(b.layer);
      if (important === null || rank >= important.rank) {
        important = { d, rank };
      }
    }
  }
  return important?.d ?? normal;
}

/** The cascade CDP answered for one element (`CSS.getMatchedStylesForNode`): what ./cascade.ts is checked against. */
export function cdpCascade(m: CdpMatched): Cascade {
  const levels = [
    blocksOf(m, m.attributesStyle, ""),
    ...(m.inherited ?? []).map((anc) =>
      blocksOf(anc, undefined, " (inherited)"),
    ),
  ];
  return {
    depth: levels.length,
    winner: (level, names) => winnerIn(levels[level] ?? [], names),
  };
}

/**
 * The declaration that sets `names` on the element `c` was read for, looking
 * from `from` (0 = the element itself) outwards: the nearest level declaring
 * it, an inherited property (or a custom property) going on past levels that
 * do not, and `inherit` (or, for an inherited property, `unset` / `revert`)
 * handing over to the next level. Null when nothing does, `initial` is
 * declared, or the browser's own stylesheet wins.
 */
export function declarationAt(
  c: Cascade,
  names: readonly string[],
  inherits: boolean,
  from = 0,
): Found | null {
  for (let level = from; level < c.depth; level++) {
    const d = c.winner(level, names);
    if (d === null) {
      if (!inherits) return null;
      continue;
    }
    if (d.userAgent) return null;
    const kw = d.value.trim().toLowerCase();
    if (kw === "inherit") continue;
    if (
      inherits &&
      (kw === "unset" || kw === "revert" || kw === "revert-layer")
    )
      continue;
    if (kw === "initial" || kw === "unset" || kw === "revert") return null;
    return { ...d, level };
  }
  return null;
}

/** The custom properties a value reads, in order (`var(--a, var(--b))` → a, b). */
export function varsIn(value: string): string[] {
  return [...value.matchAll(/var\(\s*(--[\w-]+)/g)].map((x) => x[1] as string);
}

/** A value that is one `var()` and nothing else: its name and fallback. */
export function bareVar(
  value: string,
): { name: string; fallback: string | null } | null {
  const v = value.trim();
  const head = /^var\(\s*(--[\w-]+)\s*/.exec(v);
  if (!head) return null;
  // The `)` closing this var() must be the value's last character.
  let depth = 0;
  for (let i = 3; i < v.length; i++) {
    if (v[i] === "(") depth++;
    else if (v[i] === ")" && --depth === 0) {
      if (i !== v.length - 1) return null;
      const rest = v.slice(head[0].length, i).trim();
      return {
        name: head[1] as string,
        fallback: rest.startsWith(",") ? rest.slice(1).trim() : null,
      };
    }
  }
  return null;
}

// --- the token groups ------------------------------------------------------

export interface TokenOwner {
  group: string;
  /** The declaring file, repo-relative. */
  file: string;
}

/**
 * Every token var → the group declaring it, read from this checkout's sources
 * the way the cross-refs facet reads them (`tokenGroupsDeclaredIn`), listed by
 * checks' candidate lister — so a group added on this branch, committed or
 * not, counts.
 */
export async function loadTokenOwners(): Promise<Map<string, TokenOwner>> {
  const files = await listCandidateSources({
    grepArg: "defineTokenGroup(",
    fixed: true,
    pathspecs: ["plugins/**/*.ts", "plugins/**/*.tsx"],
  });
  const owners = new Map<string, TokenOwner>();
  for (const { rel, src } of files) {
    if (/\.test\.tsx?$/.test(rel)) continue;
    for (const g of tokenGroupsDeclaredIn(src, rel)) {
      for (const v of g.vars) owners.set(v, { group: g.id, file: rel });
    }
  }
  return owners;
}

// --- one property's source -------------------------------------------------

interface TokenRef {
  token: string;
  owner: TokenOwner;
}

export type ValueSource = (
  | {
      kind: "token";
      declaration: Declaration;
      token: string;
      owner: TokenOwner;
      /** The vars followed to reach the token, outermost first (`--local`, `--space-sm`). */
      via: string[];
      /** Where the token's value is set (the theme's `:root` / scope rule). */
      setAt: string | null;
    }
  | {
      kind: "overridden";
      declaration: Declaration;
      token: string;
      owner: TokenOwner;
      via: string[];
      /** The app's own rule setting the token's value here, and that value. */
      setAt: Declaration;
    }
  | { kind: "derived"; declaration: Declaration; tokens: TokenRef[] }
  | { kind: "literal"; declaration: Declaration; unowned: string[] }
  | { kind: "none"; reset: Declaration | null }
) & {
  /** `border-color: currentColor` and the like: the declaration that pointed at `color`. */
  through?: Declaration;
  /**
   * The element paints nothing of this prop (a clear fill, no border on that
   * side) and an ancestor draws what is seen there: that element, and where
   * ITS value comes from — the setting to change, or the element to map.
   */
  paintedBy?: { element: string; source: ValueSource };
  /**
   * A height or width: what decides it — a min / max bound (the source above
   * is then that bound's declaration), or the flow (its declared size, else
   * its content) — with the content box and the padding and border around it.
   */
  size?: {
    prop: string;
    by: "min" | "max" | "flow";
    content: number;
    padding: string;
    border: string;
  };
};

/** The spacing scale: a vocabulary parts pick a step of, never one part's setting. */
export const SCALE = /^--spac(e-|ing$)/;

/** Tokens a source's value depends on that a theme can set for this part (the scale, and global factors, aside). */
export function settingsOf(s: ValueSource): TokenRef[] {
  const all =
    s.kind === "token"
      ? [{ token: s.token, owner: s.owner }]
      : s.kind === "derived"
        ? s.tokens
        : [];
  return all.some((t) => SCALE.test(t.token)) ? [] : all;
}

/**
 * Every setting a value reads, one the app's own CSS sets over included, the
 * spacing scale (a vocabulary, no setting of one part) left out: what
 * a claim that no setting draws the mock's value answers for (./gap-claims.ts).
 */
export const settingsReadBy = (s: ValueSource): string[] =>
  (s.kind === "overridden" || s.kind === "token"
    ? [s.token]
    : s.kind === "derived"
      ? s.tokens.map((t) => t.token)
      : []
  ).filter((t) => !SCALE.test(t));

/** A rule the theme engine writes token values into. */
const isThemeRule = (where: string): boolean =>
  /:root|\.dark\b|\[data-theme-scope|\[data-color-scheme/.test(where);

/**
 * Where the value of `prop` on the element `c` was read for comes from.
 * `borderSide` is the side a border's style and colour were read off (the
 * widest). Null for a prop no declaration sets (x, y).
 */
export function sourceOf(
  c: Cascade,
  prop: string,
  owners: ReadonlyMap<string, TokenOwner>,
  borderSide: Side = "top",
): ValueSource | null {
  const aspect = aspectOf(prop, borderSide);
  if (!aspect) return null;
  const found = declarationAt(c, namesOf(aspect), INHERITED.has(prop));
  if (!found) return { kind: "none", reset: null };
  const declaration: Declaration = {
    name: found.name,
    value: found.value,
    where: found.where,
  };
  if (found.reset) return { kind: "none", reset: declaration };
  const part = componentOf(aspect, found.name, found.value) ?? found.value;
  if (prop !== "color" && part.trim().toLowerCase() === "currentcolor") {
    const ink = sourceOf(c, "color", owners);
    return ink && { ...ink, through: declaration };
  }
  return judge(c, owners, declaration, part, found.level, []);
}

/** Every name list `sourceOf` looks up for `prop`, before any `var()` is followed. */
export function lookupsOf(prop: string, borderSide: Side = "top"): string[][] {
  const aspect = aspectOf(prop, borderSide);
  // `currentColor` hands over to the ink.
  return aspect ? [namesOf(aspect), ["color"]] : [];
}

/**
 * The theme tokens that pick which branch a value takes: a declaration
 * dispatching on `style(--role-pick: …)` whose var is set, where the element
 * sits, from a token (`--role-pick: var(--list-title-role, label)`).
 */
export function themePicks(
  c: Cascade,
  s: ValueSource,
  owners: ReadonlyMap<string, TokenOwner>,
): TokenRef[] {
  if (s.kind === "none") return [];
  const out: TokenRef[] = [];
  for (const [, name] of s.declaration.value.matchAll(
    /style\(\s*(--[\w-]+)/g,
  )) {
    const set = declarationAt(c, [name!], true);
    const token = set ? bareVar(set.value)?.name : name;
    const owner = token === undefined ? undefined : owners.get(token);
    if (token !== undefined && owner && !out.some((t) => t.token === token))
      out.push({ token, owner });
  }
  return out;
}

/** Judge `value` (read at `level`): a token, an override, derived, or a literal. */
function judge(
  c: Cascade,
  owners: ReadonlyMap<string, TokenOwner>,
  declaration: Declaration,
  value: string,
  level: number,
  via: string[],
): ValueSource {
  const bare = bareVar(value);
  if (bare && via.length < 8) {
    const path = [...via, bare.name];
    // Vars inherit: resolved from where the declaration reading it sits.
    const set = declarationAt(c, [bare.name], true, level);
    const owner = owners.get(bare.name);
    if (owner) {
      if (set && !isThemeRule(set.where)) {
        return {
          kind: "overridden",
          declaration,
          token: bare.name,
          owner,
          via: path,
          setAt: { name: set.name, value: set.value, where: set.where },
        };
      }
      return {
        kind: "token",
        declaration,
        token: bare.name,
        owner,
        via: path,
        setAt: set?.where ?? null,
      };
    }
    if (set) return judge(c, owners, declaration, set.value, set.level, path);
    // Not set: the fallback is the value.
    if (bare.fallback !== null) {
      return judge(c, owners, declaration, bare.fallback, level, path);
    }
    return { kind: "literal", declaration, unowned: [bare.name] };
  }
  // An expression: every token it reads, through the vars it reads.
  const tokens: TokenRef[] = [];
  const unowned: string[] = [];
  const seen = new Set<string>();
  const visit = (v: string, at: number, depth: number): void => {
    if (depth > 8) return;
    for (const name of varsIn(v)) {
      if (seen.has(name)) continue;
      seen.add(name);
      const owner = owners.get(name);
      if (owner) {
        tokens.push({ token: name, owner });
        continue;
      }
      const set = declarationAt(c, [name], true, at);
      if (set) visit(set.value, set.level, depth + 1);
      else unowned.push(name);
    }
  };
  visit(value, level, 0);
  return tokens.length > 0
    ? { kind: "derived", declaration, tokens }
    : // The vars followed to get here are in no group either.
      { kind: "literal", declaration, unowned: [...via, ...unowned] };
}

const BOX_PROPS = new Set([
  "width",
  "height",
  "min-width",
  "max-width",
  "min-height",
  "max-height",
]);

/** `--a, --b (group "g", file); --c (group "h", file)`, at most 4 names. */
function tokensText(tokens: readonly TokenRef[]): string {
  const byGroup = new Map<string, { owner: TokenOwner; names: string[] }>();
  for (const t of tokens) {
    const g = byGroup.get(t.owner.group) ?? { owner: t.owner, names: [] };
    g.names.push(t.token);
    byGroup.set(t.owner.group, g);
  }
  return [...byGroup.values()]
    .map(({ owner, names }) => {
      const shown = names.slice(0, 4).join(", ");
      const more = names.length > 4 ? ` +${names.length - 4} more` : "";
      return `${shown}${more} (${groupText(owner)})`;
    })
    .join("; ");
}

const groupText = (o: TokenOwner): string => `group "${o.group}", ${o.file}`;

/** One line saying where the app's value comes from and what changing it means. */
export function describeSource(prop: string, s: ValueSource): string {
  if (s.paintedBy) {
    const { paintedBy } = s;
    const own =
      s.kind === "none"
        ? `none declared`
        : `${s.declaration.name}: ${clipValue(s.declaration.value)} (${s.declaration.where})`;
    return `this element draws no ${prop} (${own}): what is seen is drawn by its ancestor ${paintedBy.element} — ${describeOwn(prop, paintedBy.source)}. Point the entry's app side at ${paintedBy.element} (the element matching the mock's), then judge its value`;
  }
  if (s.size) {
    const { size, ...own } = s;
    const box = `content ${size.content} + padding ${size.padding} + border ${size.border}`;
    if (size.by !== "flow") {
      return `the ${size.by}-${size.prop} holds it (${box}, its content needs less): ${describeOwn(`${size.by}-${size.prop}`, own)}`;
    }
    if (own.kind === "none") {
      return `no ${size.prop} declared: its content sets it — ${box}. Judge the children (their sizes, gaps) and the padding, not the box`;
    }
    return describeOwn(prop, own);
  }
  return describeOwn(prop, s);
}

/** The line for the element's own declaration (no painter, no bound). */
function describeOwn(prop: string, s: ValueSource): string {
  const through = s.through
    ? `${s.through.name}: ${clipValue(s.through.value)} (${s.through.where}) → color: `
    : "";
  if (s.kind === "none") {
    const reset = s.reset
      ? ` beyond the reset ${s.reset.name}: ${clipValue(s.reset.value)} (${s.reset.where})`
      : "";
    return BOX_PROPS.has(prop)
      ? `${through}no ${prop} declared${reset}: the layout sizes it (content, padding, flex)`
      : `${through}no ${prop} declared${reset} (the browser's or the reset's default) — no token sets it: a gap to file`;
  }
  const decl = `${through}${s.declaration.name}: ${clipValue(s.declaration.value)} (${s.declaration.where})`;
  const via = (path: string[]): string =>
    path.length > 1 ? ` via ${path.slice(0, -1).join(" → ")}` : "";
  switch (s.kind) {
    case "token":
      return `${decl} → token ${s.token} (${groupText(s.owner)})${via(s.via)} — a theme setting: change it in the theme (it moves every part reading it), or read another token`;
    case "overridden":
      return `${decl} → token ${s.token} (${groupText(s.owner)})${via(s.via)}, but set here by the app's own CSS (${s.setAt.where}: ${clipValue(s.setAt.value)}), not the theme — a hand override`;
    case "derived":
      return `${decl} → computed from ${tokensText(s.tokens)} — no token holds this value alone`;
    case "literal":
      if (BOX_PROPS.has(prop) && s.unowned.length === 0) {
        return `${decl} → a layout rule, no token`;
      }
      return `${decl} → no token${
        s.unowned.length > 0
          ? ` (${s.unowned.join(", ")} in no token group)`
          : ""
      } — a gap to file, unless the component drawing it takes the value from its caller (a prop, a contribution field — an app's mark, an icon, a variant): read the owning plugin's CLAUDE.md for the rule ${s.declaration.where} first`;
  }
}

function clipValue(v: string): string {
  return v.length <= 60 ? v : `${v.slice(0, 59)}…`;
}

/** The matched styles of one node, over a session with CSS enabled. */
export async function matchedStyles(
  cdp: CDPSession,
  nodeId: number,
): Promise<CdpMatched> {
  return (await cdp.send("CSS.getMatchedStylesForNode", {
    nodeId,
  })) as unknown as CdpMatched;
}
