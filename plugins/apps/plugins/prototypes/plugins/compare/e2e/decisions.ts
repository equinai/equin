/**
 * A decision for every difference left. A mapping's `decisions` list says,
 * for each difference between the mock and the app the run will not see
 * fixed, which of a CLOSED set of kinds it is and what backs it — an open
 * task, a decision the user answered, or words they typed in a conversation.
 * It replaced five free-text escape lists (`leftOff`, `mockOnly`, `appOnly`,
 * `skipScenes`, `themeDefaults`), under which 21 views of one mock stayed
 * skipped behind a note written for another task and a whole view was never
 * measured.
 *
 * A decision is about one target:
 *
 * - `view` — declared states of the mock the run does not open;
 * - `mock` / `app` — what one side draws and the other does not (a
 *   selector; its subtree leaves that side's coverage);
 * - `token-group` — a group this view reads that the theme leaves at its
 *   defaults;
 * - `value` — off values: parts (row keys), the row properties (one, or the
 *   sides a merged line names: `padding-right`, `padding-left`) and the mock
 *   and app values it was decided against;
 * - `pair` — an aspect a paired element differs in (./verdicts.ts): the
 *   aspect, optionally the area and the parts (as the verdict names them),
 *   and the verdicts it was decided against (`against`) — one entry may
 *   cover one cause on many parts, or an area's aspect.
 *
 * It goes stale, and fails the run, when what it was made against is gone:
 * the difference resolved, the mock's value changed, the app's value changed
 * under a kind the user set, a pair's verdict changed, the task it cites closed, its target matching
 * nothing. A difference nobody has decided yet is written `open` — kept in
 * the file for the next reader, always failing the gate.
 *
 * Pure but for nothing: the run reads the task and decision facts
 * (./decision-refs.ts) and the measurements, and this module judges them.
 * Tested in ./decisions.test.ts.
 */

import { z } from "zod";
import {
  conversationIdKind,
  taskIdKind,
} from "@plugins/tasks/plugins/task-ids/core";
import {
  findSaid,
  SaidWordsSchema,
  typedParts,
  type SaidSources,
} from "@plugins/tasks/plugins/task-request/core";
import { decisionIdKind } from "@plugins/tasks/plugins/decisions/core";
import type { MetricRow } from "./values";
import { valueKey } from "./report";
import { ASPECTS, type Aspect } from "./verdicts";
import {
  sameVerdict,
  verdictKey,
  type PairDifference,
} from "./pair-differences";

// --- the closed set of kinds ------------------------------------------------

/** What backs a kind: an open task (in a background supervisor's area, when named), or the user's own word (a decision they answered, or a quote of a message they typed). */
type Backing =
  { kind: "task"; area: string | null } | { kind: "user" } | { kind: "none" };

export interface KindSpec {
  label: string;
  /** Who may set it: an agent (an open task backs it) or the user (their answer or their words do). */
  by: "agent" | "user" | "nobody";
  backing: Backing;
}

/**
 * The kinds, as data. `area` names the background supervisor whose tree the
 * cited task must sit in (the task, or an ancestor, filed into it).
 */
export const DECISION_KINDS = {
  "primitive-gap": {
    label: "Primitive gap",
    by: "agent",
    backing: { kind: "task", area: "UI Design" },
  },
  "deferred-app-work": {
    label: "Deferred app work",
    by: "agent",
    backing: { kind: "task", area: null },
  },
  "tool-limit": {
    label: "Tool limit",
    by: "agent",
    backing: { kind: "task", area: "Harness" },
  },
  "app-better": {
    label: "App better than the mock",
    by: "user",
    backing: { kind: "user" },
  },
  "mock-placeholder": {
    label: "Mock placeholder",
    by: "user",
    backing: { kind: "user" },
  },
  "user-decided": {
    label: "Decided by the user",
    by: "user",
    backing: { kind: "user" },
  },
  open: {
    label: "Open (not decided)",
    by: "nobody",
    backing: { kind: "none" },
  },
} as const satisfies Record<string, KindSpec>;

export type DecisionKind = keyof typeof DECISION_KINDS;
const KIND_NAMES = Object.keys(DECISION_KINDS) as [
  DecisionKind,
  ...DecisionKind[],
];

const TARGETS = [
  "view",
  "mock",
  "app",
  "token-group",
  "value",
  "pair",
] as const;
export type TargetKind = (typeof TARGETS)[number];

// --- the file's shape -------------------------------------------------------

