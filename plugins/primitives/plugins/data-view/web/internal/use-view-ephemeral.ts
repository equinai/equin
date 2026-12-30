import { useCallback, useMemo } from "react";
import { z } from "zod";
import { defineStore } from "@plugins/primitives/plugins/dom/plugins/web-storage/web";
import {
  defineKept,
  useDraft,
  useKept,
} from "@plugins/primitives/plugins/kept-state/web";
import type { ExpandChange } from "@plugins/primitives/plugins/tree/core";
import type { SearchScope } from "../../core";

/**
 * Per-instance **render** state: each instance's `{ query, expanded }` (plus
 * the group-by and whole-view collapse flags). The
 * active-instance selection is *model* state and lives in view-core
 * (`useActiveViewId`); durable `sort`/`filter` live on the instance's config row
 * (the config-backed engine owns them). The reader stays tolerant of legacy blobs
 * that still carry `sort`/`filter`/`query` keys (they are simply ignored).
 *
 * State split (see CLAUDE.md):
 *   - active id           → view-core `${storageKey}:active-view`   (device-local)
 *   - row expand map      → kept view state `data-view.expanded`, keyed by
 *     `storageKey` in the place it renders in (reload ≡ remount; dropped when
 *     the place closes, so an open row never comes back on a fresh visit)
 *   - section collapse    → `${storageKey}:view-state`              (device-local)
 *     (group-by sections AND, on a sections surface, the whole view: a
 *     preference over the view's fixed group values, never a row's)
 *   - query               → `${storageKey}:view-query`              (per browser tab)
 *   - search scope        → store `data-view.view-search-scopes`    (per browser tab,
 *     beside the query; reset to `everywhere` when the query is cleared)
 *
 * **The search query is deliberately NOT device-local.** Durable narrowings are
 * the config row's (sort / filter / group-by) and render as visible chips; a
 * query is an ad-hoc gesture that outlives its intent if it survives a browser
 * restart, leaving a filtered subset that reads as the view's whole contents.
 * `sessionStorage` keeps the only property worth persisting (an F5 does not lose
 * your place) while a new tab / browser restart start clean. Scope is the
 * *browser* tab (the `primitives/scope/tab-id` precedent), not an app tab — two app
 * tabs on one surface share a query, exactly as they did before.
 */

const STATE_SUFFIX = ":view-state";
const QUERY_SUFFIX = ":view-query";

/** The durable half — device-local, survives a browser restart. */
export interface LocalViewState {
  /** The group-by section keys the user collapsed. */
  collapsedSections: string[];
  /** The ones they opened: what a section collapsed by default
   *  (`collapsedByDefault`) needs to stay open. */
  openedSections: string[];
  /**
   * The whole VIEW folded to its header — a view rendered as one section of a
   * `{ kind: "sections" }` surface. A view-level flag, deliberately not a key in
   * `collapsedSections`: those are the view's own group-by values, and no
   * sentinel key can be guaranteed never to be one.
   */
  collapsed: boolean;
}
type LocalMap = Record<string, LocalViewState>;

/** The transient half — one query per view instance, scoped to the browser tab. */
type QueryMap = Record<string, string>;

/** Each view's search scope while it differs from the default (`everywhere`). */
type ScopeMap = Record<string, SearchScope>;

const NO_LOCAL_MAP: LocalMap = {};
const NO_SCOPE_MAP: ScopeMap = {};
const NO_QUERY_MAP: QueryMap = {};

const EMPTY_LOCAL: LocalViewState = {
  collapsedSections: [],
  openedSections: [],
  collapsed: false,
};

// ---------------------------------------------------------------------------
// Web Storage: the two halves are budgeted stores keyed by the surface's
// `storageKey`. Pre-store keys (`${storageKey}:view-state` / `:view-query`, raw
// JSON map, no envelope) are adopted on first use.
// ---------------------------------------------------------------------------

const localViewStateSchema = z.object({
  collapsedSections: z.array(z.string()).default([]),
  openedSections: z.array(z.string()).default([]),
  collapsed: z.boolean().default(false),
});
const localMapSchema = z.record(z.string(), localViewStateSchema);
const queryMapSchema = z.record(z.string(), z.string());

