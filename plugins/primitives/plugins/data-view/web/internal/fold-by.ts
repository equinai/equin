import {
  atLeastCount,
  foldGroupKey,
  type DataViewRowEntry,
  type DataViewSection,
  type DataViewSectionIdentity,
  type FieldDef,
  type FieldGrouping,
  type FieldGroupingSet,
  type FieldValue,
  type GroupingPlanContext,
  type GroupingRow,
} from "../../core";
import type { FoldKeep } from "./fold-sections";
import { IDENTITY_GROUPING } from "./identity-grouping";
import { bucketIdentity } from "./bucket-identity";

/** The value a row folds under: its bucket's key, words and identity. */
export interface FoldBucket {
  key: string;
  label: string;
  identity?: DataViewSectionIdentity;
}

/**
 * The grouping a fold by a field keys its values with: the field type's
 * one-bucket-per-value grouping (an enum's options, a tag tree's tags), else
 * the identity grouping. Never a coarser one (a date's "smart" days): a fold
 * row stands for ONE value.
 */
export function foldGroupingOf(set: FieldGroupingSet): FieldGrouping {
  return set.groupings.find((g) => g.oneBucketPerValue) ?? IDENTITY_GROUPING;
}

/**
 * Plan the fold's buckets over `rows` (the field's grouping sees every value
 * first, as a section partition does): `(row) => bucket | null`, null for a
 * row holding no value — or one its grouping cannot bucket — which then
 * stays a row of its own.
 */
export function planFoldBuckets<TRow>(
  rows: readonly TRow[],
  field: FieldDef<TRow>,
  fields: readonly FieldDef<TRow>[],
  grouping: FieldGrouping,
  ctx: Pick<GroupingPlanContext, "now" | "format">,
): (row: TRow) => FoldBucket | null {
  const project = field.value;
  if (!project) {
    throw new Error(
      `[data-view] fold.by names field "${field.id}", which has no value to fold by.`,
    );
  }
  const values = new Map<TRow, FieldValue>();
  for (const row of rows) values.set(row, project(row) as FieldValue);
  const bucketOf = grouping.plan({
    now: ctx.now,
    format: ctx.format,
    values: [...values.values()].filter((v) => v != null),
    field: field as FieldDef<unknown>,
  });
  const byId = new Map(fields.map((f) => [f.id, f]));
  const reader = (row: TRow): GroupingRow => ({
    read: (fieldId) => {
      const companion = byId.get(fieldId)?.value;
      if (companion === undefined) {
        throw new Error(
          `[data-view] grouping "${grouping.id}" read field "${fieldId}", which this view ` +
            `does not list (or lists without a value).`,
        );
      }
      return companion(row);
    },
  });
  return (row) => {
    const value = values.has(row)
      ? values.get(row)
      : (project(row) as FieldValue);
    if (value == null) return null;
    const bucket = bucketOf(value, reader(row));
    if (!bucket) return null;
    const identity = bucketIdentity(bucket);
    return {
      key: bucket.key,
      label: bucket.label,
      ...(identity === undefined ? {} : { identity }),
    };
  };
}

/** Every row an entry stands for: its own (or its aggregate's members), then
 *  the rows attached beneath it. */
function rowsOf<TRow>(entry: DataViewRowEntry<TRow>): TRow[] {
  return [
    ...(entry.members ?? [entry.row]),
    ...(entry.children ?? []).flatMap(rowsOf),
  ];
}

/**
 * Pure fold-by step (testable without React), run where `foldSections` runs —
 * last, after partition, manual order, aggregation and attaching.
 *
 * Walking the sections in order, then each section's entries in order, an
 * entry the fold does not keep (`keep`) and whose row holds a value
 * (`bucketOf`) leaves its place: the value's FIRST such entry becomes the
 * value's fold row (its `foldGroup`, the entries as its `children`), every
 * later one joins it — whatever section it was in. So a fold row sits at its
 * value's first loaded row in the view's order (the newest under a date-desc
 * read), and rows loaded later join it rather than start a second one. A kept
 * entry, and one holding no value, stays where it is.
 *
 * Counts: a fold row counts once in its section, and a section's count drops
 * the entries that left it (a lower bound when it had both unloaded rows and
 * left ones, as `aggregateSections` does). A section left with no entry at
 * all — every row in a fold row placed earlier — is dropped, unless it pages
 * its own read or heads nested sections. A fold row's own `count` is the
 * rows it holds (what opening it shows); `more` says the read can grow
 * (`canGrow`), so the value may have rows not loaded yet.
 *
 * An anchored value (`anchor`, the open fold row) is placed at its anchor
 * row — a copy of the row it stood at when it opened, laid out among the
 * rows like any — not at its first loaded row: its loaded rows join it
 * wherever they sort. The anchor row is no member (it stands for no row),
 * and while the value has no loaded row the fold row stands on it alone.
 */