/** One `decisions` entry as written. Combinations are checked in {@link parseDecisions}. */
export const DecisionEntrySchema = z
  .object({
    /** What the decision is about. */
    on: z.enum(TARGETS),
    kind: z.enum(KIND_NAMES),
    /** Why — printed with the decision on every run. */
    reason: z.string().min(1),
    /** The task backing an agent's kind (`task-…`). */
    task: taskIdKind.schema.optional(),
    /** A user's kind: the decision they answered (`dec-…`), with a pick or a note. */
    decision: decisionIdKind.schema.optional(),
    /**
     * A user's kind, when they decided in a conversation: their own words,
     * verbatim, and the conversation they typed them in. Checked as
     * `add_task`'s `user_request.said` is (task-request's `findSaid`).
     */
    said: z
      .object({
        conversation: conversationIdKind.schema,
        words: SaidWordsSchema,
      })
      .strict()
      .optional(),
    /** app-better: in which way the app is better. */
    better: z.string().min(1).optional(),
    /**
     * primitive-gap: the shared parts (`primitives/icon-button`) and theme
     * settings (`--primary-action`) weighed, and what each lacks to draw the
     * mock. Held against what the run knows of the difference (./gap-claims.ts).
     */
    tried: z
      .array(
        z.union([
          z
            .object({
              part: z.string().min(1),
              lacks: z.string().trim().min(1),
            })
            .strict(),
          z
            .object({
              setting: z.union([
                z.string().min(1),
                z.array(z.string().min(1)).min(1),
              ]),
              lacks: z.string().trim().min(1),
            })
            .strict(),
        ]),
      )
      .min(1)
      .optional(),
    /** Only under these mock picks. */
    when: z.record(z.string(), z.string()).optional(),
    /** Only in this declared state (`start` or a scene); for `view`, the view. */
    scene: z.string().min(1).optional(),
    /** view: several views at once. */
    scenes: z.array(z.string().min(1)).min(1).optional(),
    /** mock: the selector, in the mock's document. */
    mock: z.string().min(1).optional(),
    /** app: the selector, in the app's document. */
    app: z.string().min(1).optional(),
    /** token-group: the group. */
    group: z.string().min(1).optional(),
    /**
     * value: the row keys (`part`, `part › 2 text`), as the report names them.
     * pair: the parts, as the verdict names them (`Play`, or the element of
     * a collapsed part: `span.ico`); absent, any part (in `area`, if named).
     */
    parts: z.array(z.string().min(1)).min(1).optional(),
    /** pair: the layout area (`sidebar`, `bottom bar`), as the verdict names it. */
    area: z.string().min(1).optional(),
    /** pair: the aspect, or several (`shape`, `icon`, …). */
    aspect: z
      .union([
        z.enum(ASPECTS as [Aspect, ...Aspect[]]),
        z.array(z.enum(ASPECTS as [Aspect, ...Aspect[]])).min(1),
      ])
      .optional(),
    /** pair: the verdicts it was decided against, as the run prints them (`radius 22 → 0`). */
    against: z.array(z.string().min(1)).min(1).optional(),
    /**
     * value: the row property, or several (the sides a merged line names —
     * `["padding-right", "padding-left"]`). Never a family name: a family
     * would claim sides that were never off at these values.
     */
    prop: z
      .union([z.string().min(1), z.array(z.string().min(1)).min(1)])
      .optional(),
    /** value: the mock's value it was decided against, as the report prints it. */
    mockValue: z.string().optional(),
    /** value: the app's value it was decided against. */
    appValue: z.string().optional(),
  })
  .strict();

export type DecisionEntry = z.infer<typeof DecisionEntrySchema>;

export type Target =
  | { on: "view"; scenes: string[] }
  | { on: "mock"; selector: string }
  | { on: "app"; selector: string }
  | { on: "token-group"; group: string }
  | {
      on: "value";
      parts: string[];
      props: string[];
      mockValue: string;
      appValue: string;
    }
  | {
      on: "pair";
      area?: string;
      parts?: string[];
      aspects: Aspect[];
      against: string[];
    };

/** A shared part, or theme settings, a gap was weighed against, and what it lacks. */
export type Tried =
  { part: string; lacks: string } | { settings: string[]; lacks: string };

/** One decision, read and shape-checked. */
export interface Decision {
  /** `decisions.3` — how every line names it. */
  at: string;
  target: Target;
  kind: DecisionKind;
  reason: string;
  task?: string;
  decision?: string;
  said?: { conversation: string; words: string };
  better?: string;
  tried?: Tried[];
  when?: Record<string, string>;
  /** The state it is scoped to (not for `view`). */
  scene?: string;
}

