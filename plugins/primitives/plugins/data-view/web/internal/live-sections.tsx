import { useEffect, useMemo, type ReactNode } from "react";
import type { DateFormatter } from "@plugins/fields/plugins/date/plugins/format/core";
import {
  and,
  canonicalizeFilter,
  clause,
  filterDomains,
  type Filter,
  type Filterable,
} from "@plugins/network/plugins/live/plugins/filter/core";
import type {
  LiveCollection,
  LiveColumnsDeclaration,
  LiveGroup,
  LiveGroupOrder,
  LiveOrderBy,
} from "@plugins/network/plugins/live/core";
import { useLive } from "@plugins/network/plugins/live/web";
import type { ResourceResult } from "@plugins/network/plugins/live/plugins/live-state/web";
import type {
  DataViewPaging,
  DataViewSectionIdentity,
  FieldDef,
  FieldGrouping,
  FieldValue,
  GroupSort,
  LiveDataSource,
} from "../../core";
import type { LiveGroupColumn } from "./live-fields";
import { NO_VIEWPORT } from "./pages-viewport";
import { NO_PLACEHOLDERS } from "./pages-paging";
import { useLivePagesPaging } from "./use-live-pages-paging";
import { bucketIdentity } from "./bucket-identity";
import { NULL_GROUP_KEY, nullGroupLabel } from "./use-data-view-sections";
import { compareGroups } from "./sort-sections";

// A live source grouped by a groupable column, server-sectioned
// (research/2026-10-08-primitives-data-view-live-server-sections.md): ONE
// `GROUP BY` read lists every section with its exact count, and each section
// the user has opened and scrolled to reads its own rows. The reads run in
// sibling components that report up (the `FacetRead` pattern), so a section
// opening or closing never remounts the body, and no hook runs in a loop.

/** What a section's server-side group stands for. */
export interface ServerSection {
  key: string;
  label: string;
  /** The value's glyph and colour (`GroupBucket.icon` / `tint`), when declared. */
  identity?: DataViewSectionIdentity;
  /** The ordinal the grouping gave it — the section order, read by `groupOrder`. */
  order: number;
  count: number;
  /** The column value its rows hold; `null` = the one "None" section. */
  value: FieldValue | null;
}

/** A grouping read, typed loosely: the column is checked by `resolveLiveFields`. */
type GroupsCollection = LiveCollection<
  Record<string, unknown>,
  Record<string, { domain: "text" }>,
  string
>;

export type GroupsResult = ResourceResult<readonly LiveGroup<unknown>[]>;

/**
 * The server's groups as the sections a view lists, in the order an in-memory
 * DataView would show them: each group's bucket from the field type's own
 * grouping (key, label and ordinal identical to grouping the rows in memory),
 * ordered by the ordinal read from `direction`'s end — or by the view's chosen
 * group order (`sort`), ties in that own order — never the server's count
 * order as it comes, and the one "None" last. A NULL group, and for a text column a
 * blank one, IS "None" (the filter language's `isEmpty`, which is also what
 * that section's own read selects), so a blank value never gets a section
 * that duplicates None's rows.
 *
 * Only a one-bucket-per-value grouping lowers here, so a bucketer that refuses
 * a value, or two values sharing a bucket, breaks its contract: a section read
 * selects ONE value. Both throw.
 */
export function serverSections(
  groups: readonly LiveGroup<unknown>[],
  ctx: {
    field: FieldDef<unknown>;
    grouping: FieldGrouping;
    column: LiveGroupColumn;
    now: number;
    format: DateFormatter;
    direction: "asc" | "desc";
    /** The chosen group order these groups were read for (`GroupByRule.sort`). */
    sort?: GroupSort;
  },
): ServerSection[] {
  const { field, grouping, column, now, format, direction, sort } = ctx;
  const isNone = (value: unknown) =>
    value === null ||
    filterDomains[column.domain].isEmpty(value as string | number | boolean);
  const values = groups
    .filter((g) => !isNone(g.value))
    .map((g) => g.value as FieldValue);
  const bucketOf = grouping.plan({ now, format, values, field });
  let noneCount = 0;
  const sections: (ServerSection & { seq: number; total: number })[] = [];
  const seen = new Set<string>();
  groups.forEach((group, seq) => {
    if (isNone(group.value)) {
      noneCount += group.count;
      return;
    }
    const value = group.value as FieldValue;
    const bucket = bucketOf(value);
    if (bucket === null) {
      throw new Error(
        `[data-view] grouping "${grouping.id}" (one bucket per value) refused the value ${JSON.stringify(value)} of "${column.name}" — a server section reads exactly one value, so every non-empty value must have its bucket.`,
      );
    }
    if (!Number.isFinite(bucket.order)) {
      throw new Error(
        `[data-view] grouping "${grouping.id}" gave bucket "${bucket.key}" a non-finite order (${String(bucket.order)}).`,
      );
    }
    if (seen.has(bucket.key)) {
      throw new Error(
        `[data-view] grouping "${grouping.id}" (one bucket per value) put two values of "${column.name}" in bucket "${bucket.key}" — a server section reads exactly one value.`,
      );
    }
    seen.add(bucket.key);
    const identity = bucketIdentity(bucket);
    sections.push({
      key: bucket.key,
      label: bucket.label,
      ...(identity === undefined ? {} : { identity }),
      order: bucket.order,
      count: group.count,
      value,
      seq,
      total: totalOf(group, sort),
    });
  });
  const dir = direction === "desc" ? -1 : 1;
  sections.sort((a, b) => (a.order - b.order) * dir || a.seq - b.seq);
  if (sort !== undefined) sections.sort(compareGroups(sort));
  const ordered: ServerSection[] = sections.map(
    ({ seq: _seq, total: _total, ...s }) => s,
  );
  if (noneCount > 0) {
    ordered.push({
      key: NULL_GROUP_KEY,
      label: nullGroupLabel(field),
      order: 0,
      count: noneCount,
      value: null,
    });
  }
  return ordered;
}

