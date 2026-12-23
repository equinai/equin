// What is left to do, as items an agent can act on: every differing aspect
// of a paired element that nobody decided (or only an `open` entry holds),
// grouped by the CHANGE THAT CLOSES IT and ranked by how much it shows.
//
// Collapsed by verdict instead (`type size 13 → 14` on 17 unrelated parts),
// the entries never said what draws any of them: two trials left 156 and 290
// and decided none. So each difference carries a trace (./verdicts.ts: the
// app element and the CSS properties that decide it), the run reads what the
// page declares there (`readTraces`, ./part-metrics.ts) and the change is
// one of, first that applies:
//
// - **another tone** (`tone="faint"`): the theme already holds the mock's ink
//   under another text tone — the theme is right, the element picks the wrong one;
// - **a role the theme picks** (`--list-title-role`), or **another type role**
//   (`variant="label"`) holding the mock's size, weight and line height;
// - **another shared part**: the theme holds the mock's value on a part of the
//   element's own name (`--part-card-shadow`), and it reads something else;
// - **a theme setting**: the token the value reads, when every open difference
//   reading it asks the same of it (asked two ways, no value closes both: the
//   parts must stop sharing it);
// - **a component**: the file whose JSX draws the element (`data-ui-owner`,
//   stamped by the build) — its spacing, its box, what no setting decides.
//
// A declaration is named only when it computes to what is seen: a 123px
// distance is not its parent's 2px gap (`TracedProp.seen`).
//
// Glyphs and words no declaration decides are one item per area; an
// element re-rendered before it was read is said so.
//
// Pure. Tested in ./open-items.test.ts.

import {
  TEXT_TONE_CLASS,
  TYPE_ROLES,
} from "@plugins/primitives/plugins/css/plugins/text/core";
import {
  ASPECTS,
  type Aspect,
  type DiffTrace,
  type TracedProp,
  type TraceValue,
} from "./verdicts";
import {
  sameVerdict,
  verdictKey,
  type OpenPairEntry,
  type PairDifference,
} from "./pair-differences";
import { isAboutPair } from "./decisions";
import {
  SCALE,
  settingsOf,
  type TokenOwner,
  type ValueSource,
} from "./value-source";
import {
  colorDistance,
  colorHex,
  fmtNum,
  type RawColor,
  type Tolerance,
} from "./values";

// --- what the page answers ----------------------------------------------------

/** A token's value where an element reads it. */
export type TokenValue =
  { color: RawColor } | { px: number } | { text: string };

export type TokenValues = ReadonlyMap<string, TokenValue>;

/** One app element to read: the tree node, which element of it, the props. */
export interface TraceRequest {
  key: string;
  node: number;
  on: DiffTrace["on"];
  props: string[];
}

/** The JSX that draws an element: the component (`""`: the stamp names none) and its call site. */
export interface Callsite {
  name: string;
  file: string;
  line: string;
}

/** A theme token whose value picks which branch a declaration takes (`if(style(--role-pick: …))`). */
export interface ThemePick {
  token: string;
  owner: TokenOwner;
}

export type TraceRead =
  | {
      kind: "read";
      /** The element read: `span.text-muted[label]`. */
      element: string;
      /** Its class names: what it says it is (`p-card`, `rounded-card`). */
      classes: string[];
      /** Index into the token values: the theme scope it sits in. */
      root: number;
      /** It carries `owner` itself: that call renders it. Else `owner` is the call around it. */
      stamped: boolean;
      /** The plain element in the source that is this one (`data-source`), in whichever component writes it; null: a library's. */
      source: Callsite | null;
      /** The nearest component drawing it; null: the build stamped none. */
      owner: Callsite | null;
      /** The nearest one written in an app's own folder, when the owner is a shared part. */
      usedAt: Callsite | null;
      props: Record<
        string,
        {
          source: ValueSource | null;
          picks: ThemePick[];
          /** Its computed px; null: not a length. */
          px: number | null;
        }
      >;
    }
  /** The element is no longer in the page (re-rendered since the tree was read). */
  | { kind: "gone" };

const requestKey = (t: { node: number; on: string }): string =>
  `${t.on}-${t.node}`;

