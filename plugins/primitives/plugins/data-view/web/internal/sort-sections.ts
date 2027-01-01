import {
  compareValues,
  type DataViewRowsComplete,
  type DataViewSection,
  type DataViewSectioning,
  type FieldDef,
  type GroupSort,
} from "../../core";
import {
  isNoneSection,
  rollUpNestedCounts,
  type PlacedRowCounts,
} from "./use-data-view-sections";

/** What a group is ordered by: its header's words, its items, their total. */
export interface GroupMeasures {
  label: string;
  count: number;
  /** The total of the sort's own field; read only by a `total` sort. */
  total: number;
}

/**
 * The one comparator of a chosen group order, for sections partitioned in
 * memory (`sortSections`) and listed by a server (`serverSections`). A tie is
 * `0`: both sort stably over the grouping's own order, which decides it.
 */
export function compareGroups(
  sort: GroupSort,
): (a: GroupMeasures, b: GroupMeasures) => number {
  const dir = sort.direction === "desc" ? -1 : 1;
  switch (sort.by) {
    case "field":
      // The own order, already read from the picked end (`groupDirection`).
      return () => 0;
    case "label":
      return (a, b) => compareValues(a.label, b.label) * dir;
    case "count":
      return (a, b) => (a.count - b.count) * dir;
    case "total":
      return (a, b) => (a.total - b.total) * dir;
  }
}

/**
 * Pure step (testable without React): put partitioned sections in the view's
 * chosen group order (`GroupByRule.sort`). Siblings only — a nested section
 * moves with its whole subtree, compared by its rolled-up count and total —
 * and "None" stays last.
 *
 * Runs once each section holds its final items (after rank and aggregate) and
 * before the attached rows and the fold, so an order by number reads the
 * number the header says.
 *
 * Only over sections this side ordered: a server's (`declared`) come in the
 * chosen order already, and `appearance` ones stand where the rows do. And a
 * number is only an order when every row is loaded: over a read still paging
 * (a live tree's search hits) the groups keep their own order until the last
 * page lands.
 */
export function sortSections<TRow>(
  sections: DataViewSection<TRow>[],
  sort: GroupSort | undefined,
  ctx: {
    fields: readonly FieldDef<TRow>[];
    /** `countPlacedRows` of these sections. */
    placed: PlacedRowCounts | null;
    sectioning: DataViewSectioning<TRow>;
    rowsComplete: DataViewRowsComplete<TRow>;
  },
): DataViewSection<TRow>[] {
  if (sort === undefined || sort.by === "field") return sections;
  if (ctx.sectioning.kind !== "bucket") return sections;
  if (sort.by !== "label" && ctx.rowsComplete !== true) return sections;

  const counted = rollUpNestedCounts(sections, ctx.placed ?? undefined);
  const totals =
    sort.by === "total" ? sectionTotals(sections, totalOf(sort, ctx)) : null;
  const compare = compareGroups(sort);
  const items = sections.map((section, i) => ({
    section,
    label: section.label ?? "",
    count: counted[i]!.count.n,
    total: totals?.get(section.key) ?? 0,
  }));

  const childrenOf = new Map<string | null, typeof items>();
  for (const item of items) {
    const parent = item.section.nesting?.parentKey ?? null;
    const siblings = childrenOf.get(parent);
    if (siblings) siblings.push(item);
    else childrenOf.set(parent, [item]);
  }
  const out: DataViewSection<TRow>[] = [];
  const emit = (parent: string | null) => {
    const siblings = [...(childrenOf.get(parent) ?? [])].sort((a, b) => {
      const an = isNoneSection(a.section);
      const bn = isNoneSection(b.section);
      return an || bn ? Number(an) - Number(bn) : compare(a, b);
    });
    for (const { section } of siblings) {
      out.push(section);
      if (section.key !== null) emit(section.key);
    }
  };
  emit(null);
  return out;
}

function totalOf<TRow>(
  sort: Extract<GroupSort, { by: "total" }>,
  ctx: { fields: readonly FieldDef<TRow>[] },
): (row: TRow) => number {
  const field = ctx.fields.find((f) => f.id === sort.fieldId);
  const read = field?.value;
  if (read === undefined) {
    // The host drops an order it does not offer (`resolveGroupSort`).
    throw new Error(
      `[data-view] groups are sorted by the total of "${sort.fieldId}", which this view does not list with a value.`,
    );
  }
  return (row) => {
    const value = read(row);
    return typeof value === "number" ? value : 0;
  };
}

/** Each section's total over the distinct rows of its subtree. */
function sectionTotals<TRow>(
  sections: readonly DataViewSection<TRow>[],
  valueOf: (row: TRow) => number,
): ReadonlyMap<string | null, number> {
  const rowsOf = new Map<string | null, Set<TRow>>();
  // Children before parents (tree order backwards), each folding its rows
  // into its parent's: a row placed in two of them adds up once.
  for (let i = sections.length - 1; i >= 0; i--) {
    const section = sections[i]!;
    const rows = rowsOf.get(section.key) ?? new Set<TRow>();
    for (const entry of section.entries) {
      for (const row of entry.members ?? [entry.row]) rows.add(row);
    }
    rowsOf.set(section.key, rows);
    const parentKey = section.nesting?.parentKey ?? null;
    if (parentKey !== null) {
      const parent = rowsOf.get(parentKey) ?? new Set<TRow>();
      for (const row of rows) parent.add(row);
      rowsOf.set(parentKey, parent);
    }
  }
  return new Map(
    [...rowsOf].map(([key, rows]) => [
      key,
      [...rows].reduce((sum, row) => sum + valueOf(row), 0),
    ]),
  );
}