const FIELDS_OF: Record<TargetKind, readonly (keyof DecisionEntry)[]> = {
  view: ["scene", "scenes"],
  mock: ["mock", "scene"],
  app: ["app", "scene"],
  "token-group": ["group", "scene"],
  value: ["parts", "prop", "mockValue", "appValue", "scene"],
  pair: ["area", "parts", "aspect", "against", "scene"],
};
const TARGET_FIELDS = [
  "scene",
  "scenes",
  "mock",
  "app",
  "group",
  "parts",
  "prop",
  "mockValue",
  "appValue",
  "area",
  "aspect",
  "against",
] as const;

/**
 * Shape and combination problems, by entry: each target its own fields,
 * each kind its own backing — never one for another (a task on a user's
 * kind would read as approval nobody gave).
 */
export function parseDecisions(
  entries: readonly DecisionEntry[],
  /** Every declared state: `start`, then each scene. */
  states: readonly string[],
): { decisions: Decision[]; problems: string[] } {
  const problems: string[] = [];
  const decisions: Decision[] = [];
  entries.forEach((e, i) => {
    const at = `decisions.${i}`;
    const own: string[] = [];
    for (const f of TARGET_FIELDS) {
      if (e[f] !== undefined && !FIELDS_OF[e.on].includes(f)) {
        own.push(`"${f}" is not a field of a decision on ${e.on}`);
      }
    }
    const spec: KindSpec = DECISION_KINDS[e.kind];
    const needTask = spec.backing.kind === "task";
    const needUser = spec.backing.kind === "user";
    if (needTask && e.task === undefined)
      own.push(`kind ${e.kind} needs "task": the open task filed for it`);
    if (!needTask && e.task !== undefined)
      own.push(
        `kind ${e.kind} takes no "task"${needUser ? ` — it is the user's: cite their answer in "decision", or their words in "said"` : ""}`,
      );
    if (needUser && (e.decision === undefined) === (e.said === undefined))
      own.push(
        `kind ${e.kind} is the user's to set: it needs ${e.said === undefined ? "" : "only one of "}"decision", a dec-… the user answered, or "said", their own words and the conversation they typed them in`,
      );
    for (const f of ["decision", "said"] as const)
      if (!needUser && e[f] !== undefined)
        own.push(`kind ${e.kind} takes no "${f}"`);
    if (e.kind === "app-better" && e.better === undefined)
      own.push(
        `kind app-better needs "better": in which way the app is better`,
      );
    if (e.kind !== "app-better" && e.better !== undefined)
      own.push(`"better" belongs to kind app-better`);
    if (e.kind !== "primitive-gap" && e.tried !== undefined)
      own.push(`"tried" belongs to kind primitive-gap`);
    if (e.kind === "primitive-gap" && e.on === "view")
      own.push(
        `a view is no primitive: measure it, or decide it deferred-app-work`,
      );
    if (e.kind === "primitive-gap" && e.on === "token-group")
      own.push(`a token group is the theme's to set: no primitive gap`);
    const sceneOk = (s: string, field: string): void => {
      if (!states.includes(s))
        own.push(
          `${field}: the prototype declares no state "${s}" (${states.join(", ")})`,
        );
    };
    let target: Target | null = null;
    switch (e.on) {
      case "view": {
        const scenes = [
          ...(e.scene !== undefined ? [e.scene] : []),
          ...(e.scenes ?? []),
        ];
        if (scenes.length === 0)
          own.push(`a decision on a view names it: "scene" or "scenes"`);
        for (const s of scenes) sceneOk(s, "scene");
        target = { on: "view", scenes };
        break;
      }
      case "mock":
      case "app": {
        const sel = e.on === "mock" ? e.mock : e.app;
        if (sel === undefined)
          own.push(`a decision on ${e.on} names its selector: "${e.on}"`);
        else target = { on: e.on, selector: sel };
        break;
      }
      case "token-group":
        if (e.group === undefined)
          own.push(`a decision on a token-group names it: "group"`);
        else target = { on: "token-group", group: e.group };
        break;
      case "value":
        if (
          e.parts === undefined ||
          e.prop === undefined ||
          e.mockValue === undefined ||
          e.appValue === undefined
        ) {
          own.push(
            `a decision on values records what it was made against: "parts", "prop", "mockValue" and "appValue", as the report prints them`,
          );
        } else {
          target = {
            on: "value",
            parts: e.parts,
            props: typeof e.prop === "string" ? [e.prop] : e.prop,
            mockValue: e.mockValue,
            appValue: e.appValue,
          };
        }
        break;
      case "pair":
        if (e.aspect === undefined || e.against === undefined) {
          own.push(
            `a decision on pairs records what it was made against: "aspect" and "against" (each verdict as the run prints it), with "area" and "parts" to narrow it`,
          );
        } else {
          target = {
            on: "pair",
            ...(e.area !== undefined ? { area: e.area } : {}),
            ...(e.parts !== undefined ? { parts: e.parts } : {}),
            aspects: typeof e.aspect === "string" ? [e.aspect] : e.aspect,
            against: e.against,
          };
        }
        break;
    }
    if (e.on !== "view" && e.scene !== undefined) sceneOk(e.scene, "scene");
    if (own.length > 0 || target === null) {
      problems.push(...own.map((p) => `${at}: ${p}`));
      return;
    }
    decisions.push({
      at,
      target,
      kind: e.kind,
      reason: e.reason,
      task: e.task,
      decision: e.decision,
      said: e.said,
      better: e.better,
      tried: e.tried?.map((t) =>
        "part" in t
          ? t
          : {
              settings: typeof t.setting === "string" ? [t.setting] : t.setting,
              lacks: t.lacks,
            },
      ),
      when: e.when,
      scene: e.on === "view" ? undefined : e.scene,
    });
  });
  return { decisions, problems };
}