/** The elements to read for these differences: one request per element, every prop asked of it. */
export function traceRequests(
  diffs: readonly PairDifference[],
): TraceRequest[] {
  const out = new Map<string, TraceRequest>();
  for (const { trace } of diffs) {
    const key = requestKey(trace);
    const r = out.get(key) ?? {
      key,
      node: trace.node,
      on: trace.on,
      props: [],
    };
    for (const p of trace.props)
      if (!r.props.includes(p.prop)) r.props.push(p.prop);
    out.set(key, r);
  }
  return [...out.values()];
}

/** An open difference, with what the page declares where it is drawn. */
export interface OpenDiff extends PairDifference {
  read: TraceRead;
  /** Every token's value in the theme scope it sits in (at the scope's root: a surface inside setting one again is not seen). */
  values: TokenValues;
}

export function attachReads(arg: {
  diffs: readonly PairDifference[];
  reads: ReadonlyMap<string, TraceRead>;
  tokenValues: readonly TokenValues[];
}): OpenDiff[] {
  return arg.diffs.map((d) => {
    const read = arg.reads.get(requestKey(d.trace));
    if (!read) throw new Error(`open items: ${d.part} was never traced`);
    const values =
      read.kind === "read" ? arg.tokenValues[read.root] : undefined;
    return { ...d, read, values: values ?? new Map() };
  });
}

// --- which tokens hold the mock's value ------------------------------------------

type Tol = Pick<Tolerance, "px" | "de">;

function holds(mock: TraceValue, t: TokenValue | undefined, tol: Tol): boolean {
  if (mock === null || t === undefined) return false;
  if ("color" in mock)
    return (
      "color" in t && (colorDistance(mock.color, t.color) ?? Infinity) <= tol.de
    );
  if ("px" in mock)
    return "px" in t && Math.abs(mock.px - t.px) <= Math.max(0.5, tol.px);
  return "text" in t && t.text === mock.text;
}

/** The words of a name (`--part-card-shadow`, `.p-card`, `CardTitle`), for telling what it is about. */
const wordsOf = (s: string): string[] =>
  s
    .replace(/([a-z])([A-Z])/g, "$1-$2")
    .toLowerCase()
    .split(/[^a-z]+/)
    .filter((w) => w.length > 2 && w !== "part" && w !== "var");

/** The word a token deciding this property carries. */
export function propWord(prop: string): RegExp | null {
  if (prop === "box-shadow") return /shadow/;
  if (prop === "border-radius") return /radius/;
  const side = /^padding-(top|right|bottom|left)$/.exec(prop)?.[1];
  if (side !== undefined)
    return new RegExp(
      `-pad(-${side}|-${side === "left" || side === "right" ? "x" : "y"})?$`,
    );
  if (prop.endsWith("-gap")) return /-gap/;
  return null;
}

const NAMED = 2;

/** The part settings (`--part-<name>-…`) for this property, of a part `component` names, that hold the mock's value. */
function partTokens(
  p: { prop: string; mock: TraceValue },
  component: string,
  values: TokenValues,
  tol: Tol,
): string[] {
  const about = propWord(p.prop);
  if (about === null) return [];
  const nouns = wordsOf(component);
  return [...values]
    .filter(
      ([t, v]) =>
        t.startsWith("--part-") &&
        about.test(t) &&
        nouns.includes(wordsOf(t)[0] ?? "") &&
        holds(p.mock, v, tol),
    )
    .map(([t]) => t)
    .sort((a, b) => a.length - b.length);
}

/**
 * The tokens holding the mock's value that this element could read instead:
 * - a colour: the closest named ones of its kind (a fill never names an ink);
 * - a length or shadow: a step of the scale it reads (`--space-sm` →
 *   `--space-md`), else a setting for this property of a part of the same
 *   name (a `Card`'s shadow → `--part-card-shadow`). Any other token holding
 *   the same number is a coincidence.
 */