export function foldByValue<TRow>(
  sections: DataViewSection<TRow>[],
  opts: {
    fieldId: string;
    keep: FoldKeep<TRow>;
    bucketOf: (row: TRow) => FoldBucket | null;
    canGrow: boolean;
    /**
     * A headed fold (`FoldByHeadRule`): the read answered one head row per
     * value, which says what the whole value holds — the fold row's count
     * and `more` are its, not the loaded rows'.
     */
    headSummary?: (row: TRow) => { count: number; more: boolean };
    /**
     * The values whose fold row is in the read's released pages above the
     * loaded rows (`releasedFolds`): their loaded entries are stood for by
     * that row, which is not drawn — never re-placed at the next loaded one.
     */
    above?: ReadonlySet<string>;
    /**
     * The open fold row's anchor (`FoldAnchor`): its row is among the
     * sections' entries, and it is where its value's fold row goes.
     */
    anchor?: TRow;
  },
): DataViewSection<TRow>[] {
  const above = opts.above;
  const anchor = opts.anchor;
  interface Group {
    bucket: FoldBucket;
    /** Where the fold row goes; -1 while an anchored value's anchor is not
     *  walked yet. */
    section: number;
    slot: number;
    entries: DataViewRowEntry<TRow>[];
  }
  const anchorKey =
    anchor === undefined ? null : (opts.bucketOf(anchor)?.key ?? null);
  if (anchor !== undefined && anchorKey === null) {
    throw new Error(
      "data-view fold-by: the anchor row holds no value of the fold's field",
    );
  }
  const groups = new Map<string, Group>();
  // A row placed in several sections (a multi-valued group-by) joins its
  // value's fold row once: by its record, at its first placement.
  const joined = new Set<string>();
  const joinsOnce = (entry: DataViewRowEntry<TRow>): boolean => {
    if (entry.placement === undefined) return true;
    if (joined.has(entry.placement.rowKey)) return false;
    joined.add(entry.placement.rowKey);
    return true;
  };
  let dropped = false;
  const outs = sections.map((section, s) => {
    const flags = opts.keep(section.entries);
    const out: DataViewRowEntry<TRow>[] = [];
    section.entries.forEach((entry, i) => {
      if (anchor !== undefined && entry.row === anchor) {
        if (!joinsOnce(entry)) return;
        const group = groups.get(anchorKey!);
        const at = { section: s, slot: out.length };
        if (group) Object.assign(group, at);
        else {
          groups.set(anchorKey!, {
            bucket: opts.bucketOf(anchor)!,
            ...at,
            entries: [],
          });
        }
        out.push(entry); // placeholder, rewritten below
        return;
      }
      const bucket = flags[i] ? null : opts.bucketOf(entry.row);
      if (!bucket) {
        out.push(entry);
        return;
      }
      // Its fold row is in a released page above: drawn there, as the
      // placeholder's room, not here.
      if (above?.has(bucket.key)) {
        dropped = true;
        return;
      }
      if (!joinsOnce(entry)) return;
      const group = groups.get(bucket.key);
      if (group) {
        group.entries.push(entry);
        return;
      }
      // An anchored value's place is its anchor's, walked later.
      if (bucket.key === anchorKey) {
        groups.set(bucket.key, {
          bucket,
          section: -1,
          slot: -1,
          entries: [entry],
        });
        return;
      }
      groups.set(bucket.key, {
        bucket,
        section: s,
        slot: out.length,
        entries: [entry],
      });
      out.push(entry); // placeholder, rewritten below
    });
    return out;
  });
  // Nothing folded here and nothing stood for above: the sections as given.
  if (groups.size === 0 && !dropped) return sections;
  // An anchored value of a gathered fold with no loaded row left has no
  // rows at all: its fold row leaves. (A headed value's rows are its own
  // read's — the list stops anchoring it once that read is empty.)
  const gone = new Set<DataViewRowEntry<TRow>>();
  for (const { bucket, section, slot, entries } of groups.values()) {
    if (section === -1) {
      throw new Error(
        `data-view fold-by: the anchor of "${bucket.key}" is in no section`,
      );
    }
    if (entries.length === 0 && opts.headSummary === undefined) {
      gone.add(outs[section]![slot]!);
      continue;
    }
    const rows = entries.flatMap(rowsOf);
    // An anchored value with no loaded row stands on its anchor.
    const row = entries[0]?.row ?? anchor!;
    const head = opts.headSummary?.(row);
    outs[section]![slot] = {
      row,
      key: foldGroupKey(opts.fieldId, bucket.key),
      children: entries,
      foldGroup: {
        fieldId: opts.fieldId,
        valueKey: bucket.key,
        label: bucket.label,
        ...(bucket.identity === undefined ? {} : { identity: bucket.identity }),
        count: head?.count ?? rows.length,
        more: head?.more ?? opts.canGrow,
        rows,
        head: row,
      },
    };
  }
  const parents = new Set(
    sections.flatMap((s) =>
      s.nesting?.parentKey == null ? [] : [s.nesting.parentKey],
    ),
  );
  const result: DataViewSection<TRow>[] = [];
  sections.forEach((section, s) => {
    const out =
      gone.size === 0 ? outs[s]! : outs[s]!.filter((e) => !gone.has(e));
    const left = section.entries.length - out.length;
    if (left === 0) {
      // Its fold rows (if any) replaced their first member in place.
      result.push({ ...section, entries: out });
      return;
    }
    if (
      out.length === 0 &&
      section.paging === undefined &&
      (section.key === null || !parents.has(section.key))
    ) {
      return;
    }
    const unloaded = section.count.n - section.entries.length;
    result.push({
      ...section,
      count:
        unloaded > 0
          ? atLeastCount(out.length)
          : { kind: section.count.kind, n: out.length },
      entries: out,
    });
  });
  return result;
}