/** Whether a decision applies under these picks in this state (null: entries for every state only). */
export function appliesTo(
  d: Decision,
  effective: Readonly<Record<string, string>>,
  state: string | null,
): boolean {
  return (
    Object.entries(d.when ?? {}).every(([n, v]) => effective[n] === v) &&
    (d.scene === undefined || d.scene === state)
  );
}

// --- what backs it ----------------------------------------------------------

/** What main's database says about the ids the decisions cite (./decision-refs.ts). */
export interface RefFacts {
  tasks: ReadonlyMap<
    string,
    {
      status: string;
      /** The background supervisors the task's tree is filed into (itself or an ancestor). */
      areas: readonly string[];
    }
  >;
  decisions: ReadonlyMap<
    string,
    {
      label: string;
      /** The user's answer: their latest pick, else their latest note (`pick` null). */
      answer: {
        pick: string | null;
        words: string;
        /** Their newest note after the pick: it may overrule it. */
        laterNote: string | null;
      } | null;
    }
  >;
  /** By conversation: what the user typed there (absent: main has no such conversation). */
  conversations: ReadonlyMap<string, SaidSources>;
}

const CLOSED_TASK = new Set(["done", "dropped"]);

/**
 * Why a decision's backing does not hold, or null. A task must exist, be
 * open (neither done nor dropped — a closed one expires the decision) and,
 * for a kind that names an area, sit in that supervisor's tree. A decision
 * must exist and carry the user's answer; quoted words must be found among
 * what the user typed in the conversation named.
 */
export function backingProblem(d: Decision, facts: RefFacts): string | null {
  const spec: KindSpec = DECISION_KINDS[d.kind];
  if (spec.backing.kind === "task") {
    const t = d.task === undefined ? undefined : facts.tasks.get(d.task);
    if (t === undefined) return `${d.task}: main has no such task`;
    if (CLOSED_TASK.has(t.status))
      return `expired: ${d.task} is ${t.status} — fix the difference, or decide it again`;
    const area = spec.backing.area;
    if (
      area !== null &&
      !t.areas.some((a) => a.toLowerCase() === area.toLowerCase())
    ) {
      return `${d.task} is not a ${area} task (filed into ${t.areas.join(", ") || "no background supervisor"}) — a ${spec.label.toLowerCase()} is filed with the ${area} supervisor`;
    }
    return null;
  }
  if (spec.backing.kind === "user") {
    if (d.said !== undefined) return saidProblem(d.said, facts);
    const x =
      d.decision === undefined ? undefined : facts.decisions.get(d.decision);
    if (x === undefined) return `${d.decision}: main has no such decision`;
    if (x.answer === null)
      return `${d.decision} (${x.label}) has no answer from the user yet (no pick, no note) — only the user decides this kind`;
    return null;
  }
  return null;
}

/** Why quoted words do not hold as the user's, naming what was looked for. */
function saidProblem(
  said: NonNullable<Decision["said"]>,
  facts: RefFacts,
): string | null {
  const from = facts.conversations.get(said.conversation);
  if (from === undefined)
    return `${said.conversation}: main has no such conversation, so nothing shows the user said ${JSON.stringify(said.words)}`;
  const found = findSaid(said.words, from);
  if (found.kind === "found") return null;
  const quote = JSON.stringify(said.words);
  return found.inLaunchPrompt
    ? `${quote} is in a prompt ${said.conversation} was launched with or got back in its composer, but no record that still counts says a person typed it (an app template, an agent's text, or a description edited since; sending that prompt again does not make it theirs) — quote words the user typed`
    : `no message the user typed in ${said.conversation} contains ${quote} — quote their words verbatim, from one message (an event, a supervisor's brief or a question's options never count)`;
}

