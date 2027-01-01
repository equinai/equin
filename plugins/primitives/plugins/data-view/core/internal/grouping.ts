import { compareGroupValues } from "@plugins/network/plugins/live/plugins/filter/core";
import type { FieldDef, FieldValue, SortRule } from "./types";
import type { DateFormatter } from "@plugins/fields/plugins/date/plugins/format/core";
import type { IconRef } from "@plugins/ui/plugins/icons/core";
import type { ColorTokenRef } from "@plugins/ui/plugins/tokens/plugins/color-ref/core";

/**
 * One way to bucket a field's values — persisted by `id` in the view config.
 *
 * A field **type** declares these (through `DataViewSlots.Grouping`), the same
 * way it already declares its cell, its filter, its SQL cast and its value
 * codec. That is the whole point of the contract: data-view partitions, orders
 * and renders sections without naming a single field type, so a type that wants
 * a new way to bucket adds a grouping rather than a branch inside the primitive.
 */
export interface FieldGrouping {
  /** Stable id, persisted in the view config: "smart" | "day" | "value" | … */
  readonly id: string;
  /** How the granularity picker names this choice: "Smart", "Day", "Month". */
  readonly label: string;
  /**
   * Every distinct value is its own bucket (the identity grouping, an enum by
   * option) — declared by the grouping, never inferred from the field type.
   * Such a grouping over a column a server sorts by can put its sections in
   * row order: a live source prepends the grouped column to the order, and
   * the sections follow first appearance, so a later page only ever adds
   * sections after the loaded tail. A bucketing grouping (a date by day) is
   * not a function SQL can order by, so it never declares this.
   */
  readonly oneBucketPerValue?: true;
  /**
   * What this grouping's own section order (`GroupBucket.order`) says about
   * the grouped field — asked of the field, since its declarations can decide.
   * It is what the "Sort groups" setting calls that order, and which other
   * orders it offers beside it:
   *
   * - `manual` — the order the user arranged (a tag tree, a field with
   *   `optionOrder: "manual"`): it has one reading, no direction;
   * - `declared` — an order the code declares (an enum's options, a
   *   `valueOrder`);
   * - `value` — the values as they compare (text alphabetically, numbers,
   *   No before Yes): an order a server can page its groups in, so a live
   *   view grouped this way loads them as it scrolls;
   * - `time` — chronological: the only order a date grouping has, so no other
   *   is ever offered and a stored one is ignored.
   */
  readonly ownOrder: (
    field: FieldDef<unknown>,
  ) => "manual" | "declared" | "value" | "time";
  /**
   * Each bucket is a contiguous interval of the field's value order, and a
   * bucket's `order` ascends with the value (a date by day, week, month, year
   * or the Smart ladder) — so a read paged in that value's order fills its
   * buckets one after another. Grouped by the column a paged read is ordered
   * by (`DataViewPaging.order`), every section before the loaded tail's
   * bucket then counts exactly, and only the tail's reads "N+". Declare it
   * only when it holds for SQL's order of the column: never for a grouping
   * that orders by a declared option order, a tag tree or a locale compare.
   *
   * Asked of the grouped FIELD, because whether it holds can depend on it: a
   * date field with an all-day flag files its flagged rows by their calendar
   * date, which west of UTC sorts before the evening of the day before — so a
   * date grouping answers `false` for such a field, and its sections count as
   * lower bounds instead of exact numbers that would later grow.
   */
  readonly monotone?: (field: FieldDef<unknown>) => boolean;
  /**
   * Build the bucketing function for ONE render. Two-phase on purpose: a
   * grouping that needs to see the whole set before it can order its sections
   * (enum by `options` index, the identity fallback by value order, a future
   * range-derived "Auto") does that work once here, not per row.
   *
   * **Returning `null` means "this value is not one I can bucket"** — a string
   * in a date field that does not parse, an enum value of the wrong shape. The
   * row joins the SAME "None" section as a null value, which is the one place
   * that owns what unbucketable rows look like and where they sit.
   *
   * A grouping must never mint a "None"/"Unknown" bucket of its own for this.
   * Two sections would end up labelled "None", and the sentinel ordinal such a
   * bucket reaches for (`Number.POSITIVE_INFINITY`) sorts last ascending but
   * FIRST descending — so the catch-all would jump to the top of the list the
   * moment the view's sort flipped. `null` has neither failure mode available.
   *
   * `row` is the row the value came from, for a grouping whose field names a
   * companion field it must read to bucket that value (a date's `allDayFlag`).
   * It is absent where a value has no row behind it: an `alwaysGroup` option,
   * or a section a server listed. Read only what the field itself declares.
   */
  readonly plan: (
    ctx: GroupingPlanContext,
  ) => (value: FieldValue, row?: GroupingRow) => GroupBucket | null;
}

