import { NULL_OPTION_KEY } from "@plugins/fields/core";
import { useMemo, useState } from "react";
import { Rank } from "@plugins/primitives/plugins/rank/core";
import {
  atLeastCount,
  exactCount,
  type DataViewAggregateConfig,
  type DataViewAttachConfig,
  type DataViewRowEntry,
  type DataViewRowsComplete,
  type DataViewSection,
  type DataViewSectionIdentity,
  type DataViewSectioning,
  type FieldDef,
  type FieldGrouping,
  type FieldValue,
  type FilterOperatorSet,
  type GroupBucket,
  type GroupByRule,
  type GroupingRow,
  type SectionCount,
  sumSectionCounts,
  entryRowKey,
  placementKey,
  type ViewState,
} from "../../core";
import { useGroupingRegistry } from "../grouping-slot";
import { useDateFormatter } from "@plugins/fields/plugins/date/plugins/format/web";
import type { DateFormatter } from "@plugins/fields/plugins/date/plugins/format/core";
import { IDENTITY_GROUPING } from "./identity-grouping";
import { bucketIdentity } from "./bucket-identity";
import { useFlatRows } from "./use-flat-rows";
import { useReportSectionTally } from "./section-tally";
import { makeSortComparator } from "./sort-rows";
import { foldSections, makeFoldKeep } from "./fold-sections";
import { sortSections } from "./sort-sections";
import {
  foldByValue,
  foldGroupingOf,
  nextReleasedFolds,
  NO_RELEASED_FOLDS,
  planFoldBuckets,
  releasedValues,
  type FoldBucket,
  type ReleasedFolds,
} from "./fold-by";
import { resolveAttach, type ResolvedAttach } from "./attach";
import { bodyRowMatcher, useRowFilter } from "./use-row-filter";

/** Sentinel bucket key for rows whose group-by value is null/undefined. Holds a
 *  control char so it can never collide with a real stringified field value.
 *  A live source's declared "None" section uses it too, so a collapsed "None"
 *  stays collapsed whichever way the sections were computed. */
export const NULL_GROUP_KEY = " __dataview_none__";

/**
 * Is this the one "None" section — the rows with no value of the grouped
 * field? (A consumer acting on a section's value reads it as no value, never
 * by its key, which is the partition's own.)
 */
export function isNoneSection(section: { key: string | null }): boolean {
  return section.key === NULL_GROUP_KEY;
}

/** The one label of the one "None" section. */
export const NULL_GROUP_LABEL = "None";

/**
 * What the "None" section of `field` is called: the option labelling its
 * no-value (keyed `"null"` — "By hand", "Unknown"), else "None". Still the one
 * section, ordered last: a label never gives the no-value a place on the
 * ordinal.
 */
export function nullGroupLabel(field: FieldDef<unknown>): string {
  // A read option set names it once ready (the identity grouping reads the
  // same two, so a value's section and the no-value one agree).
  const options =
    field.options ??
    (field.optionsResult?.status === "ready"
      ? field.optionsResult.options
      : undefined);
  return (
    options?.find((o) => o.value === NULL_OPTION_KEY)?.label ?? NULL_GROUP_LABEL
  );
}

/**
 * Default groupable policy: a field with a `value` projection **whose type says
 * how it buckets** (mirrors `sortable` defaulting off `value`). Overridable
 * per-field via `FieldDef.groupable`.
 *
 * `hasGrouping` is injected — a `(typeId) => boolean` read of the `Grouping`
 * slot (`useGroupingRegistry().has`). This function used to spell
 * `type === "enum" || type === "bool"`, a literal type list living inside the
 * primitive; groupability is now derived from what the field TYPES declare, so
 * adding a groupable type is a contribution and never an edit here.
 */
export function isGroupableField<TRow>(
  field: FieldDef<TRow>,
  hasGrouping: (typeId: string) => boolean,
): boolean {
  // A multi-valued field groups only when it asks to: a row under each of
  // its values is a new shape of section, never a default.
  if (isMultiValuedGroup(field)) return true;
  if (!field.value) return false;
  return field.groupable ?? hasGrouping(field.type ?? "text");
}

/**
 * Whether grouping by `field` puts a row in one section per value it holds:
 * a multi-valued field (`values`, no `value`) that asked to group
 * (`groupable: true`). One that did not ask groups nothing — a view state
 * naming it reads as ungrouped, as it always did. See
 * `DataViewRowEntry.placement`.
 */
export function isMultiValuedGroup<TRow>(field: FieldDef<TRow>): boolean {
  return (
    field.value === undefined &&
    field.values !== undefined &&
    field.groupable === true
  );
}

/** What `partitionIntoSections` needs beyond the rows: the injected grouping
 *  resolver, the injected clock, and the reading direction. */
export interface PartitionOptions<TRow = unknown> {
  /**
   * `(typeId, groupingId) => FieldGrouping` — resolve the grouping a
   * `GroupByRule` names for a field of this type. Injected so the partition
   * stays a pure function that reads no slot registry (and can be unit-tested
   * with a stub), and so that data-view never names a field type.
   */
  resolveGrouping: (typeId: string, groupingId: string) => FieldGrouping;
  /** Local midnight of the current day (see `useGroupingClock`). */
  now: number;
  /** The user's date formatter (`useDateFormatter`) — `GroupingPlanContext.format`. */
  format: DateFormatter;
  /**
   * Section reading direction, taken from the view's own sort on the grouped
   * field. `GroupBucket.order` is always a plain ascending ordinal; this decides
   * which end it is read from. The "None" bucket stays LAST in both directions —
   * it holds no position on the ordinal, so reversing it would mean nothing.
   */
  order: "asc" | "desc";
  /**
   * Whether `rows` is the whole set (`DataViewRenderProps.rowsComplete`).
   * Absent ⇒ true (in memory). When not, a section's count is a lower bound
   * unless a later section has started (under `"appearance"` order) — or, for
   * `{ growable }`, unless the section holds no growable row, the read's
   * `total` makes it exact (see {@link sectionCount}), or the read is ordered
   * by the grouped column (`order`) under a `monotone` grouping and the
   * section's bucket is before the tail's (flat bucket sections only).
   */
  rowsComplete?: DataViewRowsComplete<TRow>;
  /**
   * Where the sections come from (`DataViewRenderProps.sectioning`). Absent ⇒
   * `bucket`. `appearance` — sections follow first appearance in `rows`, which
   * the server sorted by the grouped column first; `declared` — the server
   * listed them, each with its own rows (`rows` is then not read).
   */
  sectioning?: DataViewSectioning<TRow>;
  /**
   * Ignore `GroupBucket.ancestors`: one flat section per bucket. The nested
   * table's group-by over its ROOTS sets it — its rows already nest by their
   * own hierarchy, so its sections stay flat.
   */
  flat?: boolean;
  /**
   * Whether the rows have no order of their own (no sort, no manual rank, no
   * server read order, every row loaded): only
   * then does a multi-valued field's `groupRank` order the rows inside each
   * of its sections. Absent ⇒ false (the incoming order stands).
   */
  unordered?: boolean;
}