/** Every task, decision and conversation id the decisions cite. */
export function citedIds(decisions: readonly Decision[]): {
  tasks: string[];
  decisions: string[];
  conversations: string[];
} {
  return {
    tasks: [...new Set(decisions.flatMap((d) => (d.task ? [d.task] : [])))],
    decisions: [
      ...new Set(decisions.flatMap((d) => (d.decision ? [d.decision] : []))),
    ],
    conversations: [
      ...new Set(
        decisions.flatMap((d) => (d.said ? [d.said.conversation] : [])),
      ),
    ],
  };
}

// --- values -----------------------------------------------------------------

/** The row is one this value decision is about (its parts and property), whatever its values. */
export function isAbout(
  t: Extract<Target, { on: "value" }>,
  row: Pick<MetricRow, "key" | "prop">,
): boolean {
  return t.parts.includes(row.key) && t.props.includes(row.prop);
}

/**
 * The decision covering an off row, or null: one about it whose recorded
 * mock value is the row's (to the half pixel), and — for a user's kind, who
 * approved one look — whose app value is too. A task's kind stays on an app
 * value that moved and still differs. `usable` holds the decisions whose
 * backing holds (and `open` ones: an open item covers its row as known and
 * undecided, failing the gate once, as open).
 */
export function coveringDecision(
  row: MetricRow,
  usable: readonly Decision[],
): Decision | null {
  if (row.ok || row.unread) return null;
  for (const d of usable) {
    if (d.target.on !== "value" || !isAbout(d.target, row)) continue;
    if (valueKey(row.mock) !== valueKey(d.target.mockValue)) continue;
    const user = DECISION_KINDS[d.kind].by === "user";
    if (user && valueKey(row.app) !== valueKey(d.target.appValue)) continue;
    return d;
  }
  return null;
}

// --- pairs -------------------------------------------------------------------

/** The pair is in this decision's scope (its area and parts), whatever it differs in. */
export function pairInScope(
  t: Extract<Target, { on: "pair" }>,
  p: Pick<PairDifference, "area" | "part" | "el">,
): boolean {
  return (
    (t.area === undefined || t.area === p.area) &&
    (t.parts === undefined ||
      t.parts.includes(p.part) ||
      t.parts.includes(p.el))
  );
}

/** The difference is one this pair decision is about (its scope and aspects), whatever its values. */
export function isAboutPair(
  t: Extract<Target, { on: "pair" }>,
  d: PairDifference,
): boolean {
  return t.aspects.includes(d.aspect) && pairInScope(t, d);
}

/**
 * The decision covering a pair's differing aspect, or null: one about it
 * that was decided against this verdict. `usable` as for values (backed, or
 * open: an open item covers its difference as known and undecided).
 */
export function coveringPairDecision(
  d: PairDifference,
  usable: readonly Decision[],
): Decision | null {
  for (const x of usable) {
    if (x.target.on !== "pair" || !isAboutPair(x.target, d)) continue;
    if (x.target.against.some((a) => sameVerdict(d.aspect, a, d.what)))
      return x;
  }
  return null;
}

// --- what each decision met, across the run's states ----------------------

/** What the run saw of one decision, gathered state by state. */
export interface Sighting {
  /** The measured states it applied to. */
  states: string[];
  /** value: every row it is about (ok or off), with its state. */
  rows: { state: string; row: MetricRow }[];
  /** mock / app: visible elements its selector matched, summed. */
  matched: number;
  /** mock / app: its own elements the matcher paired by a pin, words or name — the other side draws them. */
  paired: { state: string; how: string; other: string }[];
  /** mock / app: its own elements the matcher left unpaired (or paired by position only). */
  unpaired: number;
  /** token-group: states where the group read at its defaults. */
  atDefaults: string[];
  /** pair: pairs in its scope (its area and parts), whatever they differ in. */
  pairsInScope: number;
  /**
   * pair: every difference it is about (its scope and aspects): whether it
   * covers it, and whether any decision does.
   */
  pairDiffs: { diff: PairDifference; covered: boolean; decided: boolean }[];
}

export const emptySighting = (): Sighting => ({
  states: [],
  rows: [],
  matched: 0,
  paired: [],
  unpaired: 0,
  atDefaults: [],
  pairsInScope: 0,
  pairDiffs: [],
});