export function holding(arg: {
  prop: string;
  mock: TraceValue;
  source: ValueSource | null;
  component: string;
  values: TokenValues;
  tol: Tol;
}): string[] {
  const { prop, mock, source } = arg;
  if (mock === null) return [];
  const read = source === null ? null : tokenOf(source);
  const out: string[] = [];
  if ("color" in mock) {
    const ink = (t: string): boolean => /foreground|text|ink/.test(t);
    for (const [t, v] of arg.values)
      if (
        t !== read &&
        ink(t) === (prop === "color") &&
        holds(mock, v, arg.tol)
      )
        out.push(t);
  } else {
    const stem = read?.replace(/-[^-]+$/, "-");
    const step = [...arg.values]
      .filter(
        ([t, v]) =>
          stem !== undefined &&
          stem.length > 3 &&
          t !== read &&
          t.replace(/-[^-]+$/, "-") === stem &&
          holds(mock, v, arg.tol),
      )
      .map(([t]) => t);
    if (step.length > 0) return step.slice(0, NAMED);
    return partTokens(arg, arg.component, arg.values, arg.tol)
      .filter((t) => t !== read)
      .slice(0, NAMED);
  }
  return out.sort((a, b) => a.length - b.length).slice(0, NAMED);
}

/** The one token a value is, when it is one. */
function tokenOf(s: ValueSource): string | null {
  return s.kind === "token" || s.kind === "overridden" ? s.token : null;
}

/** What an element calls itself: its component, its own tag and classes, the rule setting the value. */
const namesOf = (read: Read, s: ValueSource | null): string =>
  [
    read.owner?.name ?? "",
    read.element,
    ...read.classes,
    s && s.kind !== "none" ? s.declaration.where : "",
  ].join(" ");

// --- the text vocabulary: tones and roles -----------------------------------------

/** Each tone → the token its class reads (`text-faint-foreground` → `--faint-foreground`). */
const TONE_TOKENS = Object.entries(TEXT_TONE_CLASS)
  .filter(([, cls]) => cls !== "")
  .map(([tone, cls]) => ({ tone, cls, token: cls.replace(/^text-/, "--") }));

const toneOf = (token: string | null): string | null =>
  TONE_TOKENS.find((t) => t.token === token)?.tone ?? null;

/** Each `<Text variant>` (and its strong step) with the metrics it draws in this scope. */
function rolesIn(values: TokenValues): {
  name: string;
  role: string;
  size: number;
  weight: number;
  lineHeight: number;
}[] {
  const px = (t: string): number => {
    const v = values.get(t);
    return v && "px" in v ? v.px : NaN;
  };
  const num = (t: string): number => {
    const v = values.get(t);
    return v && "text" in v ? Number(v.text) : NaN;
  };
  const scale = num("--font-scale");
  return Object.entries(TYPE_ROLES).flatMap(([role, spec]) => {
    const metrics = {
      role,
      size: px(`--font-size-${role}`) * scale,
      lineHeight: px(`--line-height-${role}`) * scale,
    };
    const weight =
      spec.weight === "token"
        ? `--font-weight-${role}`
        : `--font-weight-${spec.weight}`;
    return [
      { name: `variant="${role}"`, ...metrics, weight: num(weight) },
      ...("strong" in spec
        ? [
            {
              name: `variant="${role}" strong`,
              ...metrics,
              weight: num(`--font-weight-${role}-strong`),
            },
          ]
        : []),
    ];
  });
}

const typeText = (t: NonNullable<DiffTrace["type"]>): string =>
  `${fmtNum(t.size)}px / ${t.weight} / line ${fmtNum(t.lineHeight)}`;

/** The role a type declaration reads (`--font-size-label` → `label`). */
function roleOfTokens(tokens: readonly string[]): string | null {
  for (const t of tokens) {
    const m = /^--(?:font-size|line-height|font-weight)-([a-z]+)/.exec(t);
    if (m && m[1]! in TYPE_ROLES) return m[1]!;
  }
  return null;
}

// --- the change that closes a difference ----------------------------------------

type Read = Extract<TraceRead, { kind: "read" }>;
type PropRead = Read["props"][string];

