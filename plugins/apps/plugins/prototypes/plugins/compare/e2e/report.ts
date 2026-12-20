/**
 * The metrics report a reader can act on. The raw table runs to hundreds of
 * rows (538 on one run) where one caption grey repeats dozens of times and a
 * real difference ("count height 15→18") is one line among 188. So the
 * transcript prints, per state:
 *
 * - the raw count of values off, always;
 * - since the last run written to the same `--out`: fixed, newly off;
 * - an area roll-up (sidebar, top strip, main, bottom bar, a floating panel);
 * - the differences: off rows sharing one cause — the same property going
 *   from the same mock value to the same app value — on one line with a
 *   count and the parts it touches, under the area they sit in.
 *
 * The full table goes to `<out>-metrics.txt`; every row stays in
 * `<out>-metrics.json`. Pure: tested in ./report.test.ts.
 */

import type { MetricRow } from "./values";

/** Bumped when a row's meaning changes (x / y became insets), so a delta never compares across it. */
export const REPORT_VERSION = 2;

/** An off row with the area its part sits in. */
export interface PlacedRow extends MetricRow {
  area: string;
  /** The mapping decision covering this off row (`decisions.3`, kind), when one does. */
  decidedBy?: { at: string; kind: string };
}

/** Off rows sharing one cause: one property, one mock value, one app value. */
export interface Cause {
  prop: string;
  mock: string;
  app: string;
  delta: string;
  rows: PlacedRow[];
  /** Its rows' values differ below the half pixel: printed with `≈`. */
  varied: boolean;
  /** The areas its rows sit in, in the order first met. */
  areas: string[];
}

const NUMBER = /^-?\d+(\.\d+)?$/;

/**
 * A number to the half pixel: one grid track measured 66.42 here and 66.44
 * there is one cause (sub-pixel layout rounding), not two lines.
 */
export const valueKey = (v: string): string =>
  NUMBER.test(v) ? String(Math.round(Number(v) * 2) / 2) : v;

const causeKey = (r: MetricRow): string =>
  // A position read from another parent is another cause, even at equal values.
  `${r.prop}\u0000${valueKey(r.mock)}\u0000${valueKey(r.app)}\u0000${r.relativeTo ?? ""}`;

/** Group off rows by cause, the most repeated first (ties in table order). */
export function collapseByCause(rows: readonly PlacedRow[]): Cause[] {
  const byKey = new Map<string, Cause>();
  for (const r of rows) {
    if (r.ok || r.unread) continue;
    const k = causeKey(r);
    let c = byKey.get(k);
    if (!c) {
      c = {
        prop: r.prop,
        mock: r.mock,
        app: r.app,
        delta: r.delta,
        rows: [],
        varied: false,
        areas: [],
      };
      byKey.set(k, c);
    }
    if (r.mock !== c.mock || r.app !== c.app) c.varied = true;
    c.rows.push(r);
    if (!c.areas.includes(r.area)) c.areas.push(r.area);
  }
  return mergeSides([...byKey.values()]).sort(
    (a, b) => b.rows.length - a.rows.length,
  );
}

/** The four sides of one box property, and the two axes of a gap. */
const SIDES: Record<string, { family: string; side: string }> = {
  "padding-top": { family: "padding", side: "top" },
  "padding-right": { family: "padding", side: "right" },
  "padding-bottom": { family: "padding", side: "bottom" },
  "padding-left": { family: "padding", side: "left" },
  "border-top-width": { family: "border-width", side: "top" },
  "border-right-width": { family: "border-width", side: "right" },
  "border-bottom-width": { family: "border-width", side: "bottom" },
  "border-left-width": { family: "border-width", side: "left" },
  "row-gap": { family: "gap", side: "row" },
  "column-gap": { family: "gap", side: "column" },
};

/**
 * One padding going 18 → 12 on all four sides of the same parts is one
 * difference, not four lines: causes of one family's sides, on the same
 * values and the same parts, merge into `padding (all sides)`.
 */