/** A group's total, which a read ordered by one always asked for. */
function totalOf(
  group: LiveGroup<unknown>,
  sort: GroupSort | undefined,
): number {
  if (sort?.by !== "total") return 0;
  if (group.sum === undefined) {
    throw new Error(
      `[data-view] the groups are ordered by the total of "${sort.fieldId}", but were read without it.`,
    );
  }
  return group.sum;
}

/**
 * How the groups are asked for a chosen order. The sections' own order (and
 * the alphabetical one) is worked out here, over every group, so the server
 * keeps the biggest ones when there are more than it lists; an order by a
 * number is the server's too, so the ones it keeps are the first in it.
 */
export function groupsQueryOf(
  sort: GroupSort | undefined,
  totalColumn: string | null,
): { sum?: string; orderBy?: LiveGroupOrder } {
  if (sort?.by === "count") return { orderBy: [["count", sort.direction]] };
  if (sort?.by === "total") {
    if (totalColumn === null) {
      throw new Error(
        `[data-view] no column of this live source totals "${sort.fieldId}".`,
      );
    }
    return { sum: totalColumn, orderBy: [["sum", sort.direction]] };
  }
  return {};
}

/**
 * The rows of one section: the view's own `where`, AND its value — `eq`, or
 * for "None" `isEmpty` (NULL, and blank text, matching `serverSections`).
 */
export function sectionWhere(
  where: Filter | undefined,
  column: string,
  value: FieldValue | null,
  declared: Filterable,
): Filter {
  const own =
    value === null ? clause(column, "isEmpty") : clause(column, "eq", value);
  const filter = canonicalizeFilter(
    where === undefined ? and(own as Filter) : and(where, own as Filter),
    declared,
  );
  // A clause on the section's own value always constrains.
  if (filter === undefined) {
    throw new Error(
      `[data-view] the section filter on "${column}" canonicalized to no filter`,
    );
  }
  return filter;
}

/** One grouping read (renders nothing), its result reported up under `readKey`. */
export function GroupsRead(props: {
  source: LiveDataSource<unknown>;
  column: string;
  where: Filter | undefined;
  /** What an order by number asks of the read (`groupsQueryOf`). */
  ordering: { sum?: string; orderBy?: LiveGroupOrder };
  /** The exposed column sets the grouped and totalled columns and `where` name (by wire name). */
  columns: readonly LiveColumnsDeclaration[];
  readKey: string;
  onResult: (readKey: string, result: GroupsResult) => void;
}): ReactNode {
  const { source, column, where, ordering, columns, readKey, onResult } = props;
  const collection = source.collection as unknown as GroupsCollection;
  const read = useLive(collection, {
    groupBy: column,
    ...(where === undefined ? {} : { where }),
    ...ordering,
    limit: collection.groups.groups.maxLimit,
    ...(columns.length > 0 ? { columns } : {}),
  });
  useEffect(() => onResult(readKey, read), [onResult, readKey, read]);
  return null;
}

/**
 * What one section's read reports: its rows so far, and how it pages —
 * `"loading"` while its first page is on its way (the sections hook draws
 * that, knowing the section's count: `sectionLoadingPaging`).
 */
export interface SectionReport<TRow> {
  rows: readonly TRow[];
  paging: DataViewPaging<TRow> | "loading";
  /**
   * How far the section's read has grown, in rows — the rows it stands for
   * (drawn, or under a placeholder), or while it is growing back to where
   * its reader left it, that many: what the place keeps (`sectionsRead`) and
   * hands the next mount as `reach`. `null` while not known (loading, failed).
   */
  grown: number | null;
}

