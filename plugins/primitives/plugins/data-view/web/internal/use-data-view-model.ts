import { useCallback, useMemo, useState } from "react";
import type { VariantValue } from "@plugins/fields/plugins/variant/core";
import type { VariantEntry } from "@plugins/fields/plugins/variant/plugins/config/core";
import type { SavedSymbolName } from "@plugins/ui/plugins/icons/core";
import {
  useViewGetter,
  useViewModel,
} from "@plugins/primitives/plugins/data-view/plugins/view-core/web";
import type {
  AssertStableGetters,
  ResolvedViewInstance,
  ViewDrafts,
  ViewGetter,
} from "@plugins/primitives/plugins/data-view/plugins/view-core/web";
import { useToast } from "@plugins/shell/plugins/notifications/web";
import {
  usePaneViewParam,
  type PaneViewParam,
} from "@plugins/primitives/plugins/pane/web";
import type {
  ViewSourceChoice,
  ViewSourceEntry,
} from "@plugins/primitives/plugins/data-view/plugins/view-core/core";
import type { ExpandChange } from "@plugins/primitives/plugins/tree/core";
import type {
  DataViewLockedView,
  FilterGroup,
  FilterScope,
  FoldRule,
  GroupByRule,
  Nesting,
  PropertyEntry,
  SearchScope,
  SortRule,
  ViewState,
} from "../../core";
import type { DataViewContribution } from "../slots";
import { normalizeSortRules } from "./pinned-sort";
import { cyclePrimarySort } from "./sort-cycle";
import { isFoldLimit } from "../../core";
import { isFilterGroup } from "./filter-shape";
import { foldRuleOf } from "./fold-sections";
import { dataViewDescriptors } from "./descriptors";
import { IDENTITY_GROUPING } from "./identity-grouping";
import { useViewEphemeral } from "./use-view-ephemeral";
import { canonicalViewValue } from "./canonical-view";
import { keepLockedRules } from "./locked-rules";
import { schemaWrite, viewForSchema } from "./schema-scope";

/** Instance actions for the editable view-switcher (every DataView has these). */
export interface ViewActions {
  /** The named sources a view can move to (`ViewActionsCore.sources`). */
  sources: readonly ViewSourceChoice[];
  /** The type-switcher registry for ONE instance's settings popover — that
   *  instance's source ∩ the same gate a new view's type is picked through
   *  (see `ViewActionsCore.variantsFor`), stable per view. */
  variantsFor: ViewGetter<Map<string, VariantEntry>>;
  /** Add a view and make it active — no arguments: the default view
   *  (`ViewActionsCore.addView`). */
  addView: (type?: string, sourceId?: string) => void;
  /** Bind a view to another source (`ViewActionsCore.setViewSource`). */
  setViewSource: (id: string, sourceId: string) => void;
  renameView: (id: string, name: string) => void;
  setViewIcon: (id: string, icon: SavedSymbolName | null) => void;
  duplicateView: (id: string) => void;
  deleteView: (id: string) => void;
  reorderView: (id: string, toIndex: number) => void;
  updateView: (
    id: string,
    view: VariantValue,
    opts?: { merge?: boolean },
  ) => void;
}

/**
 * The SETTLED host contract — the model once the surface's authored views are
 * known. Everything downstream of the shell (`DataViewBody`, the controls
 * context) takes this, never the union below, so the loading arm cannot reach a
 * renderer that has no way to express it.
 */