/**
 * Pure partition step (testable without React): bucket the already
 * search→filter→sort-processed `rows` by the `groupBy` rule's field into ordered
 * sections. When `groupBy` is unset, or names a field with no `value`
 * projection, returns exactly ONE `{ key: null }` section mapping rows 1:1 — so
 * the un-grouped render is byte-for-byte identical to the old flat path.
 *
 * **It names no field type.** A bucket's key, label and ordinal all come from
 * the `FieldGrouping` the rule names — which the field's own type contributed —
 * so a date bucketing into "Later this week" and an enum bucketing by option
 * order reach here through one code path. Within a section, the incoming
 * (sorted) row order is preserved.
 */
export function partitionIntoSections<TRow>(
  rows: readonly TRow[],
  fields: FieldDef<TRow>[],
  groupBy: GroupByRule | undefined,
  rowKey: (row: TRow, index: number) => string,
  opts: PartitionOptions<TRow>,
): DataViewSection<TRow>[] {
  const field = groupBy
    ? fields.find((f) => f.id === groupBy.fieldId)
    : undefined;

  const completeness = opts.rowsComplete ?? true;
  const multi = field !== undefined && isMultiValuedGroup(field);
  if (field?.groupRank !== undefined && !multi) {
    // Compensates for: FieldDef is one shape for every field, so `groupRank`
    // can be spelled on a field that never places a row twice (task-1797812366-vuy54v).
    throw new Error(
      `[data-view] field "${field.id}" declares groupRank but does not group multi-valued ` +
        `(\`values\`, no \`value\`, \`groupable: true\`): its rows sit in one section, ordered by the view.`,
    );
  }
  // Ungrouped (or an unresolvable/value-less group field): one implicit section.
  if (!groupBy || !field || (!field.value && !multi)) {
    return [
      {
        key: null,
        count: sectionCount(rows, rows, completeness, null),
        entries: rows.map((row, i) => ({ row, key: rowKey(row, i) })),
      },
    ];
  }

  // Declared by the server: every section it listed, in its order, with the
  // rows of its own read — an empty one too (its header, count and footer are
  // what start its read). The count is the server's, so it is exact.
  if (
    multi &&
    opts.sectioning !== undefined &&
    opts.sectioning.kind !== "bucket"
  ) {
    // No live source offers it (`liveGroupLowering`): a server's sections are
    // one per row, and a row in several would need a partition it does not run.
    throw new Error(
      `[data-view] field "${field.id}" is multi-valued (\`values\`): it groups in memory only, ` +
        `never in ${opts.sectioning.kind} sections.`,
    );
  }
  if (opts.sectioning?.kind === "declared") {
    let index = 0;
    return opts.sectioning.sections.map((declared) => ({
      key: declared.key,
      label: declared.label,
      ...(declared.identity === undefined
        ? {}
        : { identity: declared.identity }),
      count: exactCount(declared.count),
      entries: declared.rows.map((row) => ({
        row,
        key: rowKey(row, index++),
      })),
      paging: declared.paging,
    }));
  }

  // Project once: the plan phase needs the whole value set before it can order
  // its sections, and re-projecting per row afterwards would run the consumer's
  // accessor twice.
  // A multi-valued field: every value of a row is bucketed, the row placed
  // in each of their buckets.
  const valuesOf: (row: TRow) => readonly FieldValue[] = multi
    ? field.values!
    : (row) => [field.value!(row)];
  const values = rows.map((row) => valuesOf(row));
  const grouping = opts.resolveGrouping(
    field.type ?? "text",
    groupBy.groupingId,
  );
  // Options declaring `alwaysGroup` are sections whether or not a row holds
  // them. The plan sees their values too, so it orders them like any other —
  // never in server-sorted `appearance` order, whose sections are the rows'.
  const alwaysValues =
    opts.sectioning?.kind === "appearance"
      ? []
      : (field.options ?? [])
          .filter((option) => option.alwaysGroup === true)
          .map((option) => option.value);
  const bucketOf = grouping.plan({
    now: opts.now,
    format: opts.format,
    values: [...values.flat().filter((v) => v != null), ...alwaysValues],
    field: field as FieldDef<unknown>,
  });

  // `seq` is the bucket's discovery order — the tie-break that keeps two buckets
  // sharing an ordinal in a stable order in BOTH reading directions.
  interface Bucket {
    label: string;
    identity?: DataViewSectionIdentity;
    order: number;
    seq: number;
    rows: TRow[];
    /** Per row of `rows`: the value that placed it here (multi-valued only). */
    placedBy: string[];
    /** Nested only: the parent bucket's key (`null` at a root), and the whole
     *  chain above it — what every later mention must agree with. */
    parentKey: string | null;
    chain: string;
  }
  const byAppearance = opts.sectioning?.kind === "appearance";
  // Sections in row order are the server's order; a tree over them would
  // reorder them, so they stay flat (as do callers that ask, see `flat`).
  const honourAncestors = !byAppearance && !opts.flat;
  let nested = false;
  const buckets = new Map<string, Bucket>();
  // Checked once per bucket, not per row. A non-finite ordinal is only ever
  // reached for as "put this last", which it does not do — `Infinity - n` is
  // `Infinity`, so it pins last ascending and FIRST descending, and two of
  // them subtract to `NaN`. A bucket with no position is not a bucket; the
  // bucketer returns `null` for that and the row joins "None" below.
  const checkOrder = (key: string, order: number) => {
    if (!Number.isFinite(order)) {
      throw new Error(
        `[data-view] grouping "${grouping.id}" gave bucket "${key}" a non-finite order ` +
          `(${String(order)}). Return null from the bucketer for a value you cannot ` +
          `bucket — it joins the "None" section, which is ordered last in both directions.`,
      );
    }
  };
  // One node of the bucket forest: created on first mention (as a row's
  // bucket or as an ancestor of one), and every later mention must place it
  // under the same chain — two answers would be two trees.
  const node = (
    entry: Pick<
      GroupBucket,
      "key" | "label" | "order" | "icon" | "tint" | "swatch" | "image"
    >,
    above: readonly string[],
  ): Bucket => {
    const chain = above.join("\u0000");
    const existing = buckets.get(entry.key);
    if (existing) {
      if (existing.chain !== chain) {
        throw new Error(
          `[data-view] grouping "${grouping.id}" placed bucket "${entry.key}" under two ` +
            `different ancestor chains ([${existing.chain.split("\u0000").join(", ")}] and ` +
            `[${above.join(", ")}]). A bucket's ancestors must be the same for every value.`,
        );
      }
      return existing;
    }
    checkOrder(entry.key, entry.order);
    const identity = bucketIdentity(entry);
    const bucket: Bucket = {
      label: entry.label,
      ...(identity === undefined ? {} : { identity }),
      order: entry.order,
      seq: buckets.size,
      rows: [],
      placedBy: [],
      parentKey: above.at(-1) ?? null,
      chain,
    };
    buckets.set(entry.key, bucket);
    return bucket;
  };
  // The ONE catch-all: no value, and a value the grouping cannot bucket. Both
  // read as "None" to the user, and giving them one section is what stops a
  // grouping from minting a rival "None" with an ordinal of its own.
  const nullBucket: Bucket = {
    label: nullGroupLabel(field as FieldDef<unknown>),
    order: 0,
    seq: -1,
    rows: [],
    placedBy: [],
    parentKey: null,
    chain: "",
  };
  // The bucket (and its ancestors) a value lands in, created on first sight.
  const place = (bucketed: GroupBucket): Bucket => {
    const ancestors = honourAncestors ? (bucketed.ancestors ?? []) : [];
    // The first nested bucket turns the partition into a tree: every bucket
    // met so far was a root (no ancestors), which its empty chain says.
    if (ancestors.length > 0) nested = true;
    const above: string[] = [];
    for (const ancestor of ancestors) {
      if (ancestor.key === bucketed.key || above.includes(ancestor.key)) {
        throw new Error(
          `[data-view] grouping "${grouping.id}" gave bucket "${bucketed.key}" a cycle in ` +
            `its ancestors ([${ancestors.map((a) => a.key).join(", ")}]).`,
        );
      }
      node(ancestor, above);
      above.push(ancestor.key);
    }
    return node(bucketed, above);
  };
  // A grouping may read a companion field on the row (a date's all-day flag),
  // through this view's own fields: one it does not list is a loud error.
  const fieldsById = new Map(fields.map((f) => [f.id, f]));
  const rowReader = (row: TRow): GroupingRow => ({
    read: (fieldId) => {
      const companion = fieldsById.get(fieldId)?.value;
      if (companion === undefined) {
        throw new Error(
          `[data-view] grouping "${grouping.id}" read field "${fieldId}", which this view ` +
            `does not list (or lists without a value).`,
        );
      }
      return companion(row);
    },
  });
  // A paged read ordered by the grouped column, bucketed by a grouping whose
  // buckets follow the value order: every unloaded row sorts at or past the
  // read's tail, so it lands in the tail's bucket or one beyond it — never in
  // a bucket before. `readOrder` is then the read's direction, and `tailOrder`
  // the ordinal of the bucket furthest along it among the loaded paged rows
  // (the tail's, in read order; an earlier one when a search or filter hides
  // the tail, which only keeps more sections a lower bound).
  const readOrder =
    !byAppearance &&
    typeof completeness === "object" &&
    completeness.order !== null &&
    grouping.monotone?.(field as FieldDef<unknown>) === true &&
    completeness.order.column === (field.column?.name ?? field.id)
      ? completeness.order.direction
      : null;
  let tailOrder: number | null = null;
  const noteTail = (row: TRow, bucketed: GroupBucket): void => {
    if (
      readOrder !== null &&
      typeof completeness === "object" &&
      completeness.growable(row) &&
      (tailOrder === null ||
        (readOrder === "desc"
          ? bucketed.order < tailOrder
          : bucketed.order > tailOrder))
    ) {
      tailOrder = bucketed.order;
    }
  };
  rows.forEach((row, i) => {
    // One placement per distinct bucket of the row's values (two values in
    // one bucket — a date grouping's same day — place it once); none
    // bucketable ⇒ "None".
    const placed = new Set<Bucket>();
    for (const value of values[i]!) {
      const bucketed = value == null ? null : bucketOf(value, rowReader(row));
      if (!bucketed) continue;
      const bucket = place(bucketed);
      if (placed.has(bucket)) continue;
      placed.add(bucket);
      bucket.rows.push(row);
      if (multi) bucket.placedBy.push(String(value));
      noteTail(row, bucketed);
    }
    if (placed.size === 0) nullBucket.rows.push(row);
  });
  // Before the tail's bucket in read order: nothing unloaded can land there.
  const settledBeforeTail = (bucket: Bucket): boolean =>
    readOrder !== null &&
    tailOrder !== null &&
    (readOrder === "desc"
      ? bucket.order > tailOrder
      : bucket.order < tailOrder);
  // An `alwaysGroup` option no row holds: its section, empty (after the rows,
  // so discovery order — the tie-break — stays the rows').
  for (const value of alwaysValues) {
    const bucketed = bucketOf(value);
    if (bucketed) place(bucketed);
  }

  // A row's place inside each of its sections, when the field says it and
  // the view has no order of its own. "None" holds rows with no value: no
  // rank to read, their incoming order stands.
  const groupRank =
    multi && opts.unordered === true ? field.groupRank : undefined;
  if (groupRank !== undefined) {
    for (const bucket of buckets.values()) {
      const ranked = bucket.rows.map((row, i) => ({
        row,
        rank: checkedGroupRank(field.id, groupRank(row, bucket.placedBy[i]!)),
      }));
      ranked.sort((a, b) => compareGroupRank(field.id, a.rank, b.rank));
      bucket.rows = ranked.map((r) => r.row);
    }
  }

  const dir = opts.order === "desc" ? -1 : 1;
  // In row order, a section's first row is where the server's sort placed it;
  // otherwise the bucket's ordinal decides, discovery order breaking ties.
  const bySiblingOrder = ([, a]: [string, Bucket], [, b]: [string, Bucket]) =>
    byAppearance ? a.seq - b.seq : (a.order - b.order) * dir || a.seq - b.seq;

  // Index counter is global across sections so `rowKey(row, index)` stays
  // stable and unique even when the consumer's key depends on the index.
  // Multi-valued: a row is keyed once (by its index in `rows`), and each of
  // its placements by that key and its section's.
  let globalIndex = 0;
  const indexOf = multi ? new Map(rows.map((row, i) => [row, i])) : null;
  const entriesOf = (
    bucket: Bucket,
    sectionKey: string,
  ): DataViewRowEntry<TRow>[] =>
    bucket.rows.map((row) => {
      if (indexOf === null) return { row, key: rowKey(row, globalIndex++) };
      const own = rowKey(row, indexOf.get(row)!);
      return {
        row,
        key: placementKey(own, sectionKey),
        placement: { rowKey: own, sectionKey },
      };
    });
  const ownCount = (bucket: Bucket) =>
    sectionCount(bucket.rows, rows, completeness, { fieldId: field.id });
  const withIdentity = (bucket: Bucket) => ({
    ...(bucket.identity === undefined ? {} : { identity: bucket.identity }),
  });

  const sections: DataViewSection<TRow>[] = [];
  if (nested) {
    // Tree order (pre-order): a section, then its children, each sibling level
    // ordered by the same rule as flat sections. A section's count is its OWN
    // rows here; `rollUpNestedCounts` sums the subtree once every step that
    // rewrites own counts (aggregate, fold) has run.
    const children = new Map<string | null, [string, Bucket][]>();
    for (const entry of buckets) {
      const siblings = children.get(entry[1].parentKey) ?? [];
      siblings.push(entry);
      children.set(entry[1].parentKey, siblings);
    }
    const emit = (parentKey: string | null, depth: number) => {
      for (const [key, bucket] of (children.get(parentKey) ?? []).sort(
        bySiblingOrder,
      )) {
        sections.push({
          key,
          label: bucket.label,
          count: ownCount(bucket),
          entries: entriesOf(bucket, key),
          nesting: { depth, parentKey },
          ...withIdentity(bucket),
        });
        emit(key, depth + 1);
      }
    };
    emit(null, 0);
  } else {
    const ordered = [...buckets.entries()].sort(bySiblingOrder);
    ordered.forEach(([key, bucket], i) => {
      sections.push({
        key,
        label: bucket.label,
        // Exact when every row is loaded — or, sections in row order, when a
        // later section (the trailing "None" included) has started: a later
        // page can only add sections after the tail — or, a read ordered by
        // the grouped column under a monotone grouping, when the section's
        // bucket is before the tail's.
        count:
          (byAppearance &&
            (i < ordered.length - 1 || nullBucket.rows.length > 0)) ||
          settledBeforeTail(bucket)
            ? exactCount(bucket.rows.length)
            : ownCount(bucket),
        entries: entriesOf(bucket, key),
        ...withIdentity(bucket),
      });
    });
  }
  // "None" is not a point on the ordinal — it is the absence of one — so it
  // trails the real sections whichever way they read, at the top level.
  if (nullBucket.rows.length > 0) {
    sections.push({
      key: NULL_GROUP_KEY,
      label: nullBucket.label,
      count: ownCount(nullBucket),
      entries: entriesOf(nullBucket, NULL_GROUP_KEY),
    });
  }
  return sections;
}

