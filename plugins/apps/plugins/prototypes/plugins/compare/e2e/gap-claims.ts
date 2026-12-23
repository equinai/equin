// Whether a `primitive-gap` decision stands. It claims that no setting and no
// shared part draws the difference, and an open task proves only that somebody
// filed it: 20 player-bar differences of a Jukebox round passed on one task
// while the button they were drawn with had the look. So the claim is held
// against what the run knows of each difference it covers:
//
// - **the app's own**: the glyph or the words the app's call passes, the
//   gap or place its own container gives, the tone, type role or part it
//   picks when another holds the mock's value, its own markup reading no
//   setting (or another plugin's, no shared part). No shared part is
//   missing: refused, whatever the entry says;
// - **a setting or part that may draw it**: the settings the value reads, the
//   shared part it is drawn with (the app's call, read in its source by
//   ./call-sites.ts, or the file its element is written in) and that
//   part's own settings for the property. Whether a variant fits is not
//   readable, so the entry answers for each by name (`tried`: what it
//   lacks). Unanswered: refused, saying what the part says of itself;
// - **not traced** (re-rendered before it was read, or a source that is not
//   the one built): nothing was checked, so it does not stand.
//
// What a part `lacks` is the agent's word: printed with the decision.
//
// No flaw: what a shared part can draw is its code and prose, which no type
// of a mapping entry can express.
//
// Pure. Tested in ./gap-claims.test.ts.

import { partIn, type CallSite, type PartCatalog } from "./call-sites";
import type { Decision } from "./decisions";
import {
  drawnBy,
  holding,
  isNone,
  propWord,
  type Callsite,
  type Change,
  type OpenDiff,
  type TokenValue,
} from "./open-items";
import { SCALE, settingsReadBy } from "./value-source";
import type { MetricRow, Tolerance } from "./values";
import type { TraceValue } from "./verdicts";

type Tol = Pick<Tolerance, "px" | "de">;

export interface GapFacts {
  /** Every shared part, by name. */
  parts: PartCatalog;
  /** Every theme token. */
  tokens: { has(token: string): boolean };
  /** The component calls a stamp can name, in the source the app was built from; none: that source was not found, or is another. */
  callsOf: (at: Callsite) => readonly CallSite[];
}

/** What a claim about one difference must meet. */
type Demand =
  /** The app's to change: no answer makes it a gap. */
  | { kind: "refused"; why: string }
  /** Nothing could be checked. */
  | { kind: "untraced"; why: string }
  /** Answered in `tried`: any one of `parts` (none: nothing to name), every one of `settings`. */
  | { kind: "answer"; parts: PartUse[]; settings: string[] };

interface PartUse {
  part: string;
  /** The component the app calls (`IconButton`), when its source says. */
  tag: string | null;
}

const isAppFile = (file: string): boolean => file.startsWith("plugins/apps/");

const INK = /foreground|text|ink/;
const LINE = /border|rule|ring|edge/;

/** Whether a part's own setting is about this property: by its value's kind for a colour, by its name for a length. */
function isAbout(
  prop: string,
  mock: TraceValue,
  token: string,
  value: TokenValue | undefined,
): boolean {
  // A shape's difference lists every property of a box: one the mock has
  // none of asks for no setting.
  if (value === undefined || mock === null || isNone(mock)) return false;
  if ("color" in value) {
    if (prop === "color") return INK.test(token);
    if (prop === "background-color")
      return !INK.test(token) && !LINE.test(token);
    return /^border.*-color$/.test(prop) && LINE.test(token);
  }
  if (prop === "width" || prop === "height")
    return /size|width|height|-[hw]$/.test(token) && !LINE.test(token);
  if (/^border-.*width$/.test(prop)) return LINE.test(token);
  return propWord(prop)?.test(token) ?? false;
}

const placeText = (at: Callsite): string =>
  `${at.name === "" ? "" : `${at.name}, `}${at.file}:${at.line}`;

/** What draws a traced element. */
type Drawn =
  /** A plain element the app writes itself. */
  | { by: "markup"; at: Callsite }
  /** A component the app calls renders it. */
  | { by: "call"; at: Callsite; calls: readonly CallSite[]; uses: PartUse[] }
  /** A shared part's own element. */
  | { by: "part"; uses: PartUse[] }
  /** Another plugin's: neither the app's nor a shared part. */
  | { by: "other"; at: Callsite }
  /** A library's: no stamp reaches it. */
  | { by: "library" }
  | { by: "unread"; at: Callsite };