export interface ReadyViewModel {
  instances: ResolvedViewInstance<DataViewContribution>[];
  activeId: string;
  setActiveView: (id: string) => void;
  /** THIS view's state — the same object until one of its inputs changes. */
  stateFor: ViewGetter<ViewState>;
  setSort: (id: string, fieldId: string) => void;
  /** Replace the whole sort-rule list for THIS view. */
  setSortRules: (id: string, rules: SortRule[]) => void;
  /** Replace the Properties list for THIS view (null = the schema default). */
  setProperties: (id: string, entries: PropertyEntry[] | null) => void;
  /**
   * Write THIS view's filter. Its locked rules stay whatever the edit
   * (`keepLockedRules`); `dropLocked` names locked rules removed on purpose —
   * only the repair of rules that no longer resolve.
   */
  setFilter: (
    id: string,
    filter: FilterGroup | null,
    opts?: { dropLocked?: ReadonlySet<string> },
  ) => void;
  /** Set (or clear with `null`) THIS view's group-by rule (field + grouping). */
  setGroupBy: (id: string, rule: GroupByRule | null) => void;
  /** Set (or clear with `null`) THIS view's fold rule. An empty `keep` group
   *  drops the `keep` (a group that keeps everything folds nothing), and with
   *  no `limit` either the rule is cleared. */
  setFold: (id: string, fold: FoldRule | null) => void;
  /** Sets THIS view's query; a blank one puts its search scope back to `everywhere`. */
  setQuery: (id: string, q: string) => void;
  /**
   * Where THIS view's search runs (`SearchScope`, per browser tab) — read
   * only under a live source declaring `searchEverywhere`.
   */
  searchScopeFor: ViewGetter<SearchScope>;
  setSearchScope: (id: string, scope: SearchScope) => void;
  /** Apply a whole expand/collapse batch to THIS view (one localStorage write). */
  setExpanded: (id: string, changes: readonly ExpandChange[]) => void;
  /** Device-local collapsed group-by section keys for THIS view. */
  collapsedSectionsFor: ViewGetter<ReadonlySet<string>>;
  /** Collapse/expand a group-by section for THIS view (device-local). */
  setSectionCollapsed: (id: string, key: string, collapsed: boolean) => void;
  /** THIS view's presentation as a section of a sections surface. */
  sectionFor: ViewGetter<SectionPresentation>;
  /** Fold / unfold THIS view as a whole section (device-local). */
  setViewCollapsed: (id: string, collapsed: boolean) => void;
  /** Instance actions for the editable switcher (always present). */
  actions: ViewActions;
  /** Whether THIS view has unsaved edits (always `false` without drafts —
   *  `DataViewProps.viewEdits`). */
  dirtyFor: ViewGetter<boolean>;
  /** Whether THIS view's filter in effect is the one it was set up with
   *  (node ids aside; `ViewModelCore.presetViewFor`: the saved row under
   *  drafts, else the repo's committed row for a view it ships) — the filter
   *  its per-view `emptyState` words were written for, so not a narrowing.
   *  `null` while that is not known yet. */
  filterAsPresetFor: ViewGetter<boolean | null>;
  /** Put THIS view's filter back to the one it was set up with (none for a
   *  view set up without). Throws while that is not known
   *  (`filterAsPresetFor` → `null`). */
  resetFilter: (id: string) => void;
  /** Per source (`instance.source`), the fields its views group by — as
   *  declared, as saved, or as drawn now. The Group-by control offers them
   *  to that source's views whatever their type says, so a shipped grouping
   *  is marked, can be left, and picked again. Never across sources: a field
   *  id means another column there. */
  viewGroupFields: ReadonlyMap<string | undefined, ReadonlySet<string>>;
  /** The working-copy actions (save / discard / restore / save as new), or
   *  `null` when the surface does not draft its edits. */
  drafts: ViewDrafts | null;
  /** The surface's home view (`viewEdits.home`): first, never dragged,
   *  renamed or deleted. `null` when it names none. */
  homeViewId: string | null;
  /** The view whose name is being edited inline, if any — shared by every
   *  list of the views on the surface, so a host can start a rename (on a
   *  view it just created). */
  renamingId: string | null;
  setRenamingId: (id: string | null) => void;
}