/** A `groupRank` answer, checked once as it is read (never by the sort, which
 *  compares only some pairs): a number must be finite. */
function checkedGroupRank(
  fieldId: string,
  rank: number | string,
): number | string {
  if (typeof rank === "number" && !Number.isFinite(rank)) {
    throw new Error(
      `[data-view] field "${fieldId}" groupRank returned ${String(rank)}.`,
    );
  }
  return rank;
}

/** Ascending: numbers by value, strings by code unit; a mix is a loud error
 *  (no order between them a reader could predict). Ties keep incoming order
 *  (`Array.sort` is stable). */
function compareGroupRank(
  fieldId: string,
  a: number | string,
  b: number | string,
): number {
  if (typeof a !== typeof b) {
    throw new Error(
      `[data-view] field "${fieldId}" groupRank returned both a number and a string; ` +
        `one field's ranks are all numbers or all strings.`,
    );
  }
  return a < b ? -1 : a > b ? 1 : 0;
}

/**
 * Pure roll-up step (testable without React): a NESTED section's count becomes
 * its whole subtree's — its own entries plus every descendant section's
 * (`sumSectionCounts`: exact only when every part is). Runs LAST in the
 * pipeline, after aggregation and fold have written each section's own count,
 * so a parent counts what its children's headers say. A no-op when no section
 * is nested.
 */