function mergeSides(causes: Cause[]): Cause[] {
  const out: Cause[] = [];
  const merged = new Map<
    string,
    { cause: Cause; sides: string[]; family: string }
  >();
  for (const c of causes) {
    const side = SIDES[c.prop];
    if (side === undefined) {
      out.push(c);
      continue;
    }
    const parts = [...new Set(c.rows.map((r) => r.key))].sort().join("\u0000");
    const k = `${side.family}\u0000${valueKey(c.mock)}\u0000${valueKey(c.app)}\u0000${c.rows[0]!.relativeTo ?? ""}\u0000${parts}`;
    const m = merged.get(k);
    if (m === undefined) {
      const cause = { ...c, rows: [...c.rows], areas: [...c.areas] };
      merged.set(k, { cause, sides: [side.side], family: side.family });
      out.push(cause);
    } else {
      m.sides.push(side.side);
      m.cause.rows.push(...c.rows);
      m.cause.varied ||= c.varied;
      for (const a of c.areas)
        if (!m.cause.areas.includes(a)) m.cause.areas.push(a);
    }
  }
  for (const m of merged.values()) {
    if (m.sides.length < 2) continue;
    const all =
      m.family === "gap" ? m.sides.length === 2 : m.sides.length === 4;
    m.cause.prop = `${m.family} (${all ? (m.family === "gap" ? "both axes" : "all sides") : m.sides.join(", ")})`;
  }
  return out;
}

/** A row's identity across runs; a position read from another part is another row. */
const id = (r: Pick<MetricRow, "key" | "prop" | "relativeTo">): string =>
  `${r.key}\u0000${r.prop}\u0000${r.relativeTo ?? ""}`;

/** What the previous run wrote, as far as a delta reads it. */
export interface PreviousRun {
  reportVersion?: number;
  proto: string;
  tolerance: Record<string, number>;
  scene: string | null;
  picks: Record<string, string>;
  size: { w: number; h: number };
  at?: string;
  rows: MetricRow[];
}

export type Delta =
  | { kind: "none"; why: string }
  | {
      kind: "compared";
      at: string | null;
      /** Off last run, within tolerance now. */
      fixed: MetricRow[];
      /** Within tolerance last run, off now. */
      newlyOff: MetricRow[];
      /** Off now, not measured last run (an entry or child added). */
      offUnmeasuredBefore: MetricRow[];
      /** Off last run, not measured now (an entry removed, a child gone). */
      offGoneNow: MetricRow[];
      stillOff: number;
    };

/**
 * Since the last run on the same `--out`: only when it measured the same
 * state under the same picks at the same size, with rows of this meaning.
 */
export function deltaSinceLast(
  prev: PreviousRun | null,
  now: {
    proto: string;
    tolerance: Record<string, number>;
    scene: string | null;
    picks: Record<string, string>;
    size: { w: number; h: number };
    rows: readonly MetricRow[];
  },
): Delta {
  if (prev === null)
    return { kind: "none", why: "no earlier run on this --out" };
  if (prev.reportVersion !== REPORT_VERSION) {
    return {
      kind: "none",
      why: "the earlier run on this --out was read by an older report (positions were frame-relative)",
    };
  }
  if (prev.proto !== now.proto) {
    return {
      kind: "none",
      why: `the earlier run on this --out measured another prototype (${prev.proto})`,
    };
  }
  if (
    JSON.stringify(sortedNum(prev.tolerance)) !==
    JSON.stringify(sortedNum(now.tolerance))
  ) {
    return {
      kind: "none",
      why: "the earlier run on this --out judged under another tolerance",
    };
  }
  if (prev.scene !== now.scene) {
    return {
      kind: "none",
      why: "the earlier run on this --out measured another state",
    };
  }
  if (
    JSON.stringify(sorted(prev.picks)) !== JSON.stringify(sorted(now.picks))
  ) {
    return {
      kind: "none",
      why: "the earlier run on this --out measured other picks",
    };
  }
  if (prev.size.w !== now.size.w || prev.size.h !== now.size.h) {
    return {
      kind: "none",
      why: "the earlier run on this --out measured another size",
    };
  }
  const before = new Map(prev.rows.map((r) => [id(r), r]));
  const after = new Map(now.rows.map((r) => [id(r), r]));
  const judged = (r: MetricRow | undefined): "off" | "ok" | "absent" =>
    r === undefined || r.unread ? "absent" : r.ok ? "ok" : "off";
  const fixed: MetricRow[] = [];
  const newlyOff: MetricRow[] = [];
  const offUnmeasuredBefore: MetricRow[] = [];
  const offGoneNow: MetricRow[] = [];
  let stillOff = 0;
  for (const r of now.rows) {
    const was = judged(before.get(id(r)));
    const is = judged(r);
    // A fixed row is named by the values it had when it was off.
    if (was === "off" && is === "ok") fixed.push(before.get(id(r))!);
    else if (was === "ok" && is === "off") newlyOff.push(r);
    else if (was === "absent" && is === "off") offUnmeasuredBefore.push(r);
    else if (was === "off" && is === "off") stillOff++;
  }
  for (const r of prev.rows) {
    if (judged(r) === "off" && after.get(id(r)) === undefined)
      offGoneNow.push(r);
  }
  return {
    kind: "compared",
    at: prev.at ?? null,
    fixed,
    newlyOff,
    offUnmeasuredBefore,
    offGoneNow,
    stillOff,
  };
}