/** Whether `part` draws with `other`, through the parts it draws with. */
function reaches(part: string, other: string, parts: PartCatalog): boolean {
  const seen = new Set([part]);
  for (const p of seen) {
    if (p === other) return true;
    for (const x of parts.get(p)?.drawsWith ?? []) seen.add(partIn(x));
  }
  return false;
}

function drawnWith(
  read: Extract<OpenDiff["read"], { kind: "read" }>,
  facts: GapFacts,
): Drawn {
  const { owner, source } = read;
  const partAt = (at: Callsite | null): PartUse[] => {
    const part = at === null ? null : partOfFile(at.file, facts.parts);
    return part === null ? [] : [{ part, tag: null }];
  };
  // The part whose file writes the element: what an app's wrapper, or a
  // dotted tag (`<Part.Card>`, never stamped), hides.
  const inner = partAt(source);
  const called = (at: Callsite): Drawn => {
    const calls = facts.callsOf(at);
    if (calls.length === 0) return { by: "unread", at };
    const parts = calls.flatMap((c) =>
      c.part === null ? [] : [{ part: c.part, tag: c.tag }],
    );
    if (parts.length > 0) return { by: "call", at, calls, uses: parts };
    if (inner.length > 0) return { by: "call", at, calls, uses: inner };
    // The app's own component: a shared part it draws with, or its own markup.
    if (source !== null && isAppFile(source.file))
      return { by: "markup", at: source };
    if (calls.some((c) => c.draws === "unknown")) return { by: "unread", at };
    const uses = calls.flatMap((c) =>
      c.draws === "unknown"
        ? []
        : c.draws.map((part) => ({ part, tag: c.tag })),
    );
    return uses.length > 0
      ? { by: "call", at, calls, uses }
      : { by: "markup", at };
  };
  if (read.stamped && owner !== null && isAppFile(owner.file))
    return called(owner);
  if (!read.stamped && source !== null && isAppFile(source.file))
    return { by: "markup", at: source };
  // Inside a shared part: the one calling or writing the element, or the one
  // the app calls around it when that draws it (an icon button's svg is the
  // icon button's look to give; a row inside a scroller is not the scroller's).
  const around = owner !== null && isAppFile(owner.file) ? owner : read.usedAt;
  const outer = around === null ? null : called(around);
  const outside = outer?.by === "call" ? outer.uses : [];
  const writers = [...partAt(owner), ...inner];
  const uses =
    writers.length === 0
      ? outside
      : [
          ...outside.filter((u) =>
            writers.some((w) => reaches(u.part, w.part, facts.parts)),
          ),
          ...writers,
        ];
  if (uses.length > 0)
    return {
      by: "part",
      uses: uses.filter(
        (u, i) => uses.findIndex((x) => x.part === u.part) === i,
      ),
    };
  if (outer?.by === "unread") return outer;
  const at = source ?? owner ?? around;
  return at === null
    ? { by: "library" }
    : isAppFile(at.file)
      ? { by: "markup", at }
      : { by: "other", at };
}

/** Whether the app's code decides this: its own element, or a call that passes it. */
function appGives(
  drawn: Drawn,
  what: "glyph" | "words" | "text",
): string | null {
  if (drawn.by === "markup") return `its own markup, ${placeText(drawn.at)}`;
  if (drawn.by !== "call") return null;
  // A part's own glyph beside the words passed (a select's chevron), or the
  // ink it gives them (a badge's), is not the call's.
  const gives = (c: CallSite): boolean => {
    const passes = (re: RegExp) => c.passes.some((p) => re.test(p));
    if (what === "glyph") return c.children === "elements" || passes(/icon/i);
    if (what === "words")
      return c.children !== "none" || passes(/label|title|text/i);
    return (
      c.part === "primitives/css/text" || passes(/^(tone|variant|className)$/)
    );
  };
  const call = drawn.calls.find(gives);
  return call === undefined ? null : `<${call.tag}>, ${placeText(drawn.at)}`;
}