export function rollUpNestedCounts<TRow>(
  sections: DataViewSection<TRow>[],
  /** Placed rows (a multi-valued group-by): how many distinct rows each
   *  section's subtree holds (`countPlacedRows`) — a row placed in two
   *  sections of one subtree counts once, where a sum would count it twice. */
  placed?: PlacedRowCounts,
): DataViewSection<TRow>[] {
  if (!sections.some((s) => s.nesting)) return sections;
  // Children before parents: walk tree order backwards, folding each nested
  // section's subtree total into its parent's list.
  const parts = new Map<string, SectionCount[]>();
  const totals = new Map<string, SectionCount>();
  for (let i = sections.length - 1; i >= 0; i--) {
    const section = sections[i]!;
    if (!section.nesting || section.key === null) continue;
    const summed = sumSectionCounts([
      section.count,
      ...(parts.get(section.key) ?? []),
    ]);
    const distinct = placed?.subtree.get(section.key);
    const total =
      distinct === undefined ? summed : { kind: summed.kind, n: distinct };
    totals.set(section.key, total);
    const parentKey = section.nesting.parentKey;
    if (parentKey !== null) {
      const siblings = parts.get(parentKey) ?? [];
      siblings.push(total);
      parts.set(parentKey, siblings);
    }
  }
  return sections.map((section) =>
    section.nesting && section.key !== null
      ? { ...section, count: totals.get(section.key)! }
      : section,
  );
}