/** How a surface's view edits behave — `DataViewProps.viewEdits`. */
export interface ViewEditsOptions {
  /** Edits to a view's filter / sort / grouping go to a per-tab working copy
   *  (`drafts`), saved or discarded explicitly. */
  drafts: boolean;
  /** The home view's id (see `ReadyViewModel.homeViewId`). */
  home?: string;
  /** The host's locked views (`DataViewViewEdits.locked`). */
  locked?: readonly DataViewLockedView[];
}

/**
 * Every value-returning member of `ReadyViewModel` — and of its `actions`, which
 * the first check cannot see inside — must be a `ViewGetter`: consumers memoise
 * on what a getter returns, so one minting a fresh object per call recomputes
 * them every render (and loops a render-phase `setState` keyed on identity —
 * React #301). A new `fooFor: (id) => Foo` fails here; mint it with
 * `useViewGetter`.
 */
export const gettersAreStable: AssertStableGetters<ReadyViewModel> = true;
export const actionsGettersAreStable: AssertStableGetters<ViewActions> = true;

/**
 * What `useDataViewModel` returns: either "the views are not known yet" or the
 * settled model. A UNION, not a `ready` flag beside the data, because the two
 * states are otherwise indistinguishable — an unknown surface and a surface
 * with no views both have zero instances, and the host that renders
 * "No views configured" for the second one has no way to notice it is looking
 * at the first. Narrowing is the enforcement: nothing downstream accepts the
 * loading arm, so a host must answer it before it can render anything.
 *
 * The not-ready arm carries `failure` when the config document FAILED to load
 * with nothing held — a state waiting will not fix, rendered with its Retry
 * rather than as a skeleton forever. `null` means still loading.
 */
export type ViewModel =
  | {
      ready: false;
      failure: { error: Error; refetch: () => Promise<void> } | null;
    }
  | (ReadyViewModel & { ready: true });

/**
 * Read the host-managed sort rules off a row's raw variant value, coercing every
 * persisted form into a `SortRule[]`. Migrate-on-read — NEVER destructive (the
 * config is re-serialized to the array shape only when the user edits sort):
 *   - new array shape → as-is, pinned rules partitioned to the front;
 *   - legacy single `{ fieldId, direction }` object → wrapped in `[obj]`;
 *   - null / absent → `[]`.
 */
function readSortRules(view: VariantValue | undefined): SortRule[] {
  const raw = view?.sort;
  if (Array.isArray(raw)) return normalizeSortRules(raw as SortRule[]);
  if (raw && typeof raw === "object") return [raw as SortRule];
  return [];
}
function readFilter(view: VariantValue | undefined): FilterGroup | null {
  return (view?.filter as FilterGroup | null | undefined) ?? null;
}
/** Whether two view values hold the same filter, node ids aside. */
function sameFilter(
  view: VariantValue | undefined,
  saved: VariantValue | undefined,
): boolean {
  if (view === saved) return true;
  const canon = (v: VariantValue | undefined) =>
    JSON.stringify(
      (
        canonicalViewValue({ type: "", filter: readFilter(v) }) as {
          filter: unknown;
        }
      ).filter,
    );
  return canon(view) === canon(saved);
}
/** `presetViewFor`'s not-known-yet, as a getter input. */
const PRESET_NOT_KNOWN = Symbol("preset-not-known");
function deriveFilterAsPreset(
  view: VariantValue | undefined,
  preset: VariantValue | undefined | typeof PRESET_NOT_KNOWN,
): boolean | null {
  return preset === PRESET_NOT_KNOWN ? null : sameFilter(view, preset);
}
/**
 * Read the per-view Properties list off a row's raw variant value. Only an
 * actual array is a configured list; everything else (absent / null) coerces to
 * `null` = unconfigured (the schema default). A saved `visibleFields` array is
 * rewritten to this key by the `visible-fields-to-properties` config migration.
 */