/** How one decision stands at the end of the run. */
export type Standing =
  | { kind: "holds"; notes: string[] }
  | { kind: "open" }
  | { kind: "stale"; why: string }
  | { kind: "invalid"; why: string }
  /** It applied to no state this run measured: not judged. */
  | { kind: "not-checked" };

const list = (xs: readonly string[], n = 4): string =>
  `${xs.slice(0, n).join(", ")}${xs.length > n ? `, +${xs.length - n} more` : ""}`;

/**
 * Judge one decision from its backing and what the run saw: invalid (its
 * task or decision does not back it), open, stale (resolved, the mock
 * changed, a user-approved app value changed, its target matched nothing),
 * not checked (no measured state it applies to), or it holds.
 */
export function judge(
  d: Decision,
  seen: Sighting,
  backing: string | null,
  /** view: the run measured all declared states this mapping does not hand off. */
  runOpensViews: boolean,
): Standing {
  if (backing !== null) return { kind: "invalid", why: backing };
  if (d.target.on === "view") {
    if (!runOpensViews) return { kind: "not-checked" };
    return d.kind === "open" ? { kind: "open" } : { kind: "holds", notes: [] };
  }
  if (seen.states.length === 0) return { kind: "not-checked" };
  const stale = staleWhy(d, seen, runOpensViews);
  if (stale !== null) return { kind: "stale", why: stale.why };
  if (d.kind === "open") return { kind: "open" };
  return { kind: "holds", notes: notesOf(d, seen) };
}

function staleWhy(
  d: Decision,
  seen: Sighting,
  /** The run measured every state: a verdict seen nowhere is gone, not elsewhere. */
  complete: boolean,
): { why: string } | null {
  const t = d.target;
  switch (t.on) {
    case "pair": {
      const scope = `${t.parts ? list(t.parts, 3) : "any part"}${t.area ? ` in ${t.area}` : ""}`;
      // Absence is judged only on a run that measured every view: on one
      // view, the rest may hold it.
      if (seen.pairsInScope === 0)
        return complete
          ? {
              why: `orphaned: no measured pair is ${scope} — remove it, or name the area and parts as the verdict does`,
            }
          : null;
      const unmet = t.against.filter(
        (a) =>
          !seen.pairDiffs.some(
            (x) => x.covered && sameVerdict(x.diff.aspect, a, x.diff.what),
          ),
      );
      if (unmet.length === 0) return null;
      // On one view, a verdict not seen may be drawn by another: nothing to say.
      if (!complete) return null;
      // The verdict changed: a difference it is about that no decision
      // covers, of the same aspect, on a part it names (or, naming none,
      // that it covers elsewhere) — never another decision's difference.
      const coveredParts = new Set(
        seen.pairDiffs.filter((x) => x.covered).map((x) => x.diff.part),
      );
      const changed = seen.pairDiffs.find(
        (x) =>
          !x.decided &&
          (t.parts !== undefined || coveredParts.has(x.diff.part)),
      );
      if (changed)
        return {
          why: `void, the verdict changed: ${changed.diff.part} ${changed.diff.aspect} is "${verdictKey(changed.diff.aspect, changed.diff.what)}" now [${changed.diff.state}] (decided against ${unmet.map((u) => `"${u}"`).join(", ")}) — decide it again`,
        };
      return unmet.length === t.against.length
        ? {
            why: `resolved: ${scope} no longer differs in ${t.aspects.join(", ")} as decided — remove it`,
          }
        : {
            why: `resolved in part: ${unmet.map((u) => `"${u}"`).join(", ")} seen nowhere now — drop ${unmet.length === 1 ? "it" : "them"} from "against"`,
          };
    }
    case "view":
      return null;
    case "mock":
    case "app": {
      if (seen.matched === 0)
        return {
          why: `orphaned: ${t.selector} matches nothing on screen in the ${t.on} (${seen.states.join(", ")}) — remove it, or point it at what it meant`,
        };
      // Every element it decides is paired by a pin, its words or its name:
      // the other side draws it now.
      const p = seen.paired[0];
      if (p !== undefined && seen.unpaired === 0)
        return {
          why: `resolved: the ${t.on === "mock" ? "app" : "mock"} draws it now — paired by ${p.how} with ${p.other} [${p.state}]${seen.paired.length > 1 ? ` (+${seen.paired.length - 1} more)` : ""}; remove it, or split the pair (the mapping's "match") if the pairing is wrong`,
        };
      return null;
    }
    case "token-group":
      return seen.atDefaults.length === 0
        ? {
            why: `resolved: the theme sets ${t.group} now, or no measured view reads it at its defaults — remove it`,
          }
        : null;
    case "value": {
      if (seen.rows.length === 0) {
        return {
          why: `orphaned: no measured row is ${list(t.parts)} · ${t.props.join(", ")} — remove it, or name the parts and properties as the full table does`,
        };
      }
      const seenParts = new Set(seen.rows.map((r) => r.row.key));
      const missing = t.parts.filter((p) => !seenParts.has(p));
      if (missing.length > 0) {
        return {
          why: `orphaned in part: ${list(missing)} measured nowhere — drop them from "parts"`,
        };
      }
      const judged = seen.rows.filter((r) => !r.row.unread);
      if (judged.length === 0) {
        return {
          why: `nothing to decide: ${list(t.parts)} · ${t.props.join(", ")} is not readable on one side (a ? row, never counted off) — remove it`,
        };
      }
      const mockMoved = judged.filter(
        (r) => valueKey(r.row.mock) !== valueKey(t.mockValue),
      );
      if (mockMoved.length > 0) {
        const r = mockMoved[0]!;
        return {
          why: `void, the mock changed: ${r.row.key} ${r.row.prop} is ${r.row.mock} in the mock now (decided against ${t.mockValue}) — decide it again`,
        };
      }
      const fixed = judged.filter((r) => r.row.ok);
      if (fixed.length > 0) {
        return {
          why: `resolved: ${list([...new Set(fixed.map((r) => r.row.key))])} within tolerance now — remove ${fixed.length === judged.length ? "the decision" : "those parts"}`,
        };
      }
      if (DECISION_KINDS[d.kind].by === "user") {
        const moved = judged.filter(
          (r) => valueKey(r.row.app) !== valueKey(t.appValue),
        );
        if (moved.length > 0) {
          const r = moved[0]!;
          return {
            why: `void, the app changed: ${r.row.key} ${r.row.prop} is ${r.row.app} in the app now (the user approved ${t.appValue}) — ask again`,
          };
        }
      }
      return null;
    }
  }
}

