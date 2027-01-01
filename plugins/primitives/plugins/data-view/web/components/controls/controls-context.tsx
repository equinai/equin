import { createContext, useContext, useMemo, type ReactNode } from "react";
import type {
  DataViewId,
  FieldDef,
  FieldGrouping,
  ViewState,
  PlacementSpec,
  SearchScope,
  SurfaceCustomColumns,
  ViewSlots,
} from "../../../core";
import type { ReadyViewModel } from "../../internal/use-data-view-model";
import type { FilterController } from "../../internal/use-filter-controller";
import type { GroupSortView } from "../../internal/group-sort";
import type { SortController } from "../../internal/use-sort-controller";

/**
 * The active view's whole-view expand-all, as the toolbar reads it: whether
 * every expandable row is open, and the one batched write that opens or folds
 * them all (into the view's expand map — the ONE home for tree collapse state).
 */
export interface DataViewExpandAll {
  allExpanded: boolean;
  setAll: (expanded: boolean) => void;
}

/**
 * Where the search runs, for a surface whose live source declares
 * `searchEverywhere`: this tab's scope for the active view, its one write,
 * and the words each side reads as — the source's label ("All mail") and the
 * active view's name ("In: Inbox").
 */
export interface DataViewSearchScope {
  scope: SearchScope;
  setScope: (scope: SearchScope) => void;
  everywhereLabel: string;
  viewName: string;
}

/**
 * Everything a toolbar control or a settings contribution needs, in ONE context.
 *
 * There is one context and not two (a "controls" one for the toolbar and a
 * "settings" one for the gear) because the settings menu is itself a control: it
 * is a `DataViewSlots.Control` contribution whose panel body happens to host
 * `DataViewSlots.Setting` contributions. Splitting them would mean deciding, per
 * new field, which of two contexts it belongs in — and every answer that got it
 * wrong would only show up as a missing value at the call site.
 *
 * Nothing here is derived: every field is computed once in `DataViewBodyInner`
 * and merely re-homed. In particular `filter` / `sort` are the SAME controller
 * objects the row pipeline reads, so a control's summary and what actually
 * filters can never come from two different computations.
 *
 * Provided around **the toolbar** (and the surface's `aside` / `asideEnd`)
 * — not around the view body. View children
 * have a deliberate contract (`DataViewRenderProps`), and an ambient back door to
 * `viewModel` would be a second, undocumented seam into the same state. Popovers
 * portal out of the DOM but stay React children, so the context still reaches
 * every panel opened from the toolbar.
 */
export interface DataViewControlsContextValue {
  storageKey: DataViewId;
  /**
   * How the surface's custom columns reach its rows — in memory, scoped to
   * its live source's collection, or `unscoped` with the reason its source
   * states (the Fields setting says it: the columns show and edit, but never
   * sort or filter that list).
   */
  customColumns: SurfaceCustomColumns;
  /** The merged field schema (incl. custom columns + field extensions). */
  fields: FieldDef<unknown>[];
  activeViewId: string;
  activeState: ViewState;
  viewModel: ReadyViewModel;
  /** Whether the active view supports group-by (false → group-by control hides). */
  activeSupportsGroupBy: boolean;
  /** The field whose value every group heading names (`headingFieldOf`), or
   *  `null` — what a `hideWhenGrouped` property is left out under. */
  headingField: string | null;
  /** Whether the active view draws fold lines (false → the fold setting hides). */
  activeSupportsFold: boolean;
  /** Whether the active view draws fold rows (`foldsBy`) — the fold setting
   *  then offers "One row per" a field. */
  activeFoldsBy: boolean;
  /** The surface's placement say (recipe / place / emphasis). */
  placement: PlacementSpec;
  /** The slots the active view draws (`DataViewContribution.slots`);
   *  `undefined` when it places no fields by slot. */
  activeSlots: ViewSlots | undefined;
  /**
   * Can the view be grouped by this field — its type buckets it
   * (`isGroupableField` over the `Grouping` slot) or a view of its source
   * groups by it (`ReadyViewModel.viewGroupFields`), AND at least one of its
   * groupings is {@link offersGrouping offered}? The group-by setting's
   * `isApplicable` is a pure function and cannot read a slot itself, so the
   * host resolves it once here.
   */
  groupableField: (field: FieldDef<unknown>) => boolean;
  /** Could the active view's group headings name this field's value whole, so
   *  its rows need not (`PropertyEntry.hideWhenGrouped`)? */
  headingCanName: (field: FieldDef<unknown>) => boolean;
  /**
   * Is this grouping of this field offered? Always in memory; under a live
   * source only a pair that lowers (`liveGroupLowering`: server sections, an
   * order prefix, or buckets over a sortable column) — a grouping that could
   * only partition what happens to be loaded is never offered.
   */
  offersGrouping: (
    field: FieldDef<unknown>,
    grouping: FieldGrouping,
  ) => boolean;
  /**
   * The orders the active view's groups can take and the one in effect
   * ("Sort groups"); `null` while ungrouped, and where there is nothing to
   * choose (a date's groups are chronological). Resolved by the host, which
   * reads and draws the groups by the same answer.
   */
  groupSort: GroupSortView | null;
  /** Whether the active view honors `ViewState.sort` (false → no Sort control). */
  activeSupportsSort: boolean;
  /** Whether the active view can render a flat rank-ordered, draggable body. */
  activeSupportsManualOrder: boolean;
  /** A manual drag order EXISTS for this view but a sort is shadowing it — the
   *  sort panel says so, since that is the last silent cause of "drag stopped
   *  working". */
  manualOrderOverridden: boolean;
  /** The live filter-tree controller (filter, setFilter, filterableFields,
   *  resolveOperatorSet, ruleCount). */
  filter: FilterController<unknown>;
  /** The live sort-rule controller (rules, sortableFields, ruleCount, add/remove/…). */
  sort: SortController<unknown>;
  /**
   * The surface's rows when they are all in memory and read — RAW (no search,
   * filter or sort applied), what `useFlatRows` and `useViewRowCounts` run
   * over. `null` under a live source (its rows are the server's, one window
   * at a time) and while the rows' read has not arrived or failed: not known,
   * never an empty list.
   */
  rows: readonly unknown[] | null;
  /**
   * Whether `rows` are all the surface's rows: `false` for a live source and
   * for in-memory rows the consumer pages (`DataViewProps.paging` — what is
   * held is a loaded prefix). A count that must be exact (a quick filter's
   * option counts) refuses a surface whose rows are not whole.
   */
  rowsWhole: boolean;
  /**
   * Some held rows are out of `rows` while a value the active view is laid
   * out by is read for them (`FieldDef.rowState`; the body draws them in its
   * pending tail). A count over `rows` then misses them: not known yet.
   */
  rowsPending: boolean;
  /**
   * The active view's expand-all capability, or `null` when it has none — it
   * draws no hierarchy, or no row it draws has children. Reported UP by the
   * view (`DataViewRenderProps.reportExpandAll`), since only the view knows
   * which rows it draws (its `rootId`, its filter scope); the host files the
   * report under the active instance, so a stale one never leaks across a
   * view switch. Read by the built-in expand-all control and the view
   * settings' Expand all / Collapse all rows — neither names a view type.
   */
  expandAll: DataViewExpandAll | null;
  /**
   * The `DataViewSlots.Setting` ids the surface promotes out of View settings
   * to toolbar controls of their own (`DataViewProps.promotedSettings`), in
   * the surface's order. Read by the toolbar's control list (one trigger
   * each) and by the settings panel (which then leaves them out).
   */
  promotedSettings: readonly string[];
  /**
   * Where the search runs (see {@link DataViewSearchScope}), or `null` when
   * the surface offers no choice — in memory, or a live source declaring no
   * `searchEverywhere`: the search runs in the view.
   */
  searchScope: DataViewSearchScope | null;
}