function readProperties(
  view: VariantValue | undefined,
): PropertyEntry[] | null {
  return Array.isArray(view?.properties)
    ? (view.properties as PropertyEntry[])
    : null;
}
/**
 * Read the host-managed group-by choice off a row's raw variant value, coercing
 * every persisted form into a `GroupByRule`. Migrate-on-read — NEVER destructive
 * (the config is re-serialized to the object shape only when the user edits
 * group-by):
 *   - new object shape → as-is, defaulting a missing `groupingId` to the
 *     built-in identity grouping (a hand-authored `{ "fieldId": "startsAt" }`
 *     is a legitimate config, not a broken one);
 *   - legacy bare `"<fieldId>"` string → `{ fieldId, groupingId: "value" }`,
 *     which IS what that string always meant (one section per distinct value);
 *   - null / absent / anything else → `undefined` (ungrouped).
 */
function readGroupBy(view: VariantValue | undefined): GroupByRule | undefined {
  const raw = view?.groupBy;
  if (typeof raw === "string") {
    return raw.length > 0
      ? { fieldId: raw, groupingId: IDENTITY_GROUPING.id }
      : undefined;
  }
  if (raw && typeof raw === "object") {
    const { fieldId, groupingId } = raw as Partial<GroupByRule>;
    if (typeof fieldId !== "string" || fieldId.length === 0) return undefined;
    return {
      fieldId,
      groupingId:
        typeof groupingId === "string" && groupingId.length > 0
          ? groupingId
          : IDENTITY_GROUPING.id,
      ...readGroupSort((raw as { sort?: unknown }).sort),
    };
  }
  return undefined;
}

/** The rule's `sort`, spread: a well-formed one, or nothing (own order). */
function readGroupSort(raw: unknown): Pick<GroupByRule, "sort"> {
  if (raw === null || typeof raw !== "object") return {};
  const { by, direction, fieldId } = raw as Record<string, unknown>;
  if (direction !== "asc" && direction !== "desc") return {};
  if (by === "field" || by === "label" || by === "count") {
    return { sort: { by, direction } };
  }
  return by === "total" && typeof fieldId === "string" && fieldId.length > 0
    ? { sort: { by, fieldId, direction } }
    : {};
}

/**
 * Read the host-managed fold rule off a row's raw variant value. A rule is an
 * object with a `keep` filter GROUP, a `limit` positive whole number, or both;
 * anything else (absent / null / a hand-authored bare rule / a `0` limit) reads
 * as "nothing folds", and a malformed half is dropped. The raw object is
 * returned as-is when both halves are valid, so its identity is the config's and
 * stays stable across renders.
 */
function readFold(view: VariantValue | undefined): FoldRule | undefined {
  const raw = view?.fold;
  if (!raw || typeof raw !== "object") return undefined;
  const { keep, limit, by, head } = raw as {
    keep?: unknown;
    limit?: unknown;
    by?: unknown;
    head?: unknown;
  };
  const validKeep =
    keep !== undefined && isFilterGroup(keep) ? keep : undefined;
  // A fold by a field its source folds: the field and its head field only.
  if (typeof by === "string" && by !== "" && typeof head === "string") {
    return head === "" ? { by } : { by, head };
  }
  // A fold by a field: a non-empty field id, with its `keep`; no `limit`.
  if (typeof by === "string" && by !== "") {
    if (validKeep === keep && limit === undefined) return raw as FoldRule;
    return validKeep ? { by, keep: validKeep } : { by };
  }
  const validLimit = isFoldLimit(limit) ? limit : undefined;
  if (validKeep === keep && validLimit === limit) {
    return validKeep || validLimit !== undefined
      ? (raw as FoldRule)
      : undefined;
  }
  if (validKeep) return { keep: validKeep, limit: validLimit };
  return validLimit !== undefined ? { limit: validLimit } : undefined;
}

/**
 * Read the authored filter scope off a row's raw variant value. Only the two
 * known spellings count; anything else (absent, a typo) is the default `rows`
 * scope, reported as `undefined` so the state stays terse.
 */