function notesOf(d: Decision, seen: Sighting): string[] {
  const t = d.target;
  if (t.on !== "value") return [];
  const moved = seen.rows.filter(
    (r) => !r.row.unread && valueKey(r.row.app) !== valueKey(t.appValue),
  );
  if (moved.length === 0) return [];
  return [
    `the app's value moved and still differs: ${moved[0]!.row.key} is ${moved[0]!.row.app} now (recorded ${t.appValue}) — update appValue`,
  ];
}

// --- the closing block ------------------------------------------------------

export function targetText(t: Target): string {
  switch (t.on) {
    case "view":
      return `view ${t.scenes.join(", ")}`;
    case "mock":
      return `drawn by the mock only: ${t.selector}`;
    case "app":
      return `drawn by the app only: ${t.selector}`;
    case "token-group":
      return `token group ${t.group} at its defaults`;
    case "value":
      return `${t.props.join(", ")} ${t.mockValue} → ${t.appValue} on ${list(t.parts, 3)}`;
    case "pair":
      return `${t.aspects.join(", ")} ${list(t.against, 2)} on ${t.parts ? list(t.parts, 3) : "any part"}${t.area ? ` in ${t.area}` : ""}`;
  }
}

/** The user's words on one line: what they typed (no picked-element chips), clipped. */
function quoted(words: string): string {
  const line = typedParts(words).join(" ").replace(/\s+/g, " ").trim();
  return JSON.stringify(line.length > 200 ? `${line.slice(0, 199)}…` : line);
}

function backingText(d: Decision, facts: RefFacts | null): string {
  if (d.task !== undefined) return d.task;
  if (d.decision !== undefined) {
    const x = facts?.decisions.get(d.decision);
    if (x === undefined) return d.decision;
    // A note without a pick may be a question, and one after the pick may
    // overrule it: printed, so a reader sees.
    const note =
      x.answer === null
        ? ""
        : x.answer.pick === null
          ? `, the user's note: ${quoted(x.answer.words)}`
          : x.answer.laterNote !== null
            ? `, the user's note after the pick: ${quoted(x.answer.laterNote)}`
            : "";
    return `${d.decision} (${x.label}${note})`;
  }
  if (d.said !== undefined)
    return `the user, in ${d.said.conversation}: ${quoted(d.said.words)}`;
  return "";
}

/** What the run left undecided, counted per target — what the gate still waits on. */
export interface Undecided {
  values: number;
  differences: number;
  mockParts: number;
  appParts: number;
  tokenGroups: number;
  /** Areas the matcher left missing or extra that no decision covers. */
  unpaired: number;
  /** Aspects paired elements differ in that no decision covers. */
  pairAspects: number;
  views: string[];
}

