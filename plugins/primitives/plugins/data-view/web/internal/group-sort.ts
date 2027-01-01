import type { FieldDef, FieldGrouping, GroupSort } from "../../core";
import { knownOptions } from "./identity-grouping";
import { liveGroupLowering, type LiveFieldPlan } from "./live-fields";
import { ordinalLabels, type DirectionLabels } from "./use-direction-labels";
import { NULL_OPTION_KEY, type FieldKind } from "@plugins/fields/core";

type Direction = GroupSort["direction"];

/** One order the groups can take, as the "Sort groups" setting lists it. */
export interface GroupSortChoice {
  /** `field` (the own order), `label`, `count`, `total:<fieldId>`. */
  key: string;
  /** Another key it answers to: Alphabetical, where that IS the own order. */
  alias?: "label";
  label: string;
  /** What each direction reads as; `null`: the order has a single reading. */
  directions: DirectionLabels | null;
  /** The direction it takes when picked. */
  initial: Direction;
  /** The rule it stores; `undefined`: nothing (the own order as it comes). */
  rule: (direction: Direction) => GroupSort | undefined;
}

/** The orders on offer, and the one in effect. */
export interface GroupSortView {
  choices: readonly GroupSortChoice[];
  active: GroupSortChoice;
  direction: Direction;
}

/** What the rows behind the groups can be ordered by, beyond their own order. */
export interface GroupSortSupport {
  labels: boolean;
  counts: boolean;
  /** Whether a total of this (summable) field is known for every group. */
  totals: (field: FieldDef<unknown>) => boolean;
}

/**
 * Which group orders the view's rows can answer right — for groups not
 * loaded yet too. `null`: not even their own can be turned (sections are
 * buckets over the loaded rows of a paged read, in the read's order).
 *
 * - in memory: all, unless the rows are a loaded prefix (`rowsWhole` false):
 *   its counts and totals are only what happens to be loaded;
 * - a live source listing its groups (`sections`): all, a total only over a
 *   number column the server can group by;
 * - sections following the read's order (`prefix`): the own order where that
 *   is the column's, turned by turning the read;
 * - a view folding by a field shows other numbers than its groups hold (a
 *   fold row gathers rows of every group): none by number.
 */
export function groupSortSupport(args: {
  plan: LiveFieldPlan<unknown> | null;
  field: FieldDef<unknown>;
  grouping: FieldGrouping;
  rowsWhole: boolean;
  foldsByField: boolean;
}): GroupSortSupport | null {
  const { plan, field, grouping, rowsWhole, foldsByField } = args;
  if (plan === null) {
    const numbers = rowsWhole && !foldsByField;
    return { labels: true, counts: numbers, totals: () => numbers };
  }
  switch (liveGroupLowering(plan, field, grouping).kind) {
    case "sections":
      return {
        labels: true,
        counts: !foldsByField,
        totals: (f) =>
          !foldsByField && plan.groupColumns.get(f.id)?.domain === "number",
      };
    case "prefix": {
      // The groups stand where the column's order puts them: by value, or in
      // the order the column itself declares — never an option list's, which
      // the server does not sort by, so nothing here may claim it.
      const own = grouping.ownOrder(field);
      return own === "value" ||
        (own === "declared" && field.valueOrder !== undefined)
        ? { labels: false, counts: false, totals: () => false }
        : null;
    }
    case "buckets":
    case "none":
      return null;
  }
}

/** The kinds a text reads alphabetically in. */
const TEXTUAL: ReadonlySet<FieldKind> = new Set<FieldKind>([
  "label",
  "prose",
  "identifier",
  "person",
  "path",
]);

const MOST: DirectionLabels = { asc: "Fewest first", desc: "Most first" };
const LARGEST: DirectionLabels = {
  asc: "Smallest first",
  desc: "Largest first",
};
const ARRANGED: DirectionLabels = { asc: "Your order", desc: "Reversed" };
/** A value the headers do not show (an id): its order has no words. */
const BY_VALUE: DirectionLabels = { asc: "Ascending", desc: "Descending" };
const ALPHABETICAL: DirectionLabels = { asc: "A → Z", desc: "Z → A" };

/**
 * The orders that mean something for the grouped field, its own first —
 * `null` when there is nothing to choose (a date's groups are chronological).
 */