/** Adopt an old `${storageKey}${suffix}` key: its raw value was the JSON map. */
function adoptSuffixed(suffix: string) {
  return (key: string, raw: string) => {
    let value: unknown;
    try {
      value = JSON.parse(raw);
    } catch (err) {
      if (err instanceof SyntaxError) return null;
      throw err;
    }
    return { id: key.slice(0, -suffix.length), value, ts: Date.now() };
  };
}

const viewStates = defineStore({
  owner: "data-view.view-state",
  label: "List view states",
  area: "local",
  cap: "512 KB",
  ttl: 90 * 24 * 60 * 60 * 1000,
  whenFull: "evict-oldest",
  schema: localMapSchema,
  // The schema that also held each view's row expand map (now kept view
  // state, `viewExpanded`): its collapse flags are read on, the map dropped.
  // Then the one before a section could be collapsed by default: nothing opened.
  migrate: { z4zqaajjfa: (old) => old, "1wt0ywbwd3z": (old) => old },
  legacy: {
    match: (key) => key.endsWith(STATE_SUFFIX),
    adopt: adoptSuffixed(STATE_SUFFIX),
  },
});

const viewQueries = defineStore({
  owner: "data-view.view-queries",
  label: "List view searches",
  area: "session",
  cap: "64 KB",
  ttl: Infinity,
  whenFull: "evict-oldest",
  schema: queryMapSchema,
  legacy: {
    match: (key) => key.endsWith(QUERY_SUFFIX),
    adopt: adoptSuffixed(QUERY_SUFFIX),
  },
});

/**
 * Each view's search scope (`SearchScope`), beside its query and with its
 * lifetime: per browser tab, and dropped when the query is cleared — the
 * next search starts everywhere again.
 */
const viewSearchScopes = defineStore({
  owner: "data-view.view-search-scopes",
  label: "List view search scopes",
  area: "session",
  cap: "16 KB",
  ttl: Infinity,
  whenFull: "evict-oldest",
  schema: z.record(z.string(), z.enum(["everywhere", "view"])),
});

/**
 * Each view instance's row expand map (tree nodes, row details, attached
 * rows), keyed by view id: where the user was looking, so kept view state —
 * a reload or a remount of the place gives it back, closing the place drops
 * it.
 */
const viewExpanded = defineKept({
  owner: "data-view.expanded",
  tier: "view",
  schema: z.record(z.string(), z.record(z.string(), z.boolean())),
});

const NO_EXPANDED: Record<string, Record<string, boolean>> = {};
const NO_ROWS_EXPANDED: Record<string, boolean> = {};

export interface EphemeralViewState {
  /** The instance's row expand map (kept view state of this place). */
  expandedFor: (viewId: string) => Record<string, boolean>;
  /** Per-instance device-local render state (collapsedSections /
   *  collapsed) — the STORED blob, so it keeps its identity until a write
   *  replaces the surface's map (this tab's own echo keeps it; a write from
   *  another tab re-reads every view's blob). The model's cached getters key
   *  on it. */
  localFor: (viewId: string) => LocalViewState;
  /** This browser tab's search query for the instance. */
  queryFor: (viewId: string) => string;
  /** Sets the query; a blank one also puts the search scope back to `everywhere`. */
  setQuery: (viewId: string, query: string) => void;
  /** This browser tab's search scope for the instance (`everywhere` by default). */
  searchScopeFor: (viewId: string) => SearchScope;
  setSearchScope: (viewId: string, scope: SearchScope) => void;
  /** Apply a whole expand/collapse batch in ONE write. */
  setExpanded: (viewId: string, changes: readonly ExpandChange[]) => void;
  /** Collapse/expand a group-by section (device-local). */
  setSectionCollapsed: (
    viewId: string,
    key: string,
    collapsed: boolean,
  ) => void;
  /** Fold/unfold the whole view as one section of a sections surface. */
  setViewCollapsed: (viewId: string, collapsed: boolean) => void;
}

/**
 * Slim Web-Storage ephemeral render state: the row expand map as kept view
 * state, section collapse in `localStorage`, the search query in
 * `sessionStorage`. Active-id lives in view-core; durable
 * sort/filter live on the config row.
 */