/** Distinct rows of a partition whose rows may sit in several sections. */
export interface PlacedRowCounts {
  /** Each section's subtree (itself and every descendant section). */
  subtree: ReadonlyMap<string, number>;
  /** Every section together — what the toolbar's tally counts. */
  all: number;
}

/**
 * Pure step (testable without React): the distinct rows `sections` hold, by
 * each entry's record (`entryRowKey`) — `null` when no entry is a placement
 * (a single-valued partition, where sums already count each row once). Read
 * before a fold, which takes entries out of `entries` while it holds them.
 */
export function countPlacedRows<TRow>(
  sections: readonly DataViewSection<TRow>[],
): PlacedRowCounts | null {
  if (!sections.some((s) => s.entries.some((e) => e.placement))) return null;
  const own = sections.map(
    (s) => new Set(s.entries.map((e) => entryRowKey(e))),
  );
  const all = new Set(own.flatMap((set) => [...set]));
  const subtree = new Map<string, Set<string>>();
  // Children before parents (tree order backwards), each folding its set
  // into its parent's.
  for (let i = sections.length - 1; i >= 0; i--) {
    const section = sections[i]!;
    if (section.key === null) continue;
    const set = subtree.get(section.key) ?? new Set<string>();
    for (const key of own[i]!) set.add(key);
    subtree.set(section.key, set);
    const parentKey = section.nesting?.parentKey ?? null;
    if (parentKey !== null) {
      const parent = subtree.get(parentKey) ?? new Set<string>();
      for (const key of set) parent.add(key);
      subtree.set(parentKey, parent);
    }
  }
  return {
    subtree: new Map([...subtree].map(([key, set]) => [key, set.size])),
    all: all.size,
  };
}

/**
 * One section's count: exact when it holds every row it can (`rowsComplete`
 * true, or no growable row); else exact from the paged read's `total` when the
 * read's unloaded rows can only land here — the section holds every loaded
 * growable row and the view is ungrouped or grouped by a `uniform` field;
 * else a lower bound.
 * Never below the rows it holds (a total a write ago).
 */
function sectionCount<TRow>(
  sectionRows: readonly TRow[],
  allRows: readonly TRow[],
  completeness: DataViewRowsComplete<TRow>,
  /** The section's grouped field; `null` ungrouped. */
  group: { fieldId: string } | null,
): SectionCount {
  const n = sectionRows.length;
  if (completeness === true) return exactCount(n);
  if (completeness === false) return atLeastCount(n);
  const { growable, total } = completeness;
  const paged = sectionRows.filter(growable).length;
  if (paged === 0) return exactCount(n);
  if (total === null) return atLeastCount(n);
  const others = n - paged;
  const holdsAll = paged === allRows.filter(growable).length;
  if (
    holdsAll &&
    (group === null || (total.uniform ?? []).includes(group.fieldId))
  ) {
    return exactCount(Math.max(n, others + total.count));
  }
  return atLeastCount(n);
}

/**
 * Pure aggregate step (testable without React): collapse, **within each
 * section**, the entries sharing a non-null `getKey` into ONE representative
 * entry. Runs AFTER group + manual-order ordering, so it aggregates the
 * already-ordered entries.
 *
 * - A non-null key emits one entry with `row = pickRepresentative(members)`
 *   (default: the first member in current order), `aggregateCount = members.length`,
 *   and `members` = every collapsed row. The representative entry keeps the
 *   **position of the first member** in the current order, and carries that first
 *   member's `key` (so the entry id is stable as members shift). When the picked
 *   representative differs from the first member the entry still uses the first
 *   member's `key` — the entry stands for the group, not a single row.
 * - A `null` key passes through 1:1 (no `aggregateCount`/`members`).
 *
 * `section.count` becomes the post-collapse entry count — the rows the user
 * sees, not the members behind them — keeping its kind: a lower bound stays
 * one, since a later page can add entries (or only members) but never remove one.
 * A count that also covers rows not loaded yet (a paged read's known total)
 * keeps them — unless loaded rows collapsed: the unloaded ones might too, so
 * the entries seen are only a lower bound.
 */
export function aggregateSections<TRow>(
  sections: DataViewSection<TRow>[],
  aggregate: DataViewAggregateConfig<TRow>,
): DataViewSection<TRow>[] {
  const pick = aggregate.pickRepresentative ?? ((members) => members[0]!);
  return sections.map((section) => {
    // Reserve one output slot per non-null key at its first member's position;
    // null-key entries pass straight through.
    const buckets = new Map<
      string,
      { entries: DataViewRowEntry<TRow>[]; slot: number }
    >();
    const out: DataViewRowEntry<TRow>[] = [];
    for (const entry of section.entries) {
      const key = aggregate.getKey(entry.row);
      if (key == null) {
        out.push({
          row: entry.row,
          key: entry.key,
          ...(entry.placement ? { placement: entry.placement } : {}),
        });
        continue;
      }
      const bucket = buckets.get(key);
      if (bucket) {
        bucket.entries.push(entry);
      } else {
        const slot = out.length;
        out.push(entry); // placeholder, rewritten below
        buckets.set(key, { entries: [entry], slot });
      }
    }
    for (const { entries, slot } of buckets.values()) {
      const members = entries.map((e) => e.row);
      const placement = entries[0]!.placement;
      out[slot] = {
        row: pick(members),
        key: entries[0]!.key,
        // The group stands on its first member's key, here as in its placement.
        ...(placement ? { placement } : {}),
        aggregateCount: members.length,
        members,
        memberKeys: entries.map((e) => e.key),
      };
    }
    const unloaded = section.count.n - section.entries.length;
    const collapsed = section.entries.length - out.length;
    return {
      ...section,
      count:
        unloaded > 0 && collapsed > 0
          ? atLeastCount(out.length)
          : { kind: section.count.kind, n: out.length + Math.max(0, unloaded) },
      entries: out,
    };
  });
}