function demandOf(
  d: OpenDiff,
  change: Change,
  facts: GapFacts,
  tol: Tol,
): Demand {
  const { read } = d;
  if (read.kind === "gone")
    return {
      kind: "untraced",
      why: "the app re-rendered it before it was read — run again (always so: a tool-limit)",
    };
  const drawn = drawnWith(read, facts);
  if (drawn.by === "unread")
    return {
      kind: "untraced",
      why: `the source at ${placeText(drawn.at)} is not the one the app was built from, or was not found — build, and run again`,
    };
  if (drawn.by === "other")
    return {
      kind: "refused",
      why: `it is drawn by ${placeText(drawn.at)}, no shared part: the change is that plugin's`,
    };
  const { by } = change;
  if (by !== undefined && by.kind !== "set") {
    if (by.kind === "part") {
      if (drawn.by === "markup" || drawn.by === "call")
        return { kind: "refused", why: change.text };
    } else {
      const given = appGives(drawn, by.kind);
      if (given !== null)
        return {
          kind: "refused",
          why:
            by.kind === "text"
              ? change.text
              : `the ${by.kind} the app gives (${given})${by.kind === "words" && drawn.by === "call" ? says(drawn.uses, facts) : ""}`,
        };
    }
  }

  /** What the entry answers for beside the part: each setting the value reads, and the part's own for the property. */
  const settings = new Set<string>(by?.kind === "set" ? by.settings : []);
  for (const p of d.trace.props) {
    const source =
      p.mock === null || isNone(p.mock)
        ? null
        : drawnBy(p, read.props[p.prop]!);
    if (source !== null)
      for (const t of settingsReadBy(source)) settings.add(t);
  }

  if (d.aspect === "spacing" && d.trace.on === "parent") {
    const container =
      drawn.by === "markup"
        ? `its own markup, ${placeText(drawn.at)}`
        : drawn.by === "call"
          ? drawn.calls
              .filter((c) => c.statesGap)
              .map((c) => `<${c.tag}>, ${placeText(drawn.at)}`)[0]
          : undefined;
    if (container !== undefined) {
      const steps = d.trace.props.map((p) => scaleStep(d, p, tol));
      const off = steps.flatMap((s) => (s.kind === "no-step" ? [s.token] : []));
      // It reads a step of the scale and no step holds the mock's room: the
      // scale is the setting to answer for. Else the app picks or places it.
      if (off.length > 0) for (const t of off) settings.add(t);
      else {
        const held = steps.flatMap((s) => (s.kind === "step" ? [s.token] : []));
        return {
          kind: "refused",
          why: `the app's own layout (${container}) places these${held.length === 0 ? "" : `, and ${held.join(", ")} holds the mock's gap`}`,
        };
      }
    }
  }

  if (drawn.by === "markup" && settings.size === 0)
    return {
      kind: "refused",
      why: `its own markup, ${placeText(drawn.at)}, sets it or leaves it out, reading no setting`,
    };
  const uses = drawn.by === "part" || drawn.by === "call" ? drawn.uses : [];
  for (const u of uses)
    for (const t of facts.parts.get(u.part)?.settings ?? [])
      if (
        facts.tokens.has(t) &&
        d.trace.props.some((p) => isAbout(p.prop, p.mock, t, d.values.get(t)))
      )
        settings.add(t);
  return { kind: "answer", parts: uses, settings: [...settings].sort() };
}

/** A gap read off the spacing scale: the step holding the mock's, or that none does; else the layout places it. */
function scaleStep(
  d: OpenDiff,
  p: OpenDiff["trace"]["props"][number],
  tol: Tol,
):
  | { kind: "step"; token: string }
  | { kind: "no-step"; token: string }
  | { kind: "placed" } {
  if (d.read.kind === "gone") return { kind: "placed" };
  const source = drawnBy(p, d.read.props[p.prop]!);
  if (source?.kind !== "token" || !SCALE.test(source.token))
    return { kind: "placed" };
  const step = holding({
    prop: p.prop,
    mock: p.mock,
    source,
    component: "",
    values: d.values,
    tol,
  })[0];
  return step === undefined
    ? { kind: "no-step", token: source.token }
    : { kind: "step", token: step };
}

/** The shared part whose folder holds a source file, or null. */
export function partOfFile(file: string, parts: PartCatalog): string | null {
  const dir = /^plugins\/(.*?)\/(?:web|core|shared)\//.exec(file)?.[1];
  const name = dir?.split("/plugins/").join("/");
  return name !== undefined && parts.has(name) ? name : null;
}

const clip = (s: string, n: number): string =>
  s.length > n ? `${s.slice(0, n - 1)}…` : s;

/** What the parts an app's call draws with say of themselves: where the look may already be. */
function says(
  uses: readonly { part: string | null }[],
  facts: GapFacts,
): string {
  return [...new Set(uses.flatMap((u) => (u.part === null ? [] : [u.part])))]
    .map((part) => {
      const f = facts.parts.get(part);
      if (f === undefined) return "";
      const inside = f.drawsWith.slice(0, 4).join(", ");
      return ` — ${part} says: "${clip(f.says, 420)}"${inside === "" ? "" : `; it draws with ${inside}`}`;
    })
    .join("");
}