/** The declaration when it draws what is seen, else null: the layout does. */
export function drawnBy(p: TracedProp, r: PropRead): ValueSource | null {
  if (r.source === null || r.source.kind === "none") return null;
  if (p.seen !== undefined && Math.abs((r.px ?? NaN) - p.seen) > 1) return null;
  if (p.seen !== undefined && r.px === null) return null;
  return r.source;
}

function wantText(v: TraceValue): string {
  if (v === null) return "another value";
  if ("color" in v) return colorHex(v.color);
  if ("px" in v) return `${fmtNum(v.px)}px`;
  return v.text;
}

export interface Change {
  key: string;
  /** What to do. */
  text: string;
  /**
   * What the change is made on, when the difference itself says (else a
   * component, whose variants are not read): what the call draws (`words`,
   * `glyph`), the text tone or role picked for the words (`text`), the shared
   * part they are drawn with (`part`), or theme settings to set.
   */
  by?:
    | { kind: "glyph" | "words" | "text" | "part" }
    | { kind: "set"; settings: string[] };
}

/** A length at 0, no fill, no shadow: the part should not use the setting, not set it so. */
export const isNone = (v: TraceValue): boolean =>
  v !== null &&
  (("px" in v && v.px === 0) || ("text" in v && v.text === "none"));

/** One setting a traced property reads, and the value the mock wants of it. */
interface SettingRead {
  tokens: string[];
  owner: TokenOwner;
  want: string;
  /** The value is computed from the tokens, not one of them. */
  derived: boolean;
  /** No value of the setting is asked: the mock has none of it, or what it wants is not known. */
  open: boolean;
}

/** What each traced property reads; null: no setting decides it. */
function settingReads(d: OpenDiff): (SettingRead | null)[] {
  const { read } = d;
  if (read.kind === "gone") return [];
  return d.trace.props.map((p) => {
    const s = drawnBy(p, read.props[p.prop]!);
    const set = s === null ? [] : settingsOf(s);
    if (s === null || set.length === 0) return null;
    return {
      tokens: [...new Set(set.map((t) => t.token))].sort(),
      owner: set[0]!.owner,
      want: wantText(p.mock),
      derived: s.kind === "derived",
      open: p.mock === null || isNone(p.mock),
    };
  });
}

/** What a setting is asked to be, as it is compared: a value it holds and one computed from it are never the same ask. */
const askOf = (r: SettingRead): string =>
  r.derived ? `${r.tokens.join(" + ")} come to ${r.want}` : r.want;

/**
 * The settings that close a difference: every property of it reads one, and
 * every open difference reading any of them asks the same (`asks`); null
 * when something else draws part of it, or the mock has none of it.
 */
function wantedSetting(
  d: OpenDiff,
  asks: Asks,
): {
  key: string;
  want: string;
  owner: TokenOwner;
  tokens: string[];
} | null {
  const reads = settingReads(d);
  if (reads.length === 0) return null;
  const wants = new Map<string, string>();
  for (const r of reads) {
    if (r === null || r.open) return null;
    // Not asked: a type the theme picks, whose tokens are no setting of its own.
    if (r.tokens.some((t) => asks.get(t)?.size !== 1)) return null;
    wants.set(
      r.tokens.join(" + "),
      r.derived ? `so what reads it comes to ${r.want}` : `to ${r.want}`,
    );
  }
  const said = [...wants].sort(([a], [b]) => a.localeCompare(b));
  return {
    key: said.map(([t]) => t).join(" "),
    want: said.map(([t, v]) => `${t} ${v}`).join(", "),
    owner: reads[0]!.owner,
    tokens: [...new Set(reads.flatMap((r) => r!.tokens))],
  };
}

/** Every value asked of each token (`--row-h`) and type role (`role label`) by the open differences reading it. */
type Asks = ReadonlyMap<string, ReadonlySet<string>>;