export function groupSortChoices(args: {
  field: FieldDef<unknown>;
  grouping: FieldGrouping;
  fields: readonly FieldDef<unknown>[];
  support: GroupSortSupport | null;
  /** The direction the own order takes by itself (`groupDirection`). */
  ownDirection: Direction;
  /** A field's kind by its TYPE (`resolveFieldKind`). */
  kindOf: (field: FieldDef<unknown>) => FieldKind;
  directionLabelsOf: (field: FieldDef<unknown>) => DirectionLabels;
}): readonly GroupSortChoice[] | null {
  const { field, grouping, support, ownDirection, kindOf } = args;
  const own = grouping.ownOrder(field);
  if (own === "time" || support === null) return null;

  const textual = TEXTUAL.has(kindOf(field));
  // Alphabetical is what the headers SAY: a text whose options rename its
  // values stands in value order, which is not it.
  const alphabetical = own === "value" && textual && !relabelled(field);
  const ownChoice: GroupSortChoice = {
    key: "field",
    ...(alphabetical ? { alias: "label" as const } : {}),
    label:
      own === "manual"
        ? "Manual"
        : alphabetical
          ? "Alphabetical"
          : `${field.label} order`,
    directions:
      own === "manual"
        ? // One reading — unless the view's sort on the field turns it, which
          // must then be said, and be turned back.
          ownDirection === "asc"
          ? null
          : ARRANGED
        : own === "declared"
          ? (ordinalLabels({
              ...field,
              valueOrder:
                field.valueOrder ?? knownOptions(field).map((o) => o.value),
              options: [...knownOptions(field)],
            }) ?? args.directionLabelsOf(field))
          : textual && !alphabetical
            ? BY_VALUE
            : args.directionLabelsOf(field),
    initial: ownDirection,
    rule: (direction) =>
      direction === ownDirection ? undefined : { by: "field", direction },
  };

  const choices = [ownChoice];
  if (support.labels && !alphabetical && (own !== "value" || textual)) {
    choices.push({
      key: "label",
      label: "Alphabetical",
      directions: ALPHABETICAL,
      initial: "asc",
      rule: (direction) => ({ by: "label", direction }),
    });
  }
  if (support.counts) {
    choices.push({
      key: "count",
      label: "Number of items",
      directions: MOST,
      initial: "desc",
      rule: (direction) => ({ by: "count", direction }),
    });
  }
  for (const f of args.fields) {
    if (f.id === field.id || f.value === undefined) continue;
    if (f.total !== true) continue;
    if (!support.totals(f)) continue;
    choices.push({
      key: `total:${f.id}`,
      label: totalLabel(f.label),
      directions: LARGEST,
      initial: "desc",
      rule: (direction) => ({ by: "total", fieldId: f.id, direction }),
    });
  }
  return choices;
}

/**
 * The one reading of a stored group order: the choice it names, or — a choice
 * this view does not offer (its field gone, a read that cannot answer it) —
 * the own order. What the setting checks and what the sections follow both
 * come from here.
 */
export function resolveGroupSort(
  stored: GroupSort | undefined,
  choices: readonly GroupSortChoice[],
): GroupSortView {
  const own = choices[0]!;
  const key =
    stored === undefined
      ? own.key
      : stored.by === "total"
        ? `total:${stored.fieldId}`
        : stored.by;
  // The alias: stored while the options renamed the values (or before they
  // were read), and Alphabetical is the own order now.
  const active =
    choices.find((c) => c.key === key) ??
    choices.find((c) => c.alias === key) ??
    null;
  if (active === null || stored === undefined || active.directions === null) {
    return { choices, active: active ?? own, direction: own.initial };
  }
  return { choices, active, direction: stored.direction };
}

/** Whether any option names its value otherwise than by itself. */
function relabelled(field: FieldDef<unknown>): boolean {
  return knownOptions(field).some(
    (o) =>
      o.value !== NULL_OPTION_KEY &&
      o.label.toLowerCase() !== o.value.toLowerCase(),
  );
}

/** "Plays" → "Total plays"; an acronym keeps its capitals ("Total TSS"). */
function totalLabel(label: string): string {
  const acronym = /^\p{Lu}{2}/u.test(label);
  return `Total ${acronym ? label : label.charAt(0).toLowerCase() + label.slice(1)}`;
}