export function useViewEphemeral(storageKey: string): EphemeralViewState {
  // Each map is the store's entry for this surface, read through `useDraft` —
  // the store IS the state (a remount, a reload, another tab read the same
  // entry), never a useState copy of it seeded once on mount.
  const [localMap, setLocalMap] = useDraft<LocalMap>(viewStates, NO_LOCAL_MAP, {
    scope: storageKey,
  });
  const [queryMap, setQueryMap] = useDraft<QueryMap>(
    viewQueries,
    NO_QUERY_MAP,
    { scope: storageKey },
  );

  const [scopeMap, setScopeMap] = useDraft<ScopeMap>(
    viewSearchScopes,
    NO_SCOPE_MAP,
    { scope: storageKey },
  );

  const [expandedMap, setExpandedMap] = useKept(viewExpanded, NO_EXPANDED, {
    key: storageKey,
  });

  const writeLocal = useCallback(
    (viewId: string, mutate: (prev: LocalViewState) => LocalViewState) => {
      setLocalMap((prev) => ({
        ...prev,
        [viewId]: mutate(prev[viewId] ?? EMPTY_LOCAL),
      }));
    },
    [setLocalMap],
  );

  const localFor = useCallback(
    (viewId: string): LocalViewState => localMap[viewId] ?? EMPTY_LOCAL,
    [localMap],
  );
  const expandedFor = useCallback(
    (viewId: string): Record<string, boolean> =>
      expandedMap[viewId] ?? NO_ROWS_EXPANDED,
    [expandedMap],
  );
  const queryFor = useCallback(
    (viewId: string): string => queryMap[viewId] ?? "",
    [queryMap],
  );

  const searchScopeFor = useCallback(
    (viewId: string): SearchScope => scopeMap[viewId] ?? "everywhere",
    [scopeMap],
  );
  const setSearchScope = useCallback(
    (viewId: string, next: SearchScope) => {
      setScopeMap((prev) => withScope(prev, viewId, next));
    },
    [setScopeMap],
  );

  const setQuery = useCallback(
    (viewId: string, query: string) => {
      setQueryMap((prev) => ({ ...prev, [viewId]: query }));
      // A cleared search forgets where it ran: the next one starts everywhere.
      if (query.trim() === "") {
        setScopeMap((prev) => withScope(prev, viewId, "everywhere"));
      }
    },
    [setQueryMap, setScopeMap],
  );

  const setExpanded = useCallback(
    (viewId: string, changes: readonly ExpandChange[]) => {
      if (changes.length === 0) return;
      // The entry is the WHOLE per-surface map, so the batch must land in a
      // single write: a per-row call would copy a map growing to N keys N
      // times — quadratic on expand-all over a large tree.
      setExpandedMap((prev) => {
        const expanded = { ...(prev[viewId] ?? NO_ROWS_EXPANDED) };
        for (const c of changes) expanded[c.id] = c.expanded;
        return { ...prev, [viewId]: expanded };
      });
    },
    [setExpandedMap],
  );

  const setSectionCollapsed = useCallback(
    (viewId: string, key: string, collapsed: boolean) => {
      writeLocal(viewId, (prev) => {
        const closed = new Set(prev.collapsedSections);
        const opened = new Set(prev.openedSections);
        (collapsed ? closed : opened).add(key);
        (collapsed ? opened : closed).delete(key);
        return {
          ...prev,
          collapsedSections: [...closed],
          openedSections: [...opened],
        };
      });
    },
    [writeLocal],
  );

  const setViewCollapsed = useCallback(
    (viewId: string, collapsed: boolean) => {
      writeLocal(viewId, (prev) => ({ ...prev, collapsed }));
    },
    [writeLocal],
  );

  return useMemo(
    () => ({
      expandedFor,
      localFor,
      queryFor,
      setQuery,
      searchScopeFor,
      setSearchScope,
      setExpanded,
      setSectionCollapsed,
      setViewCollapsed,
    }),
    [
      expandedFor,
      localFor,
      queryFor,
      setQuery,
      searchScopeFor,
      setSearchScope,
      setExpanded,
      setSectionCollapsed,
      setViewCollapsed,
    ],
  );
}

/** `prev` with `viewId` at `scope` — the default stored as no entry, and
 *  `prev` itself when nothing changes (no write). */
function withScope(
  prev: ScopeMap,
  viewId: string,
  scope: SearchScope,
): ScopeMap {
  if ((prev[viewId] ?? "everywhere") === scope) return prev;
  if (scope === "everywhere") {
    const { [viewId]: _dropped, ...rest } = prev;
    return rest;
  }
  return { ...prev, [viewId]: scope };
}