function asksOf(diffs: readonly OpenDiff[]): Asks {
  const out = new Map<string, Set<string>>();
  const add = (key: string, want: string): void => {
    out.set(key, (out.get(key) ?? new Set()).add(want));
  };
  for (const d of diffs) {
    if (d.read.kind === "gone") continue;
    const { props } = d.read;
    // A type the theme picks reads every role's tokens: it is its pick's.
    if (
      d.trace.type &&
      d.trace.props.some((p) => props[p.prop]!.picks.length > 0)
    )
      continue;
    for (const r of settingReads(d))
      if (r !== null) for (const t of r.tokens) add(t, askOf(r));
    if (d.trace.type) {
      const role = roleOfTokens(typeTokens(d, d.read));
      if (role !== null) add(`role ${role}`, typeText(d.trace.type));
    }
  }
  return out;
}

/** The tokens a type difference's properties read. */
const typeTokens = (d: OpenDiff, read: Read): string[] =>
  d.trace.props.flatMap((p) => {
    const s = read.props[p.prop]!.source;
    if (s === null) return [];
    return s.kind === "derived"
      ? s.tokens.map((t) => t.token)
      : (tokenOf(s) ?? []);
  });

/** What a role sets: a type differing only in another property is no other role's. */
const ROLE_PROPS = ["font-size", "font-weight", "line-height"];