/**
 * What the fold remembers of the rows a paged read released above its loaded
 * rows: the fold value of each (`released`, row key → value key), with the
 * loaded rows as last seen (`order`, `foldOf`) and the rows the released
 * pages held (`above`).
 */
export interface ReleasedFolds {
  above: number;
  order: readonly string[];
  foldOf: ReadonlyMap<string, string | null>;
  released: ReadonlyMap<string, string>;
}

export const NO_RELEASED_FOLDS: ReleasedFolds = {
  above: 0,
  order: [],
  foldOf: new Map(),
  released: new Map(),
};

/**
 * The next {@link ReleasedFolds} from the loaded rows now (`order`, read
 * order, each row's fold value or null in `foldOf`) and how many rows the
 * released pages above them hold (`above`).
 *
 * A fold row sits at its value's FIRST loaded row. When the page holding it
 * is released (scrolled far past), that row leaves the loaded rows and the
 * value's next loaded row would become its place — every closed bundle above
 * the reader moved down into the rows below the placeholder, a row each, and
 * the list jumped by them (Mail's Inbox, 41–134 px per release). So a row
 * that leaves the FRONT of the loaded rows while the rows above grow by at
 * least as many was released, not removed: its value is remembered, and
 * while it is, the value's fold row stays in the released region (its loaded
 * members are not drawn: they were behind that row when it showed). A row
 * coming back forgets its entry; no rows above forgets them all. A released
 * row's value implies its fold row's is released too: the released rows are
 * a prefix of the read, and the fold row is its value's first row.
 */
export function nextReleasedFolds(
  prev: ReleasedFolds,
  now: {
    above: number;
    order: readonly string[];
    foldOf: ReadonlyMap<string, string | null>;
  },
): ReleasedFolds {
  if (now.above === 0) return { ...now, released: new Map() };
  const released = new Map(prev.released);
  for (const k of now.foldOf.keys()) released.delete(k);
  const grown = now.above - prev.above;
  if (grown > 0) {
    // The front of the previous rows that is gone now, at most as many rows
    // as the released pages grew by.
    let taken = 0;
    for (const k of prev.order) {
      if (taken >= grown || now.foldOf.has(k)) break;
      taken += 1;
      const value = prev.foldOf.get(k);
      if (value != null) released.set(k, value);
    }
  }
  return { ...now, released };
}

/** The values {@link ReleasedFolds} holds in released pages. */
export function releasedValues(state: ReleasedFolds): ReadonlySet<string> {
  return new Set(state.released.values());
}