function readFilterScope(
  view: VariantValue | undefined,
): FilterScope | undefined {
  const raw = view?.filterScope;
  return raw === "roots" || raw === "rows" ? raw : undefined;
}

/**
 * Read the authored nesting off a row's raw variant value. Only the known
 * spellings count; anything else (absent, a typo) is the default `nested`,
 * reported as `undefined` so the state stays terse.
 */
function readNesting(view: VariantValue | undefined): Nesting | undefined {
  const raw = view?.nesting;
  return raw === "nested" || raw === "flat" || raw === "roots"
    ? raw
    : undefined;
}

/**
 * A view instance's presentation as a SECTION of a `{ kind: "sections" }`
 * surface — host-injected keys of the config row read like `groupBy`, plus the
 * device-local collapse. Meaningless (and unread) under any other chrome.
 */
export interface SectionPresentation {
  /** `view.hideWhenEmpty`: render nothing while the view has no rows. */
  hideWhenEmpty: boolean;
  /** `view.description`: what the section holds, for its header tooltip. */
  description: string | null;
  /** Device-local: whether the section is folded to its header. */
  collapsed: boolean;
}

function deriveViewState(
  view: VariantValue | undefined,
  expanded: Record<string, boolean>,
  query: string,
): ViewState {
  return {
    sort: readSortRules(view),
    filter: readFilter(view),
    properties: readProperties(view),
    groupBy: readGroupBy(view),
    fold: readFold(view),
    filterScope: readFilterScope(view),
    nesting: readNesting(view),
    query,
    expanded,
  };
}

function sameScope(scope: SearchScope): SearchScope {
  return scope;
}

function deriveSection(
  view: VariantValue | undefined,
  collapsed: boolean,
): SectionPresentation {
  return {
    hideWhenEmpty: view?.hideWhenEmpty === true,
    description:
      typeof view?.description === "string" && view.description.length > 0
        ? view.description
        : null,
    collapsed,
  };
}

/** The collapsed sections: the user's, and those collapsed by default that
 *  they have not opened. */
function deriveCollapsedSet(
  collapsed: readonly string[],
  opened: readonly string[],
  byDefault: readonly string[],
): ReadonlySet<string> {
  return new Set([
    ...collapsed,
    ...byDefault.filter((key) => !opened.includes(key)),
  ]);
}

const NONE: readonly string[] = [];

/**
 * data-view's host model. Wraps view-core's generic `useViewModel` and layers the
 * view-content semantics on top:
 *   - `stateFor` reads the host-managed `sort`/`filter`/… keys off the raw
 *     config row (`viewFor`), migrating legacy single-`sort` → `SortRule[]`, and
 *     is a `ViewGetter` — one object per view until its inputs change,
 *   - `setSort` cycles the PRIMARY rule (preserving secondary rules), `setSortRules`
 *     replaces the whole list, and `setFilter` writes the whole tree — all via
 *     `updateView(id, { sort/filter }, { merge: true })` so the engine preserves
 *     every other key,
 *   - `query`/`expanded` come from the device-local ephemeral store,
 *   - the result is repacked into the exact existing `ViewModel` shape so the
 *     `data-view.tsx` render logic is unchanged.
 *
 * `entries` is the ordered source-entry list. The single-source `<DataView>`
 * shell builds one implicit entry from its own props; `DataViewSwitcher` builds
 * one entry per contributed source (static metadata only — no `viewOptions`).
 * Pass a referentially-stable (memoized) array.
 *
 * `schemaKey` (`DataViewBaseProps.schemaKey`): the schema the surface's fields
 * are, when they depend on the record it is opened on. The view's field-bound
 * keys (sort, filter, grouping, fold, Properties) are then read and written
 * per key (`schema-scope.ts`); absent, they are the row's own, as before.
 */