const sorted = (o: Record<string, string>): [string, string][] =>
  Object.entries(o).sort(([a], [b]) => a.localeCompare(b));
const sortedNum = (o: Record<string, number>): [string, number][] =>
  Object.entries(o).sort(([a], [b]) => a.localeCompare(b));

// --- text ------------------------------------------------------------------

const clip = (s: string, n: number): string =>
  s.length > n ? `${s.slice(0, n - 1)}…` : s;

/** `color #6b6b76 → #a3a3ad (ΔE 21.7)`, a position naming its parent. */
export function causeTitle(
  c: Pick<Cause, "prop" | "mock" | "app" | "delta"> & {
    relativeTo?: string;
    varied?: boolean;
  },
): string {
  const prop =
    c.relativeTo !== undefined
      ? `${c.prop} in ${clip(c.relativeTo, 32)}`
      : c.prop;
  if (c.prop === "only in mock") return `only in mock: ${clip(c.mock, 60)}`;
  if (c.prop === "only in app") return `only in app: ${clip(c.app, 60)}`;
  const d = c.delta && c.delta !== "≠" ? ` (${c.delta})` : "";
  const about = c.varied ? "≈" : "";
  return `${prop}  ${about}${clip(c.mock, 40)} → ${about}${clip(c.app, 40)}${d}`;
}

/** The parts a cause touches, the first few named. */
function partsText(c: Cause, shown = 4): string {
  const keys: string[] = [];
  for (const r of c.rows) if (!keys.includes(r.key)) keys.push(r.key);
  const named = keys.slice(0, shown).map((k) => clip(k, 40));
  return `${named.join(", ")}${keys.length > shown ? `, +${keys.length - shown} more` : ""}`;
}

/** What decides a cause's rows: `[decided: decisions.3 primitive-gap]`, `[2 of 5 decided]`, or nothing. */
function decidedText(c: Cause): string {
  const by = c.rows.flatMap((r) => (r.decidedBy ? [r.decidedBy] : []));
  if (by.length === 0) return "";
  const ats = [...new Set(by.map((b) => `${b.at} ${b.kind}`))];
  return by.length === c.rows.length
    ? `  [decided: ${ats.join(", ")}]`
    : `  [${by.length} of ${c.rows.length} decided: ${ats.join(", ")}]`;
}

/** One cause's line, `×N` when it repeats. */
export function causeLine(c: Cause): string {
  const n = c.rows.length;
  const first = c.rows[0]!;
  const title = causeTitle({ ...c, relativeTo: first.relativeTo });
  const count = n > 1 ? `×${n}  ` : "";
  return `${count}${title}  — ${partsText(c)}${decidedText(c)}`;
}

/** The app source, when every row of the cause names the same one. */
function sharedSource(c: Cause): string | null {
  const s = c.rows[0]!.appSource;
  if (s === undefined) return null;
  return c.rows.every((r) => r.appSource === s) ? s : null;
}

const ACROSS = "across areas";

/**
 * The per-state report: raw count, delta, area roll-up, causes by area.
 * `total` is every compared value (ok, off and unread).
 */