/**
 * The row behind a bucketed value, as a grouping may read it: another field's
 * value, by that field's id. The partition reads it through the view's own
 * field list, and throws for a field the view does not list — a companion the
 * view forgot is a configuration error, not a timed row.
 */
export interface GroupingRow {
  read(fieldId: string): FieldValue;
}

export interface GroupingPlanContext {
  /**
   * Local midnight of the current day, as epoch ms. Injected — a grouping never
   * reads the clock itself. An implicit clock read is what makes this kind of
   * function untestable (the precedent is `relativeDayLabel(date, now)`), and it
   * is also required for correctness here: the partition runs inside a `useMemo`,
   * so a raw `Date.now()` would change the memo key on every render.
   */
  readonly now: number;
  /**
   * The user's date formatter (Clock / Date order / Numeric dates), for a
   * bucket label that writes a date ("Wed, May 20", "Week of …"). Injected like
   * `now`: the host reads it (`useDateFormatter`) and a grouping stays pure.
   */
  readonly format: DateFormatter;
  /** Every non-null value in the rows being partitioned (duplicates included). */
  readonly values: readonly FieldValue[];
  /** The field being grouped — `options`, `label`, per-field settings. */
  readonly field: FieldDef<unknown>;
}

export interface GroupBucket {
  /** Bucket identity. Stable across renders — it keys the collapse state. */
  readonly key: string;
  /** The section header text. */
  readonly label: string;
  /**
   * Chronological/natural ordinal, plain ascending. Sections render ascending or
   * descending according to the view's own sort direction on the grouped field
   * (`DataViewRenderProps.groupOrder`), so both readings come out of ONE ordinal
   * with no extra config. Ties keep discovery order in both directions.
   *
   * Must be **finite** — the partition throws otherwise. An infinite ordinal is
   * only ever reached for as "put this bucket at the end", which it does not do:
   * it pins last ascending and first descending. A bucket that genuinely has no
   * position is not a bucket — return `null` from the bucketer instead.
   */
  readonly order: number;
  /**
   * The bucket's ancestors, root first — present only when the grouping's
   * buckets form a tree (a field whose options are a forest: a tag under its
   * parent tag). The sections then NEST: each ancestor is a section of its own,
   * even with no row of its own, its count rolled up over its subtree, and a
   * parent's own rows sit above its child sections.
   *
   * Every bucket naming an ancestor must agree on where it sits (the same
   * chain above it) — the partition throws otherwise. An ancestor's `order`
   * ranks it among its own siblings, like a bucket's.
   *
   * Honoured only where sections are partitioned by bucket ordinal (in memory,
   * `sectioning: { kind: "bucket" }`). Sections in row order (`appearance`)
   * and server-declared sections stay flat, and so does the nested table's
   * group-by over its roots — no live source groups by such a field today.
   */
  readonly ancestors?: readonly GroupBucketAncestor[];
  /** The bucket's identity glyph (an enum option's `icon`) — reaches its
   *  section as `DataViewSection.identity`. */
  readonly icon?: IconRef;
  /** The bucket's colour (an enum option's `tint`), a declared colour token. */
  readonly tint?: ColorTokenRef;
  /** The bucket's colour as user data (a tag's `#rrggbb`), painted through
   *  `style` — the same identity colour as `tint`, for a value whose colour
   *  is the user's rather than a declared token. Reaches its section as
   *  `DataViewSection.identity.swatch`. */
  readonly swatch?: string;
  /** The bucket's picture (an option's `image`: an artist's photo, an
   *  account's avatar) — an image URL its section header draws as a round
   *  avatar before the label, in place of the glyph or the dot. Reaches its
   *  section as `DataViewSection.identity.image`. */
  readonly image?: string;
}