export function useDataViewModel(
  storageKey: string,
  entries: ViewSourceEntry<DataViewContribution>[],
  defaultView: string | undefined,
  pinnedView?: string,
  edits?: ViewEditsOptions,
  rememberView?: boolean,
  boundViewParam?: PaneViewParam,
  schemaKey?: string,
  collapsedByDefault: readonly string[] = NONE,
): ViewModel {
  // The active view lives in the enclosing pane's URL, under this surface's
  // own key (`;view.<storageKey>`) — so any number of DataViews in one pane
  // bind side by side. A pinned host shows one named instance and is not part
  // of the surface's selection, so it binds nothing. A model built above the
  // pane (`DataViewViews`) is handed the index pane's binding instead.
  const paneViewParam = usePaneViewParam(storageKey);
  const activeViewUrl =
    pinnedView !== undefined ? null : (boundViewParam ?? paneViewParam);
  const core = useViewModel<DataViewContribution>(
    storageKey,
    dataViewDescriptors,
    entries,
    defaultView,
    pinnedView,
    {
      drafts: edits?.drafts === true,
      canonical: canonicalViewValue,
      activeViewUrl,
      ...(rememberView !== undefined ? { rememberView } : {}),
      ...(edits?.locked !== undefined ? { locked: edits.locked } : {}),
    },
  );
  const homeViewId = edits?.home ?? null;
  const [renamingId, setRenamingId] = useState<string | null>(null);
  const ephemeral = useViewEphemeral(storageKey);

  // The one write of a field-bound key (sort, filter, groupBy, fold,
  // properties). Without a schemaKey: merged over the row, as always. With
  // one: an override of that schema, applied to the latest row.
  const writeBound = useCallback(
    (id: string, patch: Record<string, unknown>) => {
      if (schemaKey === undefined) {
        core.updateView(id, patch as unknown as VariantValue, { merge: true });
      } else {
        core.updateView(id, schemaWrite(schemaKey, patch));
      }
    },
    [core, schemaKey],
  );

  const setSortRules = useCallback(
    (id: string, rules: SortRule[]) => {
      // An empty rule list is semantically "no sort" — omit the key rather than
      // persist `sort: []`, so the config row stays terse (mergeView drops
      // undefined keys). Normalized so pinned rules stay a prefix on disk.
      const next = normalizeSortRules(rules);
      writeBound(id, {
        sort: next.length ? next : undefined,
      });
    },
    [writeBound],
  );

  const setSort = useCallback(
    (id: string, fieldId: string) => {
      // Header shortcut: cycle the PRIMARY rule, preserving secondary rules.
      // Cycling can empty the rule list (primary desc + no secondary) — omit the
      // key in that case instead of persisting `sort: []`.
      const next = normalizeSortRules(
        cyclePrimarySort(
          readSortRules(viewForSchema(core.viewFor(id), schemaKey)),
          fieldId,
        ),
      );
      writeBound(id, {
        sort: next.length ? next : undefined,
      });
    },
    [core, schemaKey, writeBound],
  );

  const setProperties = useCallback(
    (id: string, entries: PropertyEntry[] | null) => {
      // A reset passes `null` (and an empty array is likewise "no explicit
      // list") — omit the key so the row falls back to the schema default.
      writeBound(id, {
          properties: entries && entries.length ? entries : undefined,
      });
    },
    [writeBound],
  );

  const setFilter = useCallback(
    (
      id: string,
      next: FilterGroup | null,
      opts?: { dropLocked?: ReadonlySet<string> },
    ) => {
      // The one write path of a view's filter: its locked rules stay, whatever
      // the edit (`keepLockedRules`).
      const filter = keepLockedRules(
        readFilter(viewForSchema(core.viewFor(id), schemaKey)),
        next,
        opts?.dropLocked,
      );
      // A null filter or an empty group is semantically "no filter" — omit the
      // key rather than persist `filter: null` / `filter: { children: [] }`.
      const isEmptyFilter =
        filter == null ||
        (isFilterGroup(filter) && filter.children.length === 0);
      writeBound(id, {
          filter: isEmptyFilter ? undefined : filter,
      });
    },
    [core, schemaKey, writeBound],
  );

  const setGroupBy = useCallback(
    (id: string, rule: GroupByRule | null) => {
      // "Ungrouped" omits the key rather than persisting `groupBy: null`
      // (mergeView drops undefined keys), exactly like an empty sort/filter.
      writeBound(id, {
        groupBy: rule ?? undefined,
      });
    },
    [writeBound],
  );

  const setFold = useCallback(
    (id: string, fold: FoldRule | null) => {
      // Clearing omits the key rather than persisting `fold: null`, exactly like
      // an empty filter/groupBy — and an empty `keep` group is no `keep`: the
      // rule keeps its `limit`, or is no fold at all without one.
      const next = fold
        ? (foldRuleOf(fold.keep, fold.limit) ?? undefined)
        : undefined;
      writeBound(id, { fold: next });
    },
    [writeBound],
  );

  // The getters read only STORED slots — the config row's raw `view` value and
  // the ephemeral store's per-view blob — which keep their identity until a
  // write to that view replaces them, so each derived value does too.
  const stateFor = useViewGetter(
    useCallback(
      (id: string) =>
        [
          viewForSchema(core.viewFor(id), schemaKey),
          ephemeral.expandedFor(id),
          ephemeral.queryFor(id),
        ] as const,
      [core, ephemeral, schemaKey],
    ),
    deriveViewState,
  );
  const presetViewFor = core.presetViewFor;
  const filterAsPresetFor = useViewGetter(
    useCallback(
      (id: string) =>
        [
          viewForSchema(core.viewFor(id), schemaKey),
          presetViewFor === null
            ? PRESET_NOT_KNOWN
            : viewForSchema(presetViewFor(id), schemaKey),
        ] as const,
      [core, presetViewFor, schemaKey],
    ),
    deriveFilterAsPreset,
  );
  const viewGroupFields = useMemo(() => {
    const bySource = new Map<string | undefined, Set<string>>();
    for (const { instance } of core.instances) {
      const ids = bySource.get(instance.source) ?? new Set<string>();
      bySource.set(instance.source, ids);
      for (const view of [
        presetViewFor?.(instance.id),
        core.savedViewFor(instance.id),
        core.viewFor(instance.id),
      ]) {
        const rule = readGroupBy(viewForSchema(view, schemaKey));
        if (rule !== undefined) ids.add(rule.fieldId);
      }
    }
    return bySource;
  }, [core, presetViewFor, schemaKey]);
  const resetFilter = useCallback(
    (id: string) => {
      if (presetViewFor === null) {
        throw new Error(
          `DataView(${storageKey}): resetFilter("${id}") before the view's preset is known`,
        );
      }
      setFilter(id, readFilter(viewForSchema(presetViewFor(id), schemaKey)));
    },
    [presetViewFor, setFilter, storageKey, schemaKey],
  );
  const searchScopeFor = useViewGetter(
    useCallback(
      (id: string) => [ephemeral.searchScopeFor(id)] as const,
      [ephemeral],
    ),
    sameScope,
  );
  const sectionFor = useViewGetter(
    useCallback(
      (id: string) =>
        [core.viewFor(id), ephemeral.localFor(id).collapsed] as const,
      [core, ephemeral],
    ),
    deriveSection,
  );
  const collapsedSectionsFor = useViewGetter(
    useCallback(
      (id: string) => {
        const { collapsedSections, openedSections } = ephemeral.localFor(id);
        return [collapsedSections, openedSections, collapsedByDefault] as const;
      },
      [ephemeral, collapsedByDefault],
    ),
    deriveCollapsedSet,
  );

  // The home view stays first and keeps its name: renaming or deleting it is a
  // caller bug (no list offers it), and a drop above it lands just below it.
  const actions = useMemo<ViewActions>(() => {
    const assertNotHome = (id: string, what: string) => {
      if (id === homeViewId) {
        throw new Error(
          `DataView(${storageKey}): the home view "${id}" cannot be ${what}`,
        );
      }
    };
    return {
      sources: core.actions.sources,
      variantsFor: core.actions.variantsFor,
      addView: core.actions.addView,
      setViewSource: core.actions.setViewSource,
      renameView: (id, name) => {
        assertNotHome(id, "renamed");
        core.actions.renameView(id, name);
      },
      setViewIcon: core.actions.setViewIcon,
      duplicateView: core.actions.duplicateView,
      deleteView: (id) => {
        assertNotHome(id, "deleted");
        core.actions.deleteView(id);
      },
      reorderView: (id, toIndex) => {
        if (homeViewId === null) {
          core.actions.reorderView(id, toIndex);
          return;
        }
        // Dragging the home view itself moves nothing: it is pinned first.
        if (id === homeViewId) return;
        const homeIndex = core.instances.findIndex(
          (r) => r.instance.id === homeViewId,
        );
        core.actions.reorderView(id, Math.max(toIndex, homeIndex + 1));
      },
      updateView: core.actions.updateView,
    };
  }, [core.actions, core.instances, homeViewId, storageKey]);

  // Under drafts, leaving a view drops its unsaved edits — it shows its saved
  // value the next time — and offers them back: Undo restores the copy and
  // returns to the view.
  const { drafts, setActiveView: selectView, activeId, instances } = core;
  const toast = useToast();
  const setActiveView = useCallback(
    (next: string) => {
      const prev = activeId;
      if (drafts !== null && next !== prev) {
        const copy = drafts.discard(prev);
        if (copy !== null) {
          const name =
            instances.find((r) => r.instance.id === prev)?.instance.name ??
            prev;
          toast({
            type: "data-view-view-draft-reset",
            title: `${name} reset to its saved filter`,
            description: "",
            category: "confirmations",
            liveAction: {
              label: "Undo",
              onClick: () => {
                drafts.restore(prev, copy);
                selectView(prev);
              },
            },
          });
        }
      }
      selectView(next);
    },
    [activeId, drafts, instances, selectView, toast],
  );

  const model = useMemo(
    (): ReadyViewModel => ({
      instances: core.instances,
      activeId: core.activeId,
      setActiveView,
      stateFor,
      setSort,
      setSortRules,
      setProperties,
      setFilter,
      setGroupBy,
      setFold,
      setQuery: ephemeral.setQuery,
      searchScopeFor,
      setSearchScope: ephemeral.setSearchScope,
      setExpanded: ephemeral.setExpanded,
      collapsedSectionsFor,
      setSectionCollapsed: ephemeral.setSectionCollapsed,
      sectionFor,
      setViewCollapsed: ephemeral.setViewCollapsed,
      actions,
      dirtyFor: core.dirtyFor,
      filterAsPresetFor,
      viewGroupFields,
      resetFilter,
      drafts: core.drafts,
      homeViewId,
      renamingId,
      setRenamingId,
    }),
    [
      core,
      setActiveView,
      homeViewId,
      renamingId,
      stateFor,
      filterAsPresetFor,
      viewGroupFields,
      resetFilter,
      setSort,
      setSortRules,
      setProperties,
      setFilter,
      setGroupBy,
      setFold,
      searchScopeFor,
      collapsedSectionsFor,
      sectionFor,
      ephemeral,
      actions,
    ],
  );

  // The union is minted here, at the ONE place that knows whether the authored
  // views are known: `core.ready` is false only while the config document has
  // not arrived. Every hook above ran unconditionally, so this is a pure
  // narrowing of an already-built model, not a second code path.
  return useMemo(
    (): ViewModel =>
      core.ready
        ? { ready: true, ...model }
        : { ready: false, failure: core.failure },
    [core.ready, core.failure, model],
  );
}