export function metricsReportText(arg: {
  rows: readonly PlacedRow[];
  total: number;
  delta: Delta;
  areaOrder: readonly string[];
  tableFile: string;
}): string {
  const off = arg.rows.filter((r) => !r.ok && !r.unread);
  const causes = collapseByCause(arg.rows);
  const decided = off.filter((r) => r.decidedBy !== undefined).length;
  const out: string[] = [];
  out.push(
    `values off:   ${off.length} of ${arg.total} (raw) — ${causes.length} difference${causes.length === 1 ? "" : "s"} once rows sharing one cause are one line${decided > 0 ? `; ${decided} of the values off decided, ${off.length - decided} not` : ""}; the full table: ${arg.tableFile}`,
  );
  out.push(deltaText(arg.delta));

  // Areas, in the layout's order; a cause spanning several areas goes first.
  const areaNames = [
    ...arg.areaOrder,
    ...new Set(
      off.map((r) => r.area).filter((a) => !arg.areaOrder.includes(a)),
    ),
  ];
  const home = (c: Cause): string =>
    c.areas.length > 1 ? ACROSS : c.areas[0]!;
  const groups = [ACROSS, ...areaNames]
    .map((name) => ({ name, causes: causes.filter((c) => home(c) === name) }))
    .filter((g) => g.causes.length > 0);
  if (areaNames.length > 1) {
    out.push("by area:");
    const w = Math.max(...areaNames.map((a) => a.length));
    for (const a of areaNames) {
      const rows = off.filter((r) => r.area === a).length;
      const own = causes.filter((c) => c.areas.includes(a)).length;
      out.push(
        `  ${a.padEnd(w)}  ${rows === 0 ? "matches" : `${own} difference${own === 1 ? "" : "s"} (${rows} value${rows === 1 ? "" : "s"} off)`}`,
      );
    }
  }
  if (causes.length > 0)
    out.push("differences (most repeated first in each area):");
  for (const g of groups) {
    if (groups.length > 1 || g.name !== "page") {
      out.push(g.name === ACROSS ? `  ${ACROSS}:` : `  ${g.name}:`);
    }
    for (const c of g.causes) {
      out.push(
        `    ${causeLine(c)}${g.name === ACROSS ? `  [${c.areas.join(", ")}]` : ""}`,
      );
      const src = sharedSource(c);
      if (src !== null) out.push(`      ↳ app ${src}`);
    }
  }
  return out.join("\n");
}

function deltaText(d: Delta): string {
  if (d.kind === "none") return `since last run: no delta — ${d.why}`;
  const n = (rows: MetricRow[], word: string): string | null =>
    rows.length > 0 ? `${rows.length} ${word}` : null;
  const parts = [
    n(d.fixed, "fixed"),
    n(d.newlyOff, "newly off"),
    n(d.offUnmeasuredBefore, "off and not measured before"),
    n(d.offGoneNow, "off before and not measured now"),
    `${d.stillOff} still off`,
  ].filter((p) => p !== null);
  const lines = [
    `since last run${d.at ? ` (${d.at})` : ""}: ${parts.join(", ")}`,
  ];
  const list = (label: string, rows: MetricRow[]): void => {
    if (rows.length === 0) return;
    const causes = collapseByCause(
      rows.map((r) => ({ ...r, ok: false, area: "" })),
    );
    const shown = causes.slice(0, 8).map((c) => causeLine(c));
    lines.push(`  ${label}:`);
    for (const s of shown) lines.push(`    ${s}`);
    if (causes.length > 8) lines.push(`    … ${causes.length - 8} more`);
  };
  list("fixed", d.fixed);
  list("newly off", d.newlyOff);
  return lines.join("\n");
}

/** The verdict's short form: the top causes, counted. */
export function causesSummary(rows: readonly PlacedRow[], n = 8): string {
  const causes = collapseByCause(rows);
  const s = causes
    .slice(0, n)
    .map(
      (c) =>
        `${c.rows.length > 1 ? `×${c.rows.length} ` : ""}${c.rows[0]!.key} ${causeTitle({ ...c, relativeTo: c.rows[0]!.relativeTo })}`,
    )
    .join("; ");
  return `${s}${causes.length > n ? ` … (${causes.length - n} more differences)` : ""}`;
}