/** One ancestor of a nested {@link GroupBucket}: a section with its own
 *  header, which the partition creates even when no row is bucketed into it. */
export interface GroupBucketAncestor {
  readonly key: string;
  readonly label: string;
  /** Its ordinal among its siblings — finite, plain ascending, like a bucket's. */
  readonly order: number;
  readonly swatch?: string;
}

/**
 * The groupings ONE field type offers, as the picker reads them: the section
 * label that type names its granularity axis with ("Group dates by") plus the
 * ordered choices. Minted from a `DataViewSlots.Grouping` contribution, or from
 * the built-in identity fallback when the type registers none.
 */
export interface FieldGroupingSet {
  /** Section label of the granularity band: "Group dates by". */
  readonly label: string;
  /** The choices, in reading order. The first is the default. */
  readonly groupings: readonly FieldGrouping[];
}

/**
 * The persisted group-by choice — which field, and how that field buckets.
 * Replaces the bare `groupBy: "<fieldId>"` string, which is migrated on read
 * (see `readGroupBy`) to `{ fieldId, groupingId: "value" }`.
 */
export interface GroupByRule {
  readonly fieldId: string;
  readonly groupingId: string;
  /** How the groups are ordered; absent = the grouping's own order. */
  readonly sort?: GroupSort;
}

/**
 * The order of a view's groups ("Sort groups"), over the vocabulary a row
 * sort has (a field, a direction). The "None" group stays last in every one,
 * and groups that tie keep the grouping's own order.
 *
 * - `field` — the grouping's own order read from a chosen end. Stored only
 *   for the end the view would not read it from by itself (`groupDirection`):
 *   the own order, as it comes, is an absent `sort`.
 * - `label` — alphabetically, by what the group headers say.
 * - `count` — by the number of items a group holds.
 * - `total` — by the sum of the numeric field `fieldId` over a group's items
 *   (a missing value adds 0).
 */
export type GroupSort =
  | {
      readonly by: "field" | "label" | "count";
      readonly direction: SortRule["direction"];
    }
  | {
      readonly by: "total";
      readonly fieldId: string;
      readonly direction: SortRule["direction"];
    };

/**
 * **The single definition of `FieldValue` ordering.** null/undefined last;
 * Date→time, boolean→0/1, number numeric, else text in reading
 * order — the very comparison a server orders its groups by (`filter`'s
 * `compareGroupValues`), so sections of the same values land alike in memory and
 * from a server. (A blank text is a server's "None"; in memory only null is.)
 *
 * A grouping contribution that needs to order values — the identity fallback by
 * the whole value set, the `enum` grouping for the values `field.options` does
 * not mention, anything else that falls back to "just sort them" — **calls this
 * rather than rolling its own**. Three separate places need exactly this rule
 * and must not drift: a second hand-rolled comparator is how the ordering of
 * unknown enum values silently stops matching what it used to be, which is the
 * one thing the grouping migration exists to preserve bit-for-bit.
 *
 * It lives in `core` for that reason: a field type's own grouping has to be able
 * to spell it, and `core → web` is not a legal edge.
 */
export function compareValues(a: FieldValue, b: FieldValue): number {
  const an = a == null;
  const bn = b == null;
  if (an || bn) return an === bn ? 0 : an ? 1 : -1;
  const av =
    a instanceof Date ? a.getTime() : typeof a === "boolean" ? Number(a) : a;
  const bv =
    b instanceof Date ? b.getTime() : typeof b === "boolean" ? Number(b) : b;
  if (typeof av === "number" && typeof bv === "number") return av - bv;
  return compareGroupValues(String(av), String(bv), "asc");
}