/**
 * Hang the attached rows beneath the top-level entries (pure, testable without
 * React). Runs after the roots are partitioned, rank-ordered and aggregated,
 * and before the fold: each section's entries gain `children` — the rows of
 * `childrenOf` for any key one of the entry's rows (`members ?? [row]`)
 * carries, the first entry holding a key claiming its children. A child list
 * keeps the order it was given (the view's sort), is rank-ordered under manual
 * order and aggregated like a section, and hangs its own children beneath it.
 * Section counts are untouched: they count the top-level entries.
 */
export function hangAttached<TRow>(
  sections: DataViewSection<TRow>[],
  resolved: ResolvedAttach<TRow>,
  opts: {
    attach: DataViewAttachConfig<TRow>;
    rowKey: (row: TRow) => string;
    manualRank?: (row: TRow) => Rank | null;
    aggregate?: DataViewAggregateConfig<TRow>;
  },
): DataViewSection<TRow>[] {
  if (resolved.childrenOf.size === 0) return sections;
  // A key's children hang under the first entry claiming it — per section
  // when its rows are placed (a multi-valued group-by): a row placed in two
  // sections carries its attached rows into both.
  let claimed = new Set<string>();
  // The section being hung, while its entries are placements: each child is
  // placed in it too, so its key is unique across the surface.
  let placedIn: string | null = null;
  const childEntries = (
    entry: DataViewRowEntry<TRow>,
  ): DataViewRowEntry<TRow>[] | null => {
    const rows: TRow[] = [];
    for (const member of entry.members ?? [entry.row]) {
      const key = opts.attach.getKey(member);
      if (key === null || claimed.has(key)) continue;
      const children = resolved.childrenOf.get(key);
      if (!children) continue;
      claimed.add(key);
      rows.push(...children);
    }
    if (rows.length === 0) return null;
    // The child list as a one-section pipeline: the same ordering and
    // aggregation the sections ran.
    let list: DataViewSection<TRow>[] = [
      {
        key: null,
        count: { kind: "exact", n: rows.length },
        entries: rows.map((row) => {
          const own = opts.rowKey(row);
          return placedIn === null
            ? { row, key: own }
            : {
                row,
                key: placementKey(own, placedIn),
                placement: { rowKey: own, sectionKey: placedIn },
              };
        }),
      },
    ];
    if (opts.manualRank) list = orderSectionsByRank(list, opts.manualRank);
    if (opts.aggregate) list = aggregateSections(list, opts.aggregate);
    return list[0]!.entries.map(hang);
  };
  const hang = (entry: DataViewRowEntry<TRow>): DataViewRowEntry<TRow> => {
    const children = childEntries(entry);
    return children ? { ...entry, children } : entry;
  };
  return sections.map((section) => {
    const placement = section.entries.find((e) => e.placement)?.placement;
    if (placement) claimed = new Set();
    placedIn = placement?.sectionKey ?? null;
    return { ...section, entries: section.entries.map(hang) };
  });
}

/**
 * Pure manual-order step (testable without React): order each section's entries
 * by `manualRank`, WITHIN the section. Sections are HOMOGENEOUS — a section is
 * either all-ranked or all-null (the consumer guarantees it via its group-by
 * classification) — so a `0`-returning comparator on an all-null section is a
 * stable no-op = "keep incoming order" (Array.sort is stable in ES2019+). A
 * `null` rank on either side yields `0`; mixed null/non-null within one section
 * is under-specified and never produced by consumers.
 */
export function orderSectionsByRank<TRow>(
  sections: DataViewSection<TRow>[],
  manualRank: (row: TRow) => Rank | null,
): DataViewSection<TRow>[] {
  return sections.map((section) => ({
    ...section,
    entries: [...section.entries].sort((a, b) => {
      const ra = manualRank(a.row);
      const rb = manualRank(b.row);
      if (ra == null || rb == null) return 0;
      return Rank.compare(ra, rb);
    }),
  }));
}

/**
 * The unifying section pipeline every flat view (`list`/`table`/`gallery`)
 * renders against. Wraps `useFlatRows` (search→filter→sort — UNCHANGED), then
 * partitions the result by `state.groupBy`, orders each section by `manualRank`
 * (Sub-task 2), and finally collapses aggregate groups within each section
 * (Sub-task 3, via `opts.aggregate`). Absent `aggregate` → entries map rows 1:1.
 *
 * `opts` is REQUIRED because `now` and `groupOrder` are: both come from the host
 * (`DataViewRenderProps`), which is the one place that can quantize the clock
 * once per surface and read the view's own sort. A view that defaulted them
 * would be reading the clock implicitly and guessing the direction.
 */