/** The names a decision answers for. */
function answered(d: Decision): { parts: Set<string>; settings: Set<string> } {
  const tried = d.tried ?? [];
  return {
    parts: new Set(tried.flatMap((t) => ("part" in t ? [t.part] : []))),
    settings: new Set(tried.flatMap((t) => ("part" in t ? [] : t.settings))),
  };
}

/** Why the names in `tried` do not hold (no such shared part or theme token), or null. */
export function unknownTried(
  d: Decision,
  facts: Pick<GapFacts, "parts" | "tokens">,
): string | null {
  const { parts, settings } = answered(d);
  const bad = [
    ...[...parts]
      .filter((p) => !facts.parts.has(p))
      .map(
        (p) =>
          `"${p}" is no shared part (a plugin with a web barrel under plugins/primitives or plugins/ui, named like primitives/css/grid)`,
      ),
    ...[...settings]
      .filter((s) => !facts.tokens.has(s))
      .map((s) => `"${s}" is no theme token`),
  ];
  return bad.length === 0 ? null : `tried: ${bad.join("; ")}`;
}

/** What to do about a refused claim: no answer makes the app's own work a gap. */
const REFUSED_FIX =
  "make the change, or decide it deferred-app-work, or as the user's";
const MISSING_FIX =
  'use it, or say in "tried" what each lacks: {"part": …, "lacks": …}, {"setting": …, "lacks": …}';

const settingsText = (settings: readonly string[]): string =>
  `the setting${settings.length === 1 ? "" : "s"} ${settings.join(", ")}`;

/** Reasons, each with the differences it is about. */
class Reasons {
  private readonly on = new Map<string, Set<string>>();
  add(why: string, what: string): void {
    this.on.set(why, (this.on.get(why) ?? new Set()).add(what));
  }
  get empty(): boolean {
    return this.on.size === 0;
  }
  text(): string {
    return [...this.on]
      .map(([why, on]) => {
        const xs = [...on];
        return `${xs.slice(0, 4).join(", ")}${xs.length > 4 ? `, +${xs.length - 4} more` : ""}: ${why}`;
      })
      .join("; ");
  }
}

/**
 * Why a `primitive-gap` decision does not stand, or null: each difference it
 * covers that the app can close itself, and each setting or shared part its
 * `tried` does not answer for.
 */
export function gapRefusal(arg: {
  decision: Decision;
  /** The pair differences it covers, each with the change that closes it. */
  diffs: readonly { diff: OpenDiff; change: Change }[];
  /** The off value rows it covers. */
  rows: readonly MetricRow[];
  facts: GapFacts;
  tol: Tol;
}): string | null {
  const { decision, facts } = arg;
  const has = answered(decision);
  const refused = new Reasons();
  const missing = new Reasons();
  const untraced = new Reasons();
  for (const { diff, change } of arg.diffs) {
    const what = `${diff.part} ${diff.aspect}`;
    const need = demandOf(diff, change, facts, arg.tol);
    if (need.kind !== "answer") {
      (need.kind === "refused" ? refused : untraced).add(need.why, what);
      continue;
    }
    if (
      need.parts.length > 0 &&
      !need.parts.some((p) => has.parts.has(p.part))
    ) {
      const names = need.parts.map((p) =>
        p.tag === null ? p.part : `${p.part} (the app draws it with ${p.tag})`,
      );
      missing.add(`${names.join(" or ")}${says(need.parts, facts)}`, what);
    }
    const left = need.settings.filter((s) => !has.settings.has(s));
    if (left.length > 0) missing.add(settingsText(left), what);
  }
  for (const row of arg.rows) {
    const left = (row.appSettings ?? []).filter((s) => !has.settings.has(s));
    if (left.length > 0)
      missing.add(settingsText(left), `${row.key} ${row.prop}`);
  }
  const why: string[] = [];
  if (!refused.empty)
    why.push(`no gap, the app can draw it — ${REFUSED_FIX}: ${refused.text()}`);
  if (!missing.empty)
    why.push(`not answered for — ${MISSING_FIX}: ${missing.text()}`);
  if (!untraced.empty) why.push(`not checked: ${untraced.text()}`);
  if (why.length === 0 && (decision.tried ?? []).length === 0)
    why.push(`it names no shared part or setting it tried — ${MISSING_FIX}`);
  return why.length === 0 ? null : why.join(". ");
}