function changeOf(d: OpenDiff, asks: Asks, tol: Tol): Change {
  if (d.cancels)
    return {
      key: "cancels",
      text: 'nothing to see: the same padding sits on another wrapper, so what these hold is where the mock draws it — correct the pair (the mapping\'s "match") or decide them together',
    };
  if (d.aspect === "icon")
    return {
      key: `icon ${d.area}`,
      by: { kind: "glyph" },
      text: `the glyphs of the ${d.area}: draw the mock's icons, or ask the user whether they only stand in for one`,
    };
  if (d.aspect === "label")
    return {
      key: `label ${d.area}`,
      by: { kind: "words" },
      text: `the words of the ${d.area}: the app's copy to change, or sample content (the mapping's sampleContent)`,
    };
  if (d.read.kind === "gone")
    return {
      key: "gone",
      text: "not traced: the app re-rendered these before their declarations were read — run again",
    };
  const { read, trace } = d;

  if (d.aspect === "colour" && trace.on === "words") {
    const p = trace.props[0]!;
    const source = read.props[p.prop]?.source ?? null;
    const from = source === null ? null : tokenOf(source);
    // A part's own ink token is its setting (below); a tone, or the ink it
    // inherits, is a pick.
    if (from === null || from === "--foreground" || toneOf(from) !== null) {
      const now = toneOf(from);
      const reads =
        from !== null
          ? from
          : source === null || source.kind === "none"
            ? "the ink around them"
            : `${source.declaration.name}: ${source.declaration.value.slice(0, 40)} (${source.declaration.where})`;
      const instead = now ? ` instead of tone="${now}"` : "";
      // The body's own ink first: words wearing a tone and wanting it need
      // none. Words inheriting the tone's ink (a link Button's) have none to
      // drop: tone="default" sets nothing.
      if (
        now !== null &&
        read.classes.includes(TONE_TOKENS.find((t) => t.tone === now)!.cls) &&
        holds(p.mock, d.values.get("--foreground"), tol)
      )
        return {
          key: `tone ${now} → default`,
          by: { kind: "text" },
          text: `use tone="default"${instead} on these words: the mock draws them in the body's ink (--foreground, ${wantText(p.mock)}), and they read ${reads}`,
        };
      const to = TONE_TOKENS.find(
        (t) => t.tone !== now && holds(p.mock, d.values.get(t.token), tol),
      );
      if (to)
        return {
          key: `tone ${now ?? "default"} → ${to.tone}`,
          by: { kind: "text" },
          text: `use tone="${to.tone}"${instead} on these words: the theme's ${to.token} already holds the mock's ${wantText(p.mock)}, and they read ${reads}`,
        };
    }
  }

  if (trace.type && trace.props.some((p) => ROLE_PROPS.includes(p.prop))) {
    const picks = trace.props.flatMap((p) => read.props[p.prop]!.picks);
    const fits = rolesIn(d.values).filter(
      (r) =>
        Math.abs(r.size - trace.type!.size) <= Math.max(0.5, tol.px) &&
        r.weight === trace.type!.weight &&
        Math.abs(r.lineHeight - trace.type!.lineHeight) <= 1,
    );
    const want = typeText(trace.type);
    if (picks.length > 0) {
      const tokens = [...new Set(picks.map((p) => p.token))];
      return {
        key: `pick ${tokens.join(" ")} ${want}`,
        by: { kind: "set", settings: tokens },
        text: `the theme picks this type: set ${tokens.join(", ")} (group "${picks[0]!.owner.group}") so they draw the mock's ${want}${fits.length > 0 ? ` — the ${fits[0]!.name.replace(/variant=|"/g, "")} role holds it` : " — no role holds it yet: set one role's metrics too"}`,
      };
    }
    const now = roleOfTokens(typeTokens(d, read));
    if (fits.length > 0) {
      const same = now !== null && fits[0]!.role === now;
      return {
        key: `role ${now ?? "inherited"} → ${fits[0]!.name}`,
        by: { kind: "text" },
        text: `use ${fits
          .map((f) => f.name)
          .slice(0, NAMED)
          .join(" or ")} on these words${
          same
            ? ` as it is: they draw the ${now} role with another weight, or an override`
            : now
              ? `, not the ${now} role`
              : ""
        }: the theme's role already holds the mock's ${want}`,
      };
    }
    if (now !== null) {
      const key = `role ${now}`;
      if (asks.get(key)?.size === 1)
        return {
          key,
          by: {
            kind: "set",
            settings: [`--font-size-${now}`, `--line-height-${now}`],
          },
          text: `set the theme's ${now} role to the mock's ${want} (--font-size-${now}, --line-height-${now}, its weight; group "type-scale"): every open difference drawn in it directly wants that, and no role holds it — words already matching in this role move too, and a part whose role the theme picks can draw it as well`,
        };
    }
  } else {
    const other = otherPart(d, read, tol);
    if (other !== null) return other;
    const s = wantedSetting(d, asks);
    if (s !== null)
      return {
        key: `set ${s.key}`,
        by: { kind: "set", settings: s.tokens },
        text: `in the theme, set ${s.want} (group "${s.owner.group}", ${s.owner.file}) — every open difference reading it wants that; parts already matching that read it move too`,
      };
  }

  const at = read.owner;
  // Icons' insides and the like: no component to name, only the element.
  if (at === null)
    return {
      key: `element ${read.element}`,
      text: `the component drawing ${read.element} (the build stamped no owner on it): what it sets itself or leaves out`,
    };
  const who = at.name === "" ? at.file : `${at.name} (${at.file})`;
  return {
    key: `component ${at.name}@${at.file}`,
    text: at.file.startsWith("plugins/apps/")
      ? `in ${who}: its own markup sets these or leaves them out`
      : `in the shared part ${who}: use a setting or variant it has${read.usedAt ? `, where the app draws it (${callsite(read.usedAt)})` : ""}; if it has none, a primitive gap to file`,
  };
}

/**
 * The theme already gives a part of the same name the mock's value for this
 * property (a `Card` drawn with `--shadow-sm` where `--part-card-shadow`
 * holds none): these are built from the wrong part.
 */
function otherPart(d: OpenDiff, read: Read, tol: Tol): Change | null {
  if (d.trace.props.length !== 1) return null;
  const p = d.trace.props[0]!;
  if (p.mock === null || "color" in p.mock || p.seen !== undefined) return null;
  const s = drawnBy(p, read.props[p.prop]!);
  // Tailwind composes a shadow of one token with its empty ring layers.
  const from =
    s === null
      ? null
      : s.kind === "derived" && s.tokens.length === 1
        ? s.tokens[0]!.token
        : tokenOf(s);
  if (from === null || SCALE.test(from)) return null;
  const held = partTokens(p, namesOf(read, s), d.values, tol).filter(
    (t) => t !== from,
  );
  if (held.length === 0) return null;
  return {
    key: `part ${from} → ${held[0]!}`,
    by: { kind: "part" },
    text: `draw these with the shared part that reads ${held[0]!}: the theme already holds the mock's value there (${wantText(p.mock)}), and they read ${from}`,
  };
}

const callsite = (c: Callsite): string =>
  `${c.name === "" ? "" : `${c.name} at `}${c.file}:${c.line}`;

// --- the items ----------------------------------------------------------------------

/** One change, and every difference it closes. */
export interface OpenItem {
  change: string;
  diffs: OpenDiff[];
  /** The share of the view that looks different for it, in the state where it shows most. */
  shows: number;
}

/** The change closing each difference; a setting is one only when all of these ask the same of it. */
export function changesOf(
  diffs: readonly OpenDiff[],
  tol: Tol,
): Map<OpenDiff, Change> {
  const asks = asksOf(diffs);
  return new Map(diffs.map((d) => [d, changeOf(d, asks, tol)]));
}

/** The open differences as items, one per change, the most visible first. */
export function openItems(diffs: readonly OpenDiff[], tol: Tol): OpenItem[] {
  const byKey = new Map<string, OpenItem>();
  for (const [d, { key, text }] of changesOf(diffs, tol)) {
    const item = byKey.get(key) ?? { change: text, diffs: [], shows: 0 };
    item.diffs.push(d);
    byKey.set(key, item);
  }
  const items = [...byKey.values()];
  for (const it of items) {
    const perState = new Map<string, number>();
    for (const d of it.diffs)
      perState.set(d.state, (perState.get(d.state) ?? 0) + d.shows);
    it.shows = Math.max(...perState.values());
    it.diffs.sort((x, y) => y.shows - x.shows);
  }
  return items.sort((x, y) => y.shows - x.shows);
}

// --- what the run prints and pastes --------------------------------------------

const pct = (x: number): string =>
  x >= 0.0005 ? `${(x * 100).toFixed(1)}%` : "<0.1%";

const aspectsOf = (it: OpenItem): Aspect[] =>
  ASPECTS.filter((a) => it.diffs.some((d) => d.aspect === a));

const partsOf = (it: OpenItem): string[] => [
  ...new Set(it.diffs.map((d) => d.part)),
];

/** How a generated entry's reason starts (`not decided: …` before items were numbered): one written by hand starts otherwise, and is kept. */
const GENERATED = /^not decided(?: \(open item \d+\))?: /;

/**
 * The `open` entries holding the items' differences, to paste into the
 * mapping (or written by --add-open-decisions), in the items' order. An
 * entry covers every combination of its parts, aspects and verdicts, so an
 * earlier one can hold a later item's difference: that difference is left
 * out of the later entry, whose verdict would else read as gone on the next
 * run. An item whose every difference is held already writes none. `held`:
 * differences an entry staying in the mapping holds.
 */
export function openEntries(
  items: readonly OpenItem[],
  held: (d: OpenDiff) => boolean = () => false,
): OpenPairEntry[] {
  let left = items.flatMap((it) => it.diffs).filter((d) => !held(d));
  const out: OpenPairEntry[] = [];
  items.forEach((it, i) => {
    const mine = it.diffs.filter((d) => left.includes(d));
    if (mine.length === 0) return;
    const e = itemEntry({ ...it, diffs: mine }, i);
    out.push(e);
    left = left.filter((d) => !entryHolds(e, d));
  });
  return out;
}

const entryHolds = (e: OpenPairEntry, d: PairDifference): boolean =>
  isAboutPair(
    {
      on: "pair",
      ...(e.area !== undefined ? { area: e.area } : {}),
      parts: e.parts,
      aspects: typeof e.aspect === "string" ? [e.aspect] : e.aspect,
      against: e.against,
    },
    d,
  ) && e.against.some((a) => sameVerdict(d.aspect, a, d.what));

/** Whether a mapping's entry is one this script wrote under these picks: the items replace it. */
export function isReplaced(
  entry: unknown,
  picks: Readonly<Record<string, string>>,
): boolean {
  const e = entry as {
    on?: unknown;
    kind?: unknown;
    reason?: unknown;
    scene?: unknown;
    when?: Record<string, unknown>;
  };
  const when = Object.entries(e.when ?? {});
  return (
    e.on === "pair" &&
    e.kind === "open" &&
    e.scene === undefined &&
    typeof e.reason === "string" &&
    GENERATED.test(e.reason) &&
    when.length === Object.keys(picks).length &&
    when.every(([k, v]) => picks[k] === v)
  );
}

/** One item's entry: every part named, its aspects, each verdict once. */
function itemEntry(it: OpenItem, rank: number): OpenPairEntry {
  const areas = [...new Set(it.diffs.map((d) => d.area))];
  const aspects = aspectsOf(it);
  const against: string[] = [];
  for (const d of it.diffs)
    if (!against.some((a) => sameVerdict(d.aspect, a, d.what)))
      against.push(verdictKey(d.aspect, d.what));
  return {
    on: "pair",
    kind: "open",
    reason: `not decided (open item ${rank + 1}): ${it.change}`,
    ...(areas.length === 1 ? { area: areas[0] } : {}),
    // Always its parts: an entry naming none would cover that change on
    // any part, one drawn later included.
    parts: partsOf(it),
    aspect: aspects.length === 1 ? aspects[0]! : aspects,
    against,
  };
}

/** What sets one traced property now, and what holds the mock's value instead. */
function setterText(d: OpenDiff, p: TracedProp, read: Read, tol: Tol): string {
  const r = read.props[p.prop]!;
  const s = drawnBy(p, r);
  const now =
    s === null
      ? null
      : s.kind === "token"
        ? s.token
        : s.kind === "overridden"
          ? `${s.token}, overridden by ${s.setAt.where}`
          : s.kind === "derived"
            ? s.tokens.map((t) => t.token).join(" + ")
            : s.kind === "literal"
              ? `${s.declaration.name}: ${s.declaration.value.slice(0, 40)} (${s.declaration.where})`
              : null;
  const other = holding({
    prop: p.prop,
    mock: p.mock,
    source: s,
    component: namesOf(read, s),
    values: d.values,
    tol,
  });
  if (now === null && other.length === 0) return "";
  return `${p.prop} ${now === null ? "not set" : `from ${now}`}${other.length > 0 ? `; ${other.join(" or ")} holds ${wantText(p.mock)}` : ""}`;
}

/** Differences printed under an item shown in full. */
const DIFFS_SHOWN = 6;

/** The items the most visible first: the first `full` with the differences each closes, the rest a line each. */
export function openItemsText(arg: {
  items: readonly OpenItem[];
  full: number;
  file: string;
  tol: Tol;
}): string {
  const { items } = arg;
  const n = items.reduce((k, it) => k + it.diffs.length, 0);
  const out = [
    `open items: ${items.length} item(s) for the ${n} differing aspect(s) of paired elements nobody decided, each one change to make or one component to edit — the most visible first (% of the view that looks different; every item and its differences in ${arg.file}):`,
  ];
  items.forEach((it, i) => {
    out.push(
      `  ${i + 1}. [${pct(it.shows)}] ${it.change}  (${it.diffs.length} difference(s), ${partsOf(it).length} part(s): ${aspectsOf(it).join(", ")})`,
    );
    if (i >= arg.full) return;
    // The same difference in several states is one line.
    const lines = new Map<string, { d: OpenDiff; states: Set<string> }>();
    for (const d of it.diffs) {
      const k = `${d.area}\u0000${d.part}\u0000${d.aspect}\u0000${verdictKey(d.aspect, d.what)}`;
      const l = lines.get(k) ?? { d, states: new Set() };
      l.states.add(d.state);
      lines.set(k, l);
    }
    for (const { d, states } of [...lines.values()].slice(0, DIFFS_SHOWN)) {
      const { read } = d;
      const set =
        read.kind === "read"
          ? d.trace.props
              .map((p) => setterText(d, p, read, arg.tol))
              .filter((x) => x !== "")
          : [];
      const at =
        read.kind === "read" && read.owner ? ` — ${callsite(read.owner)}` : "";
      out.push(
        `       ${d.area} · ${d.part} · ${d.aspect}: ${d.what}${set.length > 0 ? ` {${set.join("; ")}}` : ""}${at} [${states.size > 1 ? `${states.size} views` : d.state}]`,
      );
    }
    if (lines.size > DIFFS_SHOWN)
      out.push(`       … +${lines.size - DIFFS_SHOWN} more`);
  });
  return out.join("\n");
}