export function useDataViewSections<TRow>(
  rows: readonly TRow[],
  fields: FieldDef<TRow>[],
  state: ViewState,
  resolveOperatorSet: (typeId: string) => FilterOperatorSet | undefined,
  searchAccessor: ((row: TRow) => string) | undefined,
  opts: {
    rowKey?: (row: TRow, index: number) => string;
    /**
     * Aggregating-sections (Sub-task 3): when supplied, entries sharing a
     * non-null `getKey` collapse into one representative entry per section
     * (after group + manual-order ordering). Absent → entries map rows 1:1.
     */
    aggregate?: DataViewAggregateConfig<TRow>;
    /**
     * `DataViewRenderProps.attach`: rows attaching beneath others are taken out
     * BEFORE the partition — so they ride with their parent's section, whatever
     * their own group value, and take no slot in it — then hung under their
     * parent's entry (`entry.children`) once the roots are ordered and
     * aggregated. Absent → every row is top-level.
     */
    attach?: DataViewAttachConfig<TRow>;
    /**
     * Flat manual-order seam (Sub-task 2): when supplied, the field sort is
     * skipped (search/filter still run) and each section's entries are ordered
     * by this `Rank` instead — the flat analog of the tree ignoring sort.
     * Returning `null` for a row marks it non-orderable (keeps incoming order).
     */
    manualRank?: (row: TRow) => Rank | null;
    /** `DataViewRenderProps.now` — local midnight, quantized by the host. */
    now: number;
    /** `DataViewRenderProps.groupOrder` — the section reading direction. */
    groupOrder: "asc" | "desc";
    /** `DataViewRenderProps.rowsComplete` — whether section counts may be exact. */
    rowsComplete: DataViewRowsComplete<TRow>;
    /** `DataViewRenderProps.sectioning` — where grouped sections come from. */
    sectioning: DataViewSectioning<TRow>;
    /**
     * `DataViewRenderProps.foldLines?.open` — the section keys whose fold line is
     * open. The fold rule itself is read off `state.fold` (which the host already
     * cleared while a search is typed); absent rule ⇒ nothing folds.
     */
    openFolds?: ReadonlySet<string>;
    /** `DataViewRenderProps.selectedRowId` — the selected row is never folded. */
    selectedRowId?: string;
    /**
     * How many rows the read's released pages above the loaded rows hold
     * (`DataViewRenderProps.placeholders.before`): a fold by a field keeps a
     * fold row whose first row was released up there (`nextReleasedFolds`).
     */
    releasedAbove?: number;
    /**
     * A headed fold's summary of a head row (`DataViewFoldByConfig.headSummary`):
     * required while the fold in effect names a `head`.
     */
    foldHeadSummary?: (row: TRow) => { count: number; more: boolean };
    /**
     * The open fold row's anchor (a fold by a field): a copy of the row it
     * stood at when it opened. Laid out among the rows by the view's order
     * (its sort, its manual rank, else `readOrder`), it is where that value's
     * fold row stays while it is open — its own rows leaving or arriving
     * never move it. No order to place it by (in memory, unsorted): not
     * placed, the fold row stands at its first row.
     */
    foldAnchor?: TRow;
    /** `DataViewRenderProps.readOrder` — the order a live read answers in. */
    readOrder?: (a: TRow, b: TRow) => number;
  },
): DataViewSection<TRow>[] {
  const manualRank = opts.manualRank;
  // Manual order ignores the field sort (orders by rank below) — zero out `sort`
  // before the flat pipeline so search/filter still run but the sort step no-ops.
  const flatState = useMemo(
    () => (manualRank ? { ...state, sort: [] } : state),
    [manualRank, state],
  );
  const flat = useFlatRows(
    rows,
    fields,
    flatState,
    resolveOperatorSet,
    searchAccessor,
  );
  const rowKey = opts.rowKey;
  const aggregate = opts.aggregate;
  // The open fold row's anchor, laid out among the rows — only while a fold
  // by a field is in effect (a search suspends it).
  const foldAnchor = state.fold?.by === undefined ? undefined : opts.foldAnchor;
  const readOrder = opts.readOrder;
  const placed = useMemo(() => {
    if (foldAnchor === undefined) return { rows: flat, anchor: undefined };
    const compare: ((a: TRow, b: TRow) => number) | null = manualRank
      ? (a, b) => {
          const ra = manualRank(a);
          const rb = manualRank(b);
          return ra == null || rb == null ? 0 : Rank.compare(ra, rb);
        }
      : (makeSortComparator(flatState.sort, fields) ?? readOrder ?? null);
    if (compare === null) return { rows: flat, anchor: undefined };
    // Before the first row it does not sort after (its own row, if loaded).
    const at = flat.findIndex((row) => compare(foldAnchor, row) <= 0);
    const rows = [...flat];
    rows.splice(at === -1 ? rows.length : at, 0, foldAnchor);
    return { rows, anchor: foldAnchor };
  }, [flat, foldAnchor, manualRank, flatState.sort, fields, readOrder]);
  const attach = opts.attach;
  const {
    now,
    groupOrder,
    openFolds,
    selectedRowId,
    rowsComplete,
    sectioning,
  } = opts;
  const fold = state.fold;
  const headSummary = opts.foldHeadSummary;
  if (fold?.head !== undefined && headSummary === undefined) {
    throw new Error(
      `[data-view] fold.head "${fold.head}": a headed fold row says what its value holds through foldBy.headSummary, which this surface does not give`,
    );
  }
  // The fold rule's `keep` tree, lowered once per (tree, clock) like the filter.
  const matchesKeep = bodyRowMatcher(
    useRowFilter(fold?.keep ?? null, fields, resolveOperatorSet),
  );
  const groupingRegistry = useGroupingRegistry();
  const resolveGrouping = groupingRegistry.resolve;
  const groupingSetFor = groupingRegistry.setFor;
  const format = useDateFormatter();
  // A stored rule carries its `groupingId` (`readGroupBy` defaults it), but a
  // view handed a hand-built state may omit it — fill the identity grouping.
  // `state` is stable per view (`stateFor` is a ViewGetter), so this memo holds.
  const storedGroupBy = state.groupBy;
  const groupBy = useMemo(
    () =>
      storedGroupBy && !storedGroupBy.groupingId
        ? { ...storedGroupBy, groupingId: IDENTITY_GROUPING.id }
        : storedGroupBy,
    [storedGroupBy],
  );
  // A fold by a field: the field and its buckets, planned over the rows.
  const by = fold?.by;
  const byField =
    by === undefined
      ? undefined
      : fields.find((f) => f.id === by && f.value !== undefined);
  const bucketOf = useMemo(
    () =>
      byField === undefined
        ? null
        : planFoldBuckets(
            placed.rows,
            byField,
            fields,
            foldGroupingOf(groupingSetFor(byField.type ?? "text")),
            { now, format },
          ),
    [byField, placed.rows, fields, groupingSetFor, now, format],
  );
  // The fold values whose fold row sits in the read's released pages above.
  const above = useReleasedFolds(
    flat,
    rowKey,
    bucketOf,
    matchesKeep,
    opts.releasedAbove ?? 0,
  );
  const result = useMemo(() => {
    const keyOf = rowKey ?? ((_row: TRow, i: number) => String(i));
    // Attached rows leave the partition; each keeps its index in the flat
    // rows, so an index-based key names the same row either way.
    const rows = placed.rows;
    let resolved: ResolvedAttach<TRow> | null = null;
    let partitionRows: readonly TRow[] = rows;
    let partitionKey = keyOf;
    let flatKey: (row: TRow) => string = (row) => keyOf(row, 0);
    if (attach) {
      resolved = resolveAttach(rows, attach);
      if (resolved.childrenOf.size > 0) {
        const index = new Map<TRow, number>();
        rows.forEach((row, i) => index.set(row, i));
        partitionRows = resolved.roots;
        partitionKey = (row) => keyOf(row, index.get(row)!);
        flatKey = (row) => keyOf(row, index.get(row)!);
      }
    }
    let sections = partitionIntoSections(
      partitionRows,
      fields,
      groupBy,
      partitionKey,
      {
        resolveGrouping,
        now,
        format,
        order: groupOrder,
        rowsComplete,
        sectioning,
        // A read the server orders or still pages is ordered by it: ranking
        // its loaded rows would let the next page land mid-section.
        unordered:
          !manualRank &&
          flatState.sort.length === 0 &&
          readOrder === undefined &&
          rowsComplete === true,
      },
    );
    // Order each section's entries by rank (within-section manual order) BEFORE
    // aggregating, so the representative defaults to the first rank-ordered member.
    if (manualRank) sections = orderSectionsByRank(sections, manualRank);
    // Collapse aggregate groups within each (already-ordered) section.
    if (aggregate) sections = aggregateSections(sections, aggregate);
    // A row placed in several sections counts once (the tally, a parent's
    // roll-up): counted here, before a fold takes entries out.
    const placedRows = countPlacedRows(sections);
    // The groups' chosen order, over what each group now holds.
    sections = sortSections(sections, groupBy?.sort, {
      fields,
      placed: placedRows,
      sectioning,
      rowsComplete,
    });
    // Hang the attached rows under their parent's (ordered, aggregated) entry,
    // before the fold, so a fold keeps a parent whose child is selected.
    if (attach && resolved) {
      sections = hangAttached(sections, resolved, {
        attach,
        rowKey: flatKey,
        manualRank,
        aggregate,
      });
    }
    // Fold after aggregation, so it counts the entries the user sees (an
    // aggregate's representative decides, and counts once toward a `limit`)
    // and pulls folded rows from wherever they sort.
    // A fold by a field gathers the rows it does not keep into one fold row
    // per value, window-wide (`foldByValue`); the others fold behind a line.
    if (by !== undefined) {
      if (byField && bucketOf) {
        sections = foldByValue(sections, {
          fieldId: byField.id,
          // Only rows matching `keep` stand on their own: with no `keep`
          // (or one constraining nothing) every row with a value folds. The
          // selected row is not kept out: its fold row opens onto it.
          keep: (entries) =>
            entries.map((e) => matchesKeep !== null && matchesKeep(e.row)),
          bucketOf,
          canGrow: rowsComplete !== true,
          above,
          ...(headSummary !== undefined ? { headSummary } : {}),
          ...(placed.anchor !== undefined ? { anchor: placed.anchor } : {}),
        });
      }
    } else if (fold) {
      sections = foldSections(sections, {
        keep: makeFoldKeep(matchesKeep, {
          limit: fold.limit,
          selectedRowId,
          // A member carries no index of its own; keys that depend on the index
          // cannot identify it, and such a surface has no stable selection anyway.
          rowKey: flatKey,
        }),
        openKeys: openFolds ?? EMPTY_KEYS,
      });
    }
    // Roll nested counts up LAST: every step above writes a section's OWN
    // count, and a parent's header counts what its children's headers say.
    return {
      sections: rollUpNestedCounts(sections, placedRows ?? undefined),
      placedRows: placedRows?.all ?? null,
    };
  }, [
    placed,
    fields,
    groupBy,
    rowKey,
    manualRank,
    flatState.sort,
    readOrder,
    aggregate,
    attach,
    resolveGrouping,
    now,
    format,
    groupOrder,
    rowsComplete,
    sectioning,
    fold,
    openFolds,
    selectedRowId,
    matchesKeep,
    by,
    byField,
    bucketOf,
    above,
    headSummary,
  ]);
  // The toolbar's tally, when the surface asked for one: what these sections
  // hold, reported up to the host (a no-op otherwise).
  const unlisted =
    sectioning.kind === "declared" && !sectioning.complete ? sectioning : null;
  useReportSectionTally(
    result.sections,
    groupBy != null,
    result.placedRows,
    unlisted,
  );
  return result.sections;
}