/** The section's query: everything but its `where` is the view's. */
export interface SectionQuery {
  where: Filter;
  orderBy: LiveOrderBy<string> | undefined;
  columns: readonly LiveColumnsDeclaration[];
}

/**
 * One section's own paged read (renders nothing), reported up. Keyed by
 * section, so a search typed into the list keeps its rows until the new head
 * settles (the read's own keep-previous handoff over the same `resetKey`).
 * Its pages follow the section's own rows on screen: the body reports them to
 * the section paging's `viewport` sink.
 */
export function SectionRead(props: {
  source: LiveDataSource<unknown>;
  sectionKey: string;
  query: SectionQuery;
  resetKey: string;
  /**
   * How far the section had grown when its reader last left (the kept
   * `SectionReport.grown`): the read grows back to it from its first render,
   * its paging holding the room of the rows still to come. Read on mount.
   */
  reach: number | undefined;
  onResult: (
    sectionKey: string,
    resetKey: string,
    report: SectionReport<unknown>,
  ) => void;
}): ReactNode {
  const { source, sectionKey, query, resetKey, reach, onResult } = props;
  const pagesQuery = useMemo(
    () => ({
      where: query.where,
      ...(query.orderBy !== undefined ? { orderBy: query.orderBy } : {}),
      ...(query.columns.length > 0 ? { columns: query.columns } : {}),
    }),
    [query],
  );
  const { pages: read, paging } = useLivePagesPaging(
    source.collection,
    pagesQuery,
    reach === undefined ? { resetKey } : { resetKey, reach },
  );
  const report = useMemo((): SectionReport<unknown> => {
    switch (read.status) {
      case "loading":
        return LOADING_REPORT;
      case "error":
        // The section's first page failed with nothing to show: its footer's
        // Retry re-reads it.
        return {
          rows: NO_ROWS,
          paging: {
            ...sectionLoadingPaging(sectionKey, 0),
            growing: false,
            stalled: { retry: () => void read.refetch() },
          },
          grown: null,
        };
      case "ready": {
        const pending = read.reachPending;
        return {
          rows: read.rows,
          grown: read.span + pending,
          paging:
            pending === 0
              ? paging!
              : // Growing back to where the reader left it: the rows still
                // to come hold their room, so the sections below are drawn
                // where they were left.
                {
                  ...paging!,
                  placeholders: {
                    before: paging!.placeholders.before,
                    after: [
                      ...paging!.placeholders.after,
                      {
                        key: `${SECTION_REACH_KEY}${sectionKey}`,
                        rows: pending,
                        loading: true,
                      },
                    ],
                  },
                },
        };
      }
    }
  }, [read, paging, sectionKey]);
  useEffect(
    () => onResult(sectionKey, resetKey, report),
    [onResult, sectionKey, resetKey, report],
  );
  return null;
}

/**
 * How many rows a section's first page holds: its counted rows, up to the
 * page size its read asks first (the collection's default limit — page 0 at
 * the step).
 */
export function sectionFirstPageRows(
  source: LiveDataSource<unknown>,
  count: number,
): number {
  return Math.min(count, source.collection.window.window.defaultLimit);
}

/**
 * A section whose first page is on its way (`rows` the rows it will hold):
 * the footer spins, nothing pages, and the room those rows will take is held
 * by one placeholder after its (no) rows — so the sections below it are drawn
 * where they will stay, never first right under its header and then pushed
 * down when its rows land. A not-known-yet section is never drawn as an empty
 * one. The placeholder is sized at the rows' measured pitch
 * (`usePlaceholderHeights`: nothing replaced, so `rows` × pitch).
 */
export function sectionLoadingPaging(
  sectionKey: string,
  rows: number,
): DataViewPaging<unknown> {
  return {
    canGrow: false,
    growing: true,
    loadMore: () => {
      throw new Error("live-sections: loadMore() before the section settled");
    },
    complete: false,
    stalled: null,
    truncated: false,
    notices: [],
    viewport: NO_VIEWPORT,
    placeholders:
      rows > 0
        ? {
            before: [],
            after: [
              {
                key: `${SECTION_LOADING_KEY}${sectionKey}`,
                rows,
                loading: true,
              },
            ],
          }
        : NO_PLACEHOLDERS,
  };
}

/** The prefix of the key of the placeholder for rows a section is growing back to. */
const SECTION_REACH_KEY = "dv-section-reach:";

/** The prefix of a loading section's placeholder key (never a row key's). */
const SECTION_LOADING_KEY = "dv-section-loading:";

const NO_ROWS: readonly unknown[] = [];
const LOADING_REPORT: SectionReport<unknown> = {
  rows: NO_ROWS,
  paging: "loading",
  grown: null,
};