/** The gate's verdict over decisions and what is left undecided. */
export function gateVerdict(
  standings: readonly { d: Decision; s: Standing }[],
  left: Undecided,
  /** The run's other failed checks (a state not measured, a selector matching nothing, …): no pass while any is left. */
  otherFailures = 0,
): { pass: boolean; line: string } {
  const open = standings.filter((x) => x.s.kind === "open").length;
  const stale = standings.filter(
    (x) => x.s.kind === "stale" || x.s.kind === "invalid",
  ).length;
  const decided = standings.filter((x) => x.s.kind === "holds").length;
  const undecided = [
    left.values > 0 &&
      `${left.values} value(s) off in ${left.differences} difference(s)`,
    left.mockParts > 0 && `${left.mockParts} mock element kind(s) not measured`,
    left.appParts > 0 && `${left.appParts} app element kind(s) not measured`,
    left.tokenGroups > 0 && `${left.tokenGroups} token group(s) at defaults`,
    left.unpaired > 0 &&
      `${left.unpaired} area(s) missing or extra (the matcher's leftovers)`,
    left.pairAspects > 0 &&
      `${left.pairAspects} differing aspect(s) of paired elements`,
    left.views.length > 0 &&
      `${left.views.length} view(s) neither measured nor decided (${list(left.views)})`,
  ].filter((x): x is string => typeof x === "string");
  const blockers = [
    ...undecided,
    open > 0 && `${open} open item(s)`,
    stale > 0 && `${stale} stale or unbacked decision(s)`,
    otherFailures > 0 &&
      `${otherFailures} other check(s) failed (the FAIL lines above)`,
  ].filter((x): x is string => typeof x === "string");
  if (blockers.length > 0)
    return { pass: false, line: `not a pass — ${blockers.join("; ")}` };
  return decided === 0
    ? { pass: true, line: "pass, clean" }
    : {
        pass: true,
        line: `pass, with ${decided} decided difference${decided === 1 ? "" : "s"}`,
      };
}

/**
 * The closing block: every decided difference by kind with its reason (the
 * list a report pastes for the user), the open items, the stale ones with
 * what to do, then the gate's line.
 */
export function decisionsText(arg: {
  mapping: string;
  standings: readonly { d: Decision; s: Standing }[];
  facts: RefFacts | null;
  left: Undecided;
  otherFailures?: number;
}): string {
  const { standings, facts } = arg;
  const out = [`decisions (${arg.mapping}: ${standings.length}):`];
  const holds = standings.filter((x) => x.s.kind === "holds");
  if (holds.length > 0) {
    out.push("  decided differences, by kind:");
    for (const kind of KIND_NAMES) {
      const of = holds.filter((x) => x.d.kind === kind);
      if (of.length === 0) continue;
      out.push(`    ${DECISION_KINDS[kind].label}:`);
      for (const { d, s } of of) {
        out.push(
          `      ${d.at}  ${targetText(d.target)}${d.scene ? ` [${d.scene}]` : ""} — ${backingText(d, facts)}: ${d.reason}${d.better ? ` (better: ${d.better})` : ""}`,
        );
        if (s.kind === "holds")
          for (const n of s.notes) out.push(`        note: ${n}`);
        for (const t of d.tried ?? [])
          out.push(
            `        tried ${"part" in t ? t.part : t.settings.join(", ")}: lacks ${t.lacks}`,
          );
      }
    }
  }
  const open = standings.filter((x) => x.s.kind === "open");
  if (open.length > 0) {
    out.push(
      "  OPEN — not decided; each fails the gate until it is fixed or decided (a task for an agent's kind, the user's answer for theirs):",
    );
    for (const { d } of open)
      out.push(
        `    ${d.at}  ${targetText(d.target)}${d.scene ? ` [${d.scene}]` : ""} — ${d.reason}`,
      );
  }
  const stale = standings.filter(
    (x) => x.s.kind === "stale" || x.s.kind === "invalid",
  );
  if (stale.length > 0) {
    out.push("  STALE or UNBACKED — fix or remove each:");
    for (const { d, s } of stale)
      out.push(
        `    ${d.at}  ${targetText(d.target)} (${DECISION_KINDS[d.kind].label}) — ${s.kind === "stale" || s.kind === "invalid" ? s.why : ""}`,
      );
  }
  const unchecked = standings.filter((x) => x.s.kind === "not-checked");
  if (unchecked.length > 0) {
    out.push(
      `  not checked this run (no measured state they apply to): ${unchecked.map((x) => x.d.at).join(", ")}`,
    );
  }
  out.push(
    `  gate: ${gateVerdict(standings, arg.left, arg.otherFailures).line}`,
  );
  return out.join("\n");
}