const EMPTY_KEYS: ReadonlySet<string> = new Set();

/**
 * The fold values whose fold row is in the read's released pages above
 * (`nextReleasedFolds`), tracked across renders: each render compares the
 * loaded rows and the rows above with the last ones seen. `foldKeyOf` null
 * (no fold by a field) tracks nothing.
 */
function useReleasedFolds<TRow>(
  rows: readonly TRow[],
  rowKey: ((row: TRow, index: number) => string) | undefined,
  bucketOf: ((row: TRow) => FoldBucket | null) | null,
  matchesKeep: ((row: TRow) => boolean) | null,
  above: number,
): ReadonlySet<string> {
  const now = useMemo(() => {
    if (bucketOf === null || rowKey === undefined) return null;
    const order: string[] = [];
    const foldOf = new Map<string, string | null>();
    rows.forEach((row, i) => {
      const k = rowKey(row, i);
      order.push(k);
      // A kept row stands on its own: it folds under no value.
      foldOf.set(
        k,
        matchesKeep !== null && matchesKeep(row)
          ? null
          : (bucketOf(row)?.key ?? null),
      );
    });
    return { above, order, foldOf };
  }, [rows, rowKey, bucketOf, matchesKeep, above]);
  // Derived from the previous render's state (React's "adjusting state
  // while rendering"): the release must be seen in the very render the rows
  // leave, or one frame draws the fold rows re-placed.
  const [seen, setSeen] = useState<{
    now: typeof now;
    state: ReleasedFolds;
  }>({ now: null, state: NO_RELEASED_FOLDS });
  let state = seen.state;
  if (seen.now !== now) {
    state = now === null ? NO_RELEASED_FOLDS : nextReleasedFolds(state, now);
    setSeen({ now, state });
  }
  return useMemo(() => releasedValues(state), [state]);
}
