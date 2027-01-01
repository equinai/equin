import { readOrderComparator } from "./read-order";
import {
  useCallback,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from "react";
import { useDateFormatter } from "@plugins/fields/plugins/date/plugins/format/web";
import { useDeferredLoadComplete } from "@plugins/framework/plugins/web-sdk/core";
import {
  and,
  clause,
  canonicalizeFilter,
  filterColumns,
  FilterError,
  type Filter,
  type Filterable,
} from "@plugins/network/plugins/live/plugins/filter/core";
import { groupDirection } from "./group-direction";
import type {
  LiveColumnsDeclaration,
  LiveCountedCollection,
  LiveOrderBy,
  LiveSortDirection,
} from "@plugins/network/plugins/live/core";
import { useLive } from "@plugins/network/plugins/live/web";
import { hash53 } from "@plugins/packages/plugins/string-hash/core";
import {
  defineKept,
  useKept,
} from "@plugins/primitives/plugins/kept-state/web";
import { z } from "zod";
import type {
  LoadWait,
  ResourceReadiness,
} from "@plugins/network/plugins/live/plugins/live-state/core";
import { foldResource } from "@plugins/network/plugins/live/plugins/live-state/web";
import type {
  DataViewDeclaredSection,
  DataViewFoldMembersSource,
  DataViewLiveRead,
  DataViewPaging,
  FieldDef,
  FieldGrouping,
  GroupSort,
  LiveDataSource,
  SearchScope,
  ViewState,
} from "../../core";
import {
  liveGroupLowering,
  namedColumnSets,
  renameColumns,
  type LiveFieldPlan,
  type LiveGroupColumn,
  type ResolveOperatorSet,
} from "./live-fields";
import {
  GROUPS_PAGE,
  GroupsRead,
  groupsAsk,
  groupsTruncatedHint,
  SectionRead,
  sectionFirstPageRows,
  sectionLoadingPaging,
  sectionWhere,
  serverSections,
  type GroupsAsk,
  type GroupsResult,
  type SectionQuery,
  type SectionReport,
} from "./live-sections";
import {
  lowerSearch,
  UnavailableFilterRuleError,
  UnavailableSortRuleError,
  useViewFilter,
} from "./live-filter";
import { NO_VIEWPORT } from "./pages-viewport";
import { liveWhereParts, searchEverywhereInEffect } from "./search-scope";
import { NO_PLACEHOLDERS } from "./pages-paging";
import { useLivePagesPaging } from "./use-live-pages-paging";

// The DataView → live-window adapter (research/2026-09-29-global-scoped-change-routing.md,
// "P2 — DataView live-window adapter"; the pages:
// research/2026-10-09-global-live-key-range-pages-v2.md): a `source` DataView
// reads its collection as key-range pages (`useLive`) kept live by the
// rows it has on screen, with the view's sort, filter, search and group-by
// lowered onto the window query. Field ids stay the persisted vocabulary;
// `FieldDef.column` maps one to the collection column it reads.

/** The search box, debounced: each keystroke would otherwise mint, load and release a tuple. */
export function useDebounced<T>(value: T, delayMs: number): T {
  const [debounced, setDebounced] = useState(value);
  useEffect(() => {
    const id = setTimeout(() => setDebounced(value), delayMs);
    return () => clearTimeout(id);
  }, [value, delayMs]);
  return debounced;
}

/**
 * A live origin's answer, as the body renders it: one paged read partitioned
 * in memory (`flat`), or — grouped by a groupable column — sections the server
 * declared, each paging its own read (`sectioned`).
 */
export type SourceView<TRow> = FlatSourceView<TRow> | SectionedSourceView<TRow>;

interface SourceViewBase<TRow> {
  /** Every row loaded: the paged read's, or the open sections' reads, in section order. */
  rows: readonly TRow[];
  loading: boolean;
  /**
   * Why no query can be read — the view's own sort/filter/search lowering —
   * rendered in place of the view.
   */
  error: Error | null;
  /**
   * The read itself failed with nothing to show (a paged read's head): the
   * same arm a `readiness` read fails with, so it renders the same way — the
   * host's `errorState`, else `ResourceErrorInline` with Retry (and the reload
   * a stale tab needs).
   */
  readError: Extract<ResourceReadiness, { status: "error" }> | null;
  /** While loading: what the server says the read's answer waits on (a provider's quota), if known. */
  waiting: LoadWait | null;
  /** What the view reads, as the server reads it — `useDataViewLiveRead`. */
  read: DataViewLiveRead;
  /**
   * The read asks a headed fold's clause (`foldHead`, no search typed): its
   * rows are the ones holding no value plus one head per value, each head
   * carrying what its value holds. The host draws the headed fold exactly
   * while this holds — never over rows a read without it answered.
   */
  foldsHeads: boolean;
}

/** One paged read over the whole query; any grouping partitions its loaded rows. */
export interface FlatSourceView<TRow> extends SourceViewBase<TRow> {
  kind: "flat";
  /**
   * The ancestors of the loaded rows that are not themselves loaded — read
   * only when asked (`include: "ancestors"`, a live tree's hits), else empty.
   * Never part of `rows`: the paging is the rows' alone.
   */
  ancestors: readonly TRow[];
  /**
   * Some loaded page's ancestors have not answered yet (`include:
   * "ancestors"`): `ancestors` omits them — a row whose chain is missing is
   * pending, not an orphan. `false` when ancestors are not read.
   */
  ancestorsPending: boolean;
  /** How the read pages; `complete` once every row of the query is loaded. */
  paging: DataViewPaging<TRow>;
  sectionOrder: "bucket" | "appearance";
  /** A headed fold in effect: how an open fold row reads its value's rows. */
  foldMembers: DataViewFoldMembersSource | null;
  /** The read's row order (`DataViewRenderProps.readOrder`); null while it
   *  reads nothing. */
  readOrder: ((a: TRow, b: TRow) => number) | null;
}

/**
 * Grouped by a groupable column: the server lists every section with its
 * exact count (one `GROUP BY` read over the view's whole `where`), and each
 * section reads its own rows once it is expanded and its footer came into
 * view. `readError` is the groups read's; a section read's failure stays in
 * that section's footer.
 */
export interface SectionedSourceView<TRow> extends SourceViewBase<TRow> {
  kind: "sectioned";
  sections: readonly DataViewDeclaredSection<TRow>[];
  /** The groups read as the body's footer: its next page of groups, or that it is full. */
  groupsPaging: DataViewPaging<TRow>;
  /**
   * How many rows all the groups hold together, the ones not loaded included —
   * asked only while some are not (the loaded ones' counts sum to it
   * otherwise); `null` = not known.
   */
  rowsTotal: number | null;
  /** The reads behind it — the body renders this node (it draws nothing). */
  readers: ReactNode;
}

/**
 * A grouping under a sectioned origin that counts its groups under a filter
 * or search naming a contributed column — a `GROUP BY` reads the collection's
 * own columns only, so it cannot count them.
 */
export class UngroupableFilterError extends Error {
  constructor(column: string, contributed: readonly string[]) {
    super(
      `Grouping by "${column}" cannot count its sections under a filter on ${contributed.map((c) => `"${c}"`).join(", ")} — remove that rule, or group by another field.`,
    );
    this.name = "UngroupableFilterError";
  }
}

export const SEARCH_DEBOUNCE_MS = 200;

/**
 * Read a live `source` for the active view: lower its sort, filter, search and
 * group-by onto key-range pages, and map the read onto the body's
 * `SourceView`. Always called; returns `null` without a source (the hook order
 * stays fixed). The body reports the rows it has on screen to the paging's
 * `viewport` sink, which keeps the pages near them live.
 *
 * - A saved rule on a field that does not resolve is PENDING while the
 *   deferred plugin tier is still loading (a contributor may not have
 *   registered its field yet), and the error arm once it settled.
 * - A search-only change keeps the previous rows until the new head settles;
 *   any other change (sort, filter, group, the midnight clock) starts over.
 * - Group-by lowers per `liveGroupLowering`: over a groupable column the
 *   view is SECTIONED (the server declares the sections, each pages its own
 *   read); a one-bucket-per-value grouping over a column that only sorts is
 *   prepended to the order and its sections follow row order; any other
 *   grouping partitions the loaded rows.
 */
export function useLiveSource<TRow>(args: {
  source: LiveDataSource<TRow> | undefined;
  /**
   * The surface's collection (its live source's, `null` without one), named
   * on every render whether this read reads or not (`source` absent, a
   * sectioned view): a detached read reads nothing over it, so the call
   * site's read keeps one kind — a tree's viewport read is its own kind
   * (`useLive`), and a call site flips between reading and not as the view
   * changes (a live tree's modes, nesting on and off).
   */
  collection: LiveDataSource<TRow>["collection"] | null;
  plan: LiveFieldPlan<TRow> | null;
  fields: readonly FieldDef<TRow>[];
  state: ViewState;
  resolveOperatorSet: ResolveOperatorSet;
  resolveGrouping: (typeId: string, groupingId: string) => FieldGrouping;
  /** Local midnight — what a grouping plans against (`useGroupingClock`). */
  now: number;
  /** The view's collapsed group sections: a collapsed section reads nothing. */
  collapsedSections: ReadonlySet<string>;
  /**
   * What names this read among the lists of its place (the surface and its
   * view; stable across a reload): the key the sections it has read are kept
   * under (`sectionsRead`). `null`: remembered while mounted only (a read
   * that is never sectioned).
   */
  sectionsKeep: string | null;
  /**
   * A live tree's level read (`live-tree/`): `orderTail` is the column every
   * order ends in (the tree's rank — a sort orders siblings, the rank breaks
   * its ties), and `include: "ancestors"` also reads the loaded rows'
   * ancestors (`FlatSourceView.ancestors`).
   */
  tree?: { orderTail: string; include?: "ancestors" };
  /**
   * The view's headed fold (`FoldByHeadRule`, the list): while no search is
   * typed (the debounced query this read runs) the read asks for the rows
   * with no `by` value plus the heads (`foldsHeads`), and each value's own
   * rows are read when its fold row opens (`FlatSourceView.foldMembers`).
   */
  foldHead?: { by: string; head: string };
  /**
   * Where a typed search runs (`SearchScope`): `everywhere` drops the view's
   * filter and fold for the source's `searchEverywhere` (a source declaring
   * none always searches in the view).
   */
  searchScope: SearchScope;
}): SourceView<TRow> | null {
  const {
    source,
    collection: surfaceCollection,
    plan,
    fields,
    state,
    resolveOperatorSet,
    resolveGrouping,
    now,
    collapsedSections,
    sectionsKeep,
    tree,
    foldHead,
    searchScope,
  } = args;
  const orderTail = tree?.orderTail;
  const include = tree?.include;
  const deferredComplete = useDeferredLoadComplete();
  const query = useDebounced(state.query, SEARCH_DEBOUNCE_MS);

  // The view's filter, lowered over FIELD ids (relative dates against the day
  // clock), before its rename onto columns.
  const lowered = useViewFilter({
    group: plan ? state.filter : null,
    fields: plan?.filterFields ?? NO_FIELDS,
    resolveOperatorSet,
    filterable: plan?.filterable ?? NO_FILTERABLE,
  });

  const lowering = useMemo(():
    | { kind: "none" }
    | { kind: "pending" }
    | { kind: "error"; error: Error }
    | {
        kind: "ok";
        where: Filter | undefined;
        /** The read asks a headed fold's clause (`SourceViewBase.foldsHeads`). */
        foldsHeads: boolean;
        /** A headed fold's members read: the view's where for one value. */
        foldMembers: {
          by: string;
          where: (value: string) => Filter;
        } | null;
        /** The query minus search — a change of it starts the read over. */
        resetKey: string;
        /** What the view narrows its source by (`DataViewLiveRead.viewWhere`). */
        viewWhere: Filter | undefined;
        orderBy: LiveOrderBy<string>;
        /** The contributed-column handles the query names — the codec validates against them. */
        columns: readonly LiveColumnsDeclaration[];
        /** The same for the groups read of a sectioned view. */
        groupsColumns: readonly LiveColumnsDeclaration[];
        /** The collection's filterable columns plus the contributed ones named. */
        declared: Filterable;
        grouped: LoweredGrouping<TRow>;
        /**
         * What a total is read over — the source's scope and the view's
         * filter, with the column sets it names — when a COUNT can read it:
         * `null` under a search (a count per keystroke) or a filter naming a
         * contributed column (a count, like a `GROUP BY`, reads the
         * collection's own and exposed columns only).
         */
        totalWhere: {
          where: Filter | undefined;
          columns: readonly LiveColumnsDeclaration[];
        } | null;
      } => {
    if (!source || !plan) return { kind: "none" };
    // The scope's value is not known yet: read nothing, show the loading state.
    if (source.scope.kind === "awaiting") return { kind: "pending" };
    const collection = source.collection;
    // The collection's own filterable columns, and every contributed one the
    // offered fields bind to (by wire name).
    const declared: Filterable = {
      ...(collection.filterable as unknown as Filterable),
      ...Object.assign(
        {},
        ...[...plan.handles.values()].map((h) => h.wireFilterable),
      ),
    };
    const unavailable = (error: Error) =>
      deferredComplete
        ? { kind: "error" as const, error }
        : { kind: "pending" as const };

    // Sort: each rule's column; a rule on no sortable column is unavailable.
    const sortable = new Set(plan.sortFields.map((f) => f.id));
    const missing = state.sort
      .filter((r) => !sortable.has(r.fieldId))
      .map((r) => r.fieldId);
    if (missing.length > 0) {
      return unavailable(new UnavailableSortRuleError(missing));
    }
    // The search, and whether it runs everywhere the source declares: then
    // the view's filter is not applied, so a rule of it that cannot run
    // refuses nothing.
    const search = lowerSearch(query, source.searchable, declared);
    const everywhere = searchEverywhereInEffect(
      source.searchEverywhere,
      searchScope,
      search,
    );
    if (everywhere === null && lowered.kind === "error") {
      return lowered.error instanceof UnavailableFilterRuleError
        ? unavailable(lowered.error)
        : { kind: "error", error: lowered.error };
    }
    const columnOf = (fieldId: string) => plan.columnOf.get(fieldId)!;
    let order: [string, LiveSortDirection][] =
      state.sort.length > 0
        ? state.sort.map((r) => [columnOf(r.fieldId), r.direction])
        : collection.window.window.defaultOrderBy.map(
            ([c, d]) => [c, d] as [string, LiveSortDirection],
          );
    // Group-by, as `liveGroupLowering` says: server sections over a
    // groupable column; over a column that only sorts, a one-bucket-per-value
    // grouping leads the order so its sections are contiguous in row order.
    let grouped: LoweredGrouping<TRow> = {
      kind: "rows",
      sectionOrder: "bucket",
    };
    const groupField = state.groupBy
      ? fields.find((f) => f.id === state.groupBy!.fieldId)
      : undefined;
    if (state.groupBy && groupField) {
      const grouping = resolveGrouping(
        groupField.type ?? "text",
        state.groupBy.groupingId,
      );
      const dir = groupDirection(state.sort, state.groupBy, {
        orderBy: collection.window.window.defaultOrderBy,
        column: columnOf(groupField.id),
      });
      const lowering = liveGroupLowering(plan, groupField, grouping);
      switch (lowering.kind) {
        case "sections": {
          const sort = state.groupBy.sort;
          grouped = {
            kind: "sections",
            column: lowering.column,
            field: groupField,
            grouping,
            direction: dir,
            ...(sort === undefined ? {} : { sort }),
            total:
              sort?.by === "total"
                ? (plan.groupColumns.get(sort.fieldId) ?? null)
                : null,
          };
          break;
        }
        case "prefix":
          // First, and read from the groups' end (the duplicate is dropped
          // below): every row of a section holds the one value.
          order = [[lowering.column, dir], ...order];
          grouped = { kind: "rows", sectionOrder: "appearance" };
          break;
        case "buckets":
        case "none":
          // `none` is never offered by the Group-by control; a saved one
          // (authored config) partitions what is loaded, as before.
          break;
        default:
          lowering satisfies never;
      }
    }
    // A tree level ends in its rank: siblings tie-break by it, and the
    // default order (which leads with it) is kept as it is.
    if (orderTail !== undefined) order = [...order, [orderTail, "asc"]];
    // A column named twice (the prepend, or two fields on one column): the
    // codec refuses a duplicate, and the second can never reorder anything.
    const seen = new Set<string>();
    order = order.filter(([c]) => !seen.has(c) && seen.add(c) !== undefined);

    const renamed =
      everywhere !== null || lowered.kind !== "ok"
        ? undefined
        : lowered.filter === undefined
          ? undefined
          : renameColumns(lowered.filter, columnOf);
    const scope =
      source.scope.kind === "where" ? source.scope.filter : undefined;
    // A headed fold: the rows holding no value, and one head per value.
    const foldColumns =
      foldHead === undefined
        ? null
        : { by: columnOf(foldHead.by), head: columnOf(foldHead.head) };
    if (
      foldColumns !== null &&
      (foldColumns.by === undefined || foldColumns.head === undefined)
    ) {
      throw new Error(
        `[data-view] fold.head: "${foldHead!.by}" / "${foldHead!.head}" is no column of this live source`,
      );
    }
    // Searching everywhere drops the view's filter and fold (`search-scope.ts`).
    const { unfolded, base, parts, fold } = liveWhereParts({
      scope,
      view: renamed,
      fold: foldColumns,
      search,
      everywhere,
    });
    let where: Filter | undefined;
    try {
      where =
        parts.length === 0
          ? undefined
          : canonicalizeFilter(and(...parts), declared);
      // A fold's own rows: the view's rows of one value (`by = value`).
      const foldMembers =
        fold === null
          ? null
          : {
              by: fold.by,
              where: (value: string): Filter => {
                const members = canonicalizeFilter(
                  and(...unfolded, clause(fold.by, "eq", value)),
                  declared,
                );
                if (members === undefined) {
                  throw new Error(
                    `[data-view] the fold members filter on "${fold.by}" canonicalized to no filter`,
                  );
                }
                return members;
              },
            };
      // What the view narrows by — the read's `where` without the source's
      // scope and a headed fold's clause (`DataViewLiveRead`).
      const narrowing = [
        everywhere === null ? renamed : (everywhere.where ?? undefined),
        search,
      ].filter((f): f is Filter => f !== undefined);
      const viewWhere =
        narrowing.length === 0
          ? undefined
          : canonicalizeFilter(and(...narrowing), declared);
      // The reset key's filter, without the search: canonicalized the same way.
      const resetWhere =
        base.length === 0
          ? undefined
          : canonicalizeFilter(and(...base), declared);
      // The contributors whose columns the query names (by wire name).
      const named = new Set([
        ...(where === undefined ? [] : filterColumns(where)),
        ...order.map(([c]) => c),
      ]);
      // A sectioned view's section reads name the grouped column too.
      if (grouped.kind === "sections") named.add(grouped.column.name);
      const columns = namedColumnSets(plan.handles, named).sets;
      // The groups read names the totalled column too — never the section
      // reads, which an order of the groups must not start over.
      const groupsColumns =
        grouped.kind === "sections" && grouped.total !== null
          ? namedColumnSets(plan.handles, [...named, grouped.total.name]).sets
          : columns;
      // What the query minus search names: what a total would read.
      const totalSets = namedColumnSets(
        plan.handles,
        resetWhere === undefined ? [] : filterColumns(resetWhere),
      );
      if (grouped.kind === "sections" && where !== undefined) {
        // A `GROUP BY` counts over the collection's own and exposed columns
        // only — never a contributed one.
        const { contributed } = namedColumnSets(
          plan.handles,
          filterColumns(where),
        );
        if (contributed.length > 0) {
          return {
            kind: "error",
            error: new UngroupableFilterError(grouped.column.name, contributed),
          };
        }
      }
      return {
        kind: "ok",
        where,
        viewWhere,
        foldsHeads: fold !== null,
        foldMembers,
        orderBy: order,
        columns,
        groupsColumns,
        declared,
        grouped,
        totalWhere:
          search === undefined && totalSets.contributed.length === 0
            ? { where: resetWhere, columns: totalSets.sets }
            : null,
        resetKey: JSON.stringify({
          where: resetWhere ?? null,
          order,
          group:
            grouped.kind === "sections" ? grouped.column.name : grouped.kind,
        }),
      };
    } catch (err) {
      if (!(err instanceof FilterError)) throw err;
      return { kind: "error", error: err };
    }
  }, [
    source,
    plan,
    fields,
    state.sort,
    state.groupBy,
    lowered,
    query,
    searchScope,
    deferredComplete,
    resolveGrouping,
    orderTail,
    foldHead,
  ]);

  // What the view reads (`useDataViewLiveRead`), on every view it answers.
  const read = useMemo(() => liveReadOf(lowering), [lowering]);

  const pagesQuery = useMemo(
    () =>
      lowering.kind === "ok" && lowering.grouped.kind === "rows"
        ? {
            ...(lowering.where !== undefined ? { where: lowering.where } : {}),
            ...(lowering.orderBy !== undefined
              ? { orderBy: lowering.orderBy }
              : {}),
            ...(lowering.columns.length > 0
              ? { columns: lowering.columns }
              : {}),
            // A tree's hits read (`live-tree/`): the collection is erased
            // here, so the include rides untyped — `useLive` dispatches on it.
            ...(include !== undefined ? { include } : {}),
          }
        : null,
    [lowering, include],
  );
  if (source !== undefined && source.collection !== surfaceCollection) {
    throw new Error(
      "useLiveSource: the source reads another collection than the surface's",
    );
  }
  const { pages, paging: pagesPaging } = useLivePagesPaging(
    // No source, or a sectioned view (each section reads its own): a
    // detached read — a `null` query, which reads nothing over the surface's
    // collection.
    surfaceCollection,
    pagesQuery,
    lowering.kind === "ok" ? { resetKey: lowering.resetKey } : undefined,
  );
  const sectionedLowering = useMemo(
    (): SectionedLowering<TRow> | null =>
      lowering.kind === "ok" && lowering.grouped.kind === "sections"
        ? { ...lowering, grouped: lowering.grouped }
        : null,
    [lowering],
  );
  const sectioned = useSectionedReads<TRow>({
    source,
    lowering: sectionedLowering,
    now,
    collapsedSections,
    keep: sectionsKeep,
    read,
  });

  // The total, when cheap: a collection declared `count: true`, read over the
  // source's scope and the view's filter — under a search it is not read, and
  // the counts stay lower bounds. A sectioned view reads one only while some
  // of its groups are not loaded: once all are, their counts sum to it.
  const counted =
    source && source.collection.count !== null
      ? // Its query is the lowered one, in the filter language (an open
        // vocabulary, checked by the codec).
        (source.collection as unknown as LiveCountedCollection<
          TRow,
          Filterable,
          string
        >)
      : null;
  const totalWhere =
    counted !== null &&
    lowering.kind === "ok" &&
    (lowering.grouped.kind === "rows" ||
      (sectioned !== null &&
        !sectioned.loading &&
        !sectioned.groupsPaging.complete))
      ? lowering.totalWhere
      : null;
  const total = useLive(
    counted,
    totalWhere === null
      ? null
      : {
          count: true,
          ...(totalWhere.where !== undefined
            ? { where: totalWhere.where }
            : {}),
          ...(totalWhere.columns.length > 0
            ? { columns: totalWhere.columns }
            : {}),
        },
  );
  // Not known yet, or failed with nothing seen: no total — the counts stay
  // lower bounds, which are still true (the failure is the read's to report).
  const totalCount = foldResource(total, {
    ready: (n) => n,
    loading: () => null,
    error: (_error, stale) => stale ?? null,
  });

  const settled =
    pages.status === "loading" || pages.status === "error" ? null : pages;
  const rows = (settled?.rows ?? NO_ROWS) as readonly TRow[];
  // The ready arm's `ancestors` when the read included them (erased above).
  const withAncestors = settled as {
    ancestors?: readonly unknown[];
    ancestorsPending?: boolean;
  } | null;
  const ancestors = (withAncestors?.ancestors ?? NO_ROWS) as readonly TRow[];
  const ancestorsPending = withAncestors?.ancestorsPending ?? false;
  const paging = useMemo(
    () =>
      pagesPaging === null
        ? NOT_PAGING
        : {
            ...pagesPaging,
            total: totalCount === null ? null : { count: totalCount },
            ...(pagesQuery?.where === undefined
              ? {}
              : { where: pagesQuery.where }),
          },
    [pagesPaging, totalCount, pagesQuery],
  );

  // The answer keeps its identity while what it says does not change: a view
  // memoizes on it, and a fresh object every render would re-derive (and
  // re-report) everything downstream on every render of the host.
  const loweringError = lowering.kind === "error" ? lowering.error : null;
  const errorView = useMemo(
    (): FlatSourceView<TRow> | null =>
      loweringError === null
        ? null
        : {
            kind: "flat",
            rows: NO_ROWS as readonly TRow[],
            ancestors: NO_ROWS as readonly TRow[],
            ancestorsPending: false,
            loading: false,
            error: loweringError,
            readError: null,
            waiting: null,
            read,
            paging: NOT_PAGING as DataViewPaging<TRow>,
            sectionOrder: "bucket",
            foldsHeads: false,
            foldMembers: null,
            readOrder: null,
          },
    [loweringError, read],
  );
  const loading = lowering.kind !== "ok" || pages.status === "loading";
  const foldsHeads = lowering.kind === "ok" && lowering.foldsHeads;
  const readError = pages.status === "error" ? pages : null;
  const waiting = pages.status === "loading" ? (pages.waiting ?? null) : null;
  const sectionOrder =
    lowering.kind === "ok" && lowering.grouped.kind === "rows"
      ? lowering.grouped.sectionOrder
      : "bucket";
  const loweredMembers =
    lowering.kind === "ok" && lowering.grouped.kind === "rows"
      ? lowering.foldMembers
      : null;
  const orderBy = lowering.kind === "ok" ? lowering.orderBy : undefined;
  const columns = lowering.kind === "ok" ? lowering.columns : undefined;
  const foldMembers = useMemo(
    (): DataViewFoldMembersSource | null =>
      loweredMembers === null || surfaceCollection === null
        ? null
        : {
            collection:
              surfaceCollection as DataViewFoldMembersSource["collection"],
            query: (value: string) => ({
              where: loweredMembers.where(value),
              ...(orderBy !== undefined ? { orderBy } : {}),
              ...(columns !== undefined && columns.length > 0
                ? { columns }
                : {}),
            }),
          },
    [loweredMembers, surfaceCollection, orderBy, columns],
  );
  const idColumn = source?.collection.id as string | undefined;
  const readOrder = useMemo(
    () =>
      orderBy === undefined || idColumn === undefined
        ? null
        : (readOrderComparator(orderBy, idColumn) as (
            a: TRow,
            b: TRow,
          ) => number),
    [orderBy, idColumn],
  );
  const flatView = useMemo(
    (): FlatSourceView<TRow> => ({
      kind: "flat",
      rows,
      ancestors,
      ancestorsPending,
      loading,
      error: null,
      readError,
      waiting,
      read,
      paging: paging as DataViewPaging<TRow>,
      sectionOrder,
      foldsHeads,
      foldMembers,
      readOrder,
    }),
    [
      read,
      foldsHeads,
      foldMembers,
      readOrder,
      rows,
      ancestors,
      ancestorsPending,
      loading,
      readError,
      waiting,
      paging,
      sectionOrder,
    ],
  );

  const sectionedView = useMemo(
    () =>
      sectioned === null || totalWhere === null
        ? sectioned
        : { ...sectioned, rowsTotal: totalCount },
    [sectioned, totalWhere, totalCount],
  );

  if (!source) return null;
  if (errorView !== null) return errorView;
  if (sectionedView !== null) return sectionedView;
  return flatView;
}

/** The read a lowering stands for (`DataViewLiveRead`). */
function liveReadOf(
  lowering:
    | { kind: "none" }
    | { kind: "pending" }
    | { kind: "error"; error: Error }
    | {
        kind: "ok";
        viewWhere: Filter | undefined;
        orderBy: LiveOrderBy<string>;
      },
): DataViewLiveRead {
  switch (lowering.kind) {
    case "none":
      return { kind: "none" };
    case "pending":
      return { kind: "loading" };
    case "error":
      return { kind: "error", error: lowering.error };
    case "ok":
      return {
        kind: "ready",
        viewWhere: lowering.viewWhere,
        orderBy: lowering.orderBy,
      };
  }
}

/** How the view's group-by lowered. */
type LoweredGrouping<TRow> =
  | { kind: "rows"; sectionOrder: "bucket" | "appearance" }
  | SectionsGrouping<TRow>;

interface SectionsGrouping<TRow> {
  kind: "sections";
  column: LiveGroupColumn;
  field: FieldDef<TRow>;
  grouping: FieldGrouping;
  /** Which end the sections read their own order from (`groupDirection`). */
  direction: "asc" | "desc";
  /** The chosen order of the groups (`GroupByRule.sort`), when there is one. */
  sort?: GroupSort;
  /** The column an order by total sums, else `null`. */
  total: LiveGroupColumn | null;
}

/** The lowering a sectioned view reads with. */
interface SectionedLowering<TRow> {
  where: Filter | undefined;
  orderBy: LiveOrderBy<string> | undefined;
  columns: readonly LiveColumnsDeclaration[];
  groupsColumns: readonly LiveColumnsDeclaration[];
  declared: Filterable;
  resetKey: string;
  grouped: SectionsGrouping<TRow>;
  /** The reads ask a headed fold's clause (`SourceViewBase.foldsHeads`). */
  foldsHeads: boolean;
}

/**
 * The reads of a sectioned view, and its answer (`null` when the view is not
 * sectioned). The groups read and every open section's read are sibling
 * components (`readers`) reporting up here:
 *
 * - the groups read's latest ready answer is kept while a SEARCH-only change
 *   re-reads it (same `resetKey`), so typing never flashes the skeleton — and
 *   while another order of the groups does: `resetKey` does not say it, so the
 *   sections, their rows and their reads all stay, and only the groups are
 *   asked again and moved;
 * - a section is ACTIVE once its footer asked for its first page (it was
 *   expanded and came into view) and while it is not collapsed — the latch
 *   resets when the query does (`resetKey`). An inactive section reads
 *   nothing; its paging's `loadMore` is what activates it. The latch is kept
 *   view state of the place (`sectionsRead`), not this mount's: see there.
 */
function useSectionedReads<TRow>(args: {
  source: LiveDataSource<TRow> | undefined;
  lowering: SectionedLowering<TRow> | null;
  now: number;
  collapsedSections: ReadonlySet<string>;
  /** The key the sections read are kept under (`useLiveSource`'s `sectionsKeep`). */
  keep: string | null;
  /** What the view reads (`SourceViewBase.read`). */
  read: DataViewLiveRead;
}): SectionedSourceView<TRow> | null {
  const { source, lowering, now, collapsedSections, keep, read } = args;
  const foldsHeads = lowering?.foldsHeads ?? false;
  const format = useDateFormatter();
  const resetKey = lowering?.resetKey ?? null;
  // Groups in the order of options still being read: nothing is asked until
  // that order is known — one asked before would be drawn, and then jump.
  const groupedField = lowering?.grouped.field;
  const optionsPending =
    groupedField?.optionOrder === "manual" &&
    groupedField.options === undefined &&
    groupedField.optionsResult?.status === "loading";
  const ask = useMemo(
    () =>
      lowering === null || optionsPending
        ? null
        : groupsAsk({
            grouping: lowering.grouped.grouping,
            field: lowering.grouped.field as FieldDef<unknown>,
            direction: lowering.grouped.direction,
            facet:
              source?.facets.includes(lowering.grouped.column.name) ?? false,
            sort: lowering.grouped.sort,
            totalColumn: lowering.grouped.total?.name ?? null,
          }),
    [lowering, source, optionsPending],
  );
  // What the groups read is OF — the column and the whole `where`, search
  // included —, the query (minus search) it belongs to, and the order it was
  // asked for and is put in: an answer is drawn in ITS order, never in one it
  // cannot say (a total it did not read). A report under another key is a
  // previous read's.
  const groupsKey =
    lowering === null || ask === null
      ? null
      : JSON.stringify([
          lowering.grouped.column.name,
          lowering.where ?? null,
          lowering.resetKey,
          ask.ordering,
          ask.arrange,
        ] satisfies GroupsKey);

  const [groups, setGroups] = useState<{
    key: string | null;
    result: GroupsResult | null;
    /** The last ready answer, the query (minus search) it answered, and the order it is put in (`GroupsAsk.arrange`). */
    lastReady: {
      resetKey: string;
      arrange: GroupSort | null;
      result: GroupsReady;
      /** Nothing was left to load: every group was there, or as many as a list shows. */
      whole: boolean;
    } | null;
    /** The failure is a next page's (it was growing), not the groups' already drawn. */
    growthFailed: boolean;
  }>({ key: null, result: null, lastReady: null, growthFailed: false });
  const onGroups = useCallback(
    (key: string, result: GroupsResult) =>
      setGroups((prev) => {
        const [, , reset, , arrange] = JSON.parse(key) as GroupsKey;
        return {
          key,
          result,
          lastReady:
            result.status === "ready"
              ? {
                  resetKey: reset,
                  arrange,
                  result,
                  whole: !result.canGrow && !result.growing,
                }
              : prev.lastReady,
          growthFailed:
            result.status === "error" &&
            prev.key === key &&
            (prev.growthFailed ||
              (prev.result?.status === "ready" && prev.result.growing)),
        };
      }),
    [],
  );

  // Which sections asked to be read, under which query (`sectionsRead`).
  const queryHash = resetKey === null ? null : hash53(resetKey);
  const [activated, setActivated] = useKept(sectionsRead, NONE_READ, {
    key: keep,
  });
  const activate = useCallback(
    (key: string) =>
      setActivated((prev) => {
        if (prev.query !== queryHash) return { query: queryHash, keys: [key] };
        if (prev.keys.includes(key)) return prev;
        return { ...prev, keys: [...prev.keys, key] };
      }),
    [queryHash, setActivated],
  );
  const latched = useMemo(
    (): ReadonlySet<string> =>
      activated.query === queryHash && queryHash !== null
        ? new Set(activated.keys)
        : NO_KEYS,
    [activated, queryHash],
  );
  // How far each section had grown, under this query (`sectionsRead`).
  const grownRows: Readonly<Record<string, number>> =
    activated.query === queryHash && queryHash !== null
      ? (activated.rows ?? NO_GROWTH)
      : NO_GROWTH;
  // How many groups were loaded, under this query (`sectionsRead`).
  const keptGroups =
    activated.query === queryHash && queryHash !== null
      ? (activated.groups ?? 0)
      : 0;

  const [reports, setReports] = useState<
    ReadonlyMap<string, { resetKey: string; report: SectionReport<unknown> }>
  >(() => new Map());
  const onSection = useCallback(
    (sectionKey: string, reset: string, report: SectionReport<unknown>) =>
      setReports((prev) => {
        const held = prev.get(sectionKey);
        if (held?.resetKey === reset && held.report === report) return prev;
        const next = new Map(prev);
        next.set(sectionKey, { resetKey: reset, report });
        return next;
      }),
    [],
  );

  // Keep how far each section's read has grown (`sectionsRead`): past its
  // first page only, so a list nobody paged keeps nothing.
  const firstPage = source?.collection.window.window.defaultLimit ?? null;
  useEffect(() => {
    if (queryHash === null || resetKey === null || firstPage === null) return;
    setActivated((prev) => {
      if (prev.query !== queryHash) return prev;
      let rows = prev.rows;
      for (const [key, held] of reports) {
        if (held.resetKey !== resetKey || held.report.grown === null) continue;
        if (!prev.keys.includes(key)) continue;
        const grown = held.report.grown;
        const kept = rows?.[key];
        if (grown > firstPage ? kept === grown : kept === undefined) continue;
        const next = { ...rows };
        if (grown > firstPage) next[key] = grown;
        else delete next[key];
        rows = next;
      }
      return rows === prev.rows ? prev : { ...prev, rows };
    });
  }, [reports, resetKey, queryHash, firstPage, setActivated]);

  // The groups this render shows: the current read's answer once it has one
  // (a failure included), else — while a search-only change re-reads them —
  // the last ready answer to this query.
  const current = groups.key === groupsKey ? groups.result : null;
  const lastReady =
    groups.lastReady !== null && groups.lastReady.resetKey === resetKey
      ? groups.lastReady
      : null;
  const showsCurrent =
    lastReady === null || (current !== null && current.status !== "loading");
  const shown: GroupsResult | null = showsCurrent ? current : lastReady.result;
  const arrange = showsCurrent ? (ask?.arrange ?? null) : lastReady.arrange;
  // A read that failed over groups it had already answered (a next page, a
  // refresh) keeps them drawn: the failure is said beside them (`groupsPaging`).
  const shownGroups =
    shown?.status === "ready"
      ? shown.data
      : shown?.status === "error"
        ? (shown.stale ?? null)
        : null;

  const maxGroups = source?.collection.groups.groups.maxLimit ?? 0;
  const growthFailed = groups.growthFailed;
  // Of the groups drawn: a failed read keeps those of the last answer.
  const groupsWhole =
    shown?.status === "ready"
      ? !shown.canGrow && !shown.growing
      : (lastReady?.whole ?? false);

  // Keep how many groups were loaded (`sectionsRead`), in whole pages, past
  // the first — never fewer than before: a group leaving is no reason to ask
  // for a shorter list.
  const loadedGroups = shownGroups?.length ?? 0;
  const firstGroups = ask?.first ?? null;
  useEffect(() => {
    if (queryHash === null || firstGroups === null) return;
    if (loadedGroups <= firstGroups) return;
    const pages = Math.ceil(loadedGroups / GROUPS_PAGE) * GROUPS_PAGE;
    setActivated((prev) => {
      if (prev.query !== queryHash)
        return { query: queryHash, keys: [], groups: pages };
      return (prev.groups ?? 0) >= pages ? prev : { ...prev, groups: pages };
    });
  }, [loadedGroups, firstGroups, queryHash, setActivated]);

  const declared = useMemo(() => {
    if (lowering === null || shownGroups === null) return null;
    return serverSections(shownGroups, {
      field: lowering.grouped.field as FieldDef<unknown>,
      grouping: lowering.grouped.grouping,
      column: lowering.grouped.column,
      now,
      format,
      direction: lowering.grouped.direction,
      arrange,
      whole: groupsWhole,
    });
  }, [lowering, arrange, groupsWhole, shownGroups, now, format]);

  // Each declared section's query (stable per section while the query is).
  const queries = useMemo(() => {
    const out = new Map<string, SectionQuery>();
    if (lowering === null || declared === null) return out;
    for (const section of declared) {
      out.set(section.key, {
        where: sectionWhere(
          lowering.where,
          lowering.grouped.column.name,
          section.value,
          lowering.declared,
        ),
        orderBy: lowering.orderBy,
        columns: lowering.columns,
      });
    }
    return out;
  }, [lowering, declared]);

  const active = useMemo(
    () =>
      new Set(
        [...latched].filter(
          (key) => queries.has(key) && !collapsedSections.has(key),
        ),
      ),
    [latched, queries, collapsedSections],
  );

  const sections = useMemo((): DataViewDeclaredSection<TRow>[] => {
    if (declared === null) return [];
    return declared.map((section) => {
      const isActive = active.has(section.key);
      const held = isActive ? reports.get(section.key) : undefined;
      const report =
        held !== undefined && held.resetKey === resetKey ? held.report : null;
      return {
        key: section.key,
        label: section.label,
        ...(section.identity === undefined
          ? {}
          : { identity: section.identity }),
        count: section.count,
        rows: (report?.rows ?? NO_ROWS) as readonly TRow[],
        paging: (!isActive
          ? unreadPaging(() => activate(section.key))
          : report === null || report.paging === "loading"
            ? // Its first page on its way (or its read not reported yet).
              // A section that had grown holds all the room it had.
              sectionLoadingPaging(
                section.key,
                Math.max(
                  sectionFirstPageRows(
                    source as LiveDataSource<unknown>,
                    section.count,
                  ),
                  Math.min(section.count, grownRows[section.key] ?? 0),
                ),
              )
            : report.paging) as DataViewPaging<TRow>,
      };
    });
  }, [declared, active, reports, resetKey, activate, source, grownRows]);

  const rows = useMemo(() => sections.flatMap((s) => s.rows), [sections]);
  const truncatedHint = groupsTruncatedHint(ask?.ordering ?? {});
  const groupsPaging = useMemo((): DataViewPaging<TRow> => {
    const paging = NOT_PAGING as DataViewPaging<TRow>;
    if (shown === null || shown.status === "loading") return paging;
    if (shown.status === "error") {
      const retry = () => void shown.refetch();
      return growthFailed
        ? { ...paging, stalled: { retry } }
        : {
            ...paging,
            notices: [
              {
                key: "dv-groups",
                afterRowId: null,
                error: shown.error,
                retry,
              },
            ],
          };
    }
    const full = shown.data.length >= maxGroups;
    const complete = groupsWhole && !full;
    // The last answer to another search, drawn until this one's lands: whole
    // or not as it was, but nothing to grow.
    if (shown !== current) return { ...paging, complete };
    return {
      ...paging,
      canGrow: shown.canGrow,
      growing: shown.growing,
      loadMore: () => shown.loadRows(GROUPS_PAGE),
      complete,
      truncated: full ? { hint: truncatedHint } : false,
    };
  }, [shown, current, growthFailed, groupsWhole, maxGroups, truncatedHint]);

  const loading = shown === null || shown.status === "loading";
  const readError =
    shown?.status === "error" && shown.stale === undefined ? shown : null;
  const waiting = shown?.status === "loading" ? (shown.waiting ?? null) : null;
  // The reads and the answer keep their identity while what they say does
  // not change (see `useLiveSource`).
  const readers = useMemo(
    () =>
      lowering === null ||
      source === undefined ||
      groupsKey === null ||
      ask === null ? null : (
        <>
          <GroupsRead
            source={source as LiveDataSource<unknown>}
            column={lowering.grouped.column.name}
            where={lowering.where}
            columns={lowering.groupsColumns}
            ordering={ask.ordering}
            limit={Math.min(maxGroups, Math.max(ask.first, keptGroups))}
            readKey={groupsKey}
            onResult={onGroups}
          />
          {[...active].map((key) => (
            <SectionRead
              key={key}
              source={source as LiveDataSource<unknown>}
              sectionKey={key}
              query={queries.get(key)!}
              resetKey={lowering.resetKey}
              reach={grownRows[key]}
              onResult={onSection}
            />
          ))}
        </>
      ),
    [
      lowering,
      source,
      groupsKey,
      ask,
      maxGroups,
      keptGroups,
      onGroups,
      active,
      queries,
      onSection,
      grownRows,
    ],
  );
  const view = useMemo(
    (): SectionedSourceView<TRow> => ({
      kind: "sectioned",
      rows,
      sections,
      groupsPaging,
      rowsTotal: null,
      readers,
      loading,
      error: null,
      readError,
      waiting,
      read,
      foldsHeads,
    }),
    [
      rows,
      sections,
      groupsPaging,
      readers,
      loading,
      readError,
      waiting,
      read,
      foldsHeads,
    ],
  );
  if (lowering === null || source === undefined) {
    return null;
  }
  return view;
}

type GroupsReady = Extract<GroupsResult, { status: "ready" }>;

/**
 * The sections of a sectioned view the reader has read (each one's footer
 * came into view once), and the query they were read under (`resetKey`,
 * hashed: a new query starts over). Kept view state of the place, like the
 * scroller's offset beside it — not this mount's memory: a section not read
 * yet takes no room, so which sections are read decides how tall the list is
 * above the reader, and an offset is only a place in the list it was saved
 * in. A list mounted again (a pane returned to, an unloaded tab shown again,
 * a reload) reads those sections from its first render, whatever is on
 * screen, so its kept offset is restored into the same list. When this was
 * the mount's, a restore could start before a section above it had been
 * sighted, and that section then stayed unread until scrolled up to
 * (task-1797769253-jhr2wi).
 *
 * `rows` is how far each read section had GROWN (`SectionReport.grown`, only
 * past its first page), for the same reason: a section mounted again at its
 * first page is shorter than the one the offset was saved over, so the same
 * offset showed rows further on (task-1797771756-5ceb38). Its read grows
 * back to it on mount (`SectionRead`'s `reach`), its room held meanwhile.
 *
 * `groups` is how many groups had been loaded (only past the first page), for
 * the same reason: a list mounted again asks for that many at once.
 */
const sectionsRead = defineKept({
  owner: "data-view.sections-read",
  tier: "view",
  schema: z.object({
    query: z.number().nullable(),
    keys: z.array(z.string()),
    rows: z.record(z.string(), z.number()).optional(),
    groups: z.number().optional(),
  }),
});
const NO_GROWTH: Readonly<Record<string, number>> = {};
const NONE_READ: {
  query: number | null;
  keys: string[];
  rows?: Record<string, number>;
  groups?: number;
} = {
  query: null,
  keys: [],
};

/**
 * A section not read yet: its footer's first sighting asks for a page, which
 * starts its read. `canGrow` keeps the sentinel up; nothing is loading.
 */
function unreadPaging(activate: () => void): DataViewPaging<unknown> {
  return {
    canGrow: true,
    growing: false,
    loadMore: activate,
    complete: false,
    stalled: null,
    truncated: false,
    notices: [],
    viewport: NO_VIEWPORT,
    placeholders: NO_PLACEHOLDERS,
  };
}

/** What a groups read is keyed by (JSON): see `groupsKey`. */
type GroupsKey = [
  column: string,
  where: Filter | null,
  resetKey: string,
  ordering: GroupsAsk["ordering"],
  arrange: GroupSort | null,
];

const NO_KEYS: ReadonlySet<string> = new Set();

/** A read with nothing settled yet: no page to ask for, and not complete. */
const NOT_PAGING: DataViewPaging<unknown> = {
  canGrow: false,
  growing: false,
  loadMore: () => {
    throw new Error("live-source: loadMore() before the read settled");
  },
  complete: false,
  stalled: null,
  truncated: false,
  notices: [],
  viewport: NO_VIEWPORT,
  placeholders: NO_PLACEHOLDERS,
};

const NO_FIELDS: FieldDef<never>[] = [];
const NO_FILTERABLE: Filterable = {};
const NO_ROWS: readonly unknown[] = [];