const DataViewControlsContext =
  createContext<DataViewControlsContextValue | null>(null);

/**
 * Takes the value FIELD BY FIELD rather than as one `value` object, and memoizes
 * it here. The host builds this inside a plain render function (the body's
 * surface, beside the `RowOrderReader`), which may hold no hooks — so this
 * component is the only place with somewhere to put the memo, and passing it a pre-built
 * object would hand every consumer a new identity on every render of the body.
 */
export function DataViewControlsProvider({
  children,
  storageKey,
  customColumns,
  fields,
  activeViewId,
  activeState,
  viewModel,
  activeSupportsGroupBy,
  headingField,
  activeSupportsFold,
  activeFoldsBy,
  placement,
  activeSlots,
  groupableField,
  headingCanName,
  offersGrouping,
  groupSort,
  activeSupportsSort,
  activeSupportsManualOrder,
  manualOrderOverridden,
  filter,
  sort,
  rows,
  rowsWhole,
  rowsPending,
  expandAll,
  promotedSettings,
  searchScope,
}: DataViewControlsContextValue & { children: ReactNode }): ReactNode {
  const value = useMemo<DataViewControlsContextValue>(
    () => ({
      storageKey,
      customColumns,
      fields,
      activeViewId,
      activeState,
      viewModel,
      activeSupportsGroupBy,
      headingField,
      activeSupportsFold,
      activeFoldsBy,
      placement,
      activeSlots,
      groupableField,
      headingCanName,
      offersGrouping,
      groupSort,
      activeSupportsSort,
      activeSupportsManualOrder,
      manualOrderOverridden,
      filter,
      sort,
      rows,
      rowsWhole,
      rowsPending,
      expandAll,
      promotedSettings,
      searchScope,
    }),
    [
      storageKey,
      customColumns,
      fields,
      activeViewId,
      activeState,
      viewModel,
      activeSupportsGroupBy,
      headingField,
      activeSupportsFold,
      activeFoldsBy,
      placement,
      activeSlots,
      groupableField,
      headingCanName,
      offersGrouping,
      groupSort,
      activeSupportsSort,
      activeSupportsManualOrder,
      manualOrderOverridden,
      filter,
      sort,
      rows,
      rowsWhole,
      rowsPending,
      expandAll,
      promotedSettings,
      searchScope,
    ],
  );
  return (
    <DataViewControlsContext value={value}>{children}</DataViewControlsContext>
  );
}

/** Read the DataView controls context. Throws outside a DataView toolbar. */
export function useDataViewControls(): DataViewControlsContextValue {
  const ctx = useContext(DataViewControlsContext);
  if (!ctx) {
    throw new Error(
      "useDataViewControls must be used within a DataView toolbar (a control " +
        "panel, or a DataViewSlots.Setting contribution inside one) or the " +
        "surface's `aside`",
    );
  }
  return ctx;
}
