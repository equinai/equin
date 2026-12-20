import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { ConfigDescriptor } from "@plugins/config_v2/core";
import {
  useCommittedConfigResult,
  useConfigResult,
  useSetConfig,
} from "@plugins/config_v2/web";
import { useLatestRef } from "@plugins/primitives/plugins/latest-ref/web";
import {
  foldResource,
  type ResourceError,
} from "@plugins/network/plugins/live/plugins/live-state/web";
import type { VariantValue } from "@plugins/fields/plugins/variant/core";
import type { SavedSymbolName } from "@plugins/ui/plugins/icons/core";
import {
  viewIdKind,
  type ViewConfigRow,
  type ViewSourceEntry,
  type ViewTypeMeta,
} from "../../core";
import { buildInstanceFromRow } from "./resolve-instances";
import type { ResolvedViewInstance } from "./resolve-instances";
import { normalizeRows, shareRows, type RawViewRow } from "./normalize-rows";
import { usableTypes } from "./usable-types";

/** Trailing-edge debounce for config writes — `setConfig` POSTs the whole doc. */
const WRITE_DEBOUNCE_MS = 400;

/** A write of a view's `view` value: the value itself, or a function of the
 *  latest one (`ViewsConfigHandle.updateView`). */
export type ViewWrite = VariantValue | ((prev: VariantValue) => VariantValue);

/** The view value `write` makes over `prev`: a function applied to it, else
 *  a shallow merge under `{ merge: true }`, else the value itself. */
export function nextViewValue(
  prev: VariantValue,
  write: ViewWrite,
  opts?: { merge?: boolean },
): VariantValue {
  if (typeof write === "function") return write(prev);
  return opts?.merge ? { ...prev, ...write } : write;
}

/** What the config engine exposes to the host. Opaque about the per-instance
 *  `options` blob — it never names `sort`/`filter`; the host layers those on. */
export interface ViewsConfigHandle {
  /**
   * Is the authored config KNOWN yet? `false` means the document has not
   * arrived — `instances` is empty because we cannot say what is in it, NOT
   * because the surface has no views. The two are indistinguishable in the row
   * list itself, so the host must branch on this before rendering an empty
   * state (see `DataViewShellFrame`).
   */
  ready: boolean;
  /**
   * The config document failed to load and no earlier value is held — so
   * `ready` is `false` for a reason that waiting will not fix. The host renders
   * this (with its `refetch`) instead of a loading state. `null` otherwise
   * (loading, ready, or failed while a last-known value is still shown).
   */
  failure: { error: ResourceError; refetch: () => Promise<void> } | null;
  /** Resolved, ordered instances (fail-soft skip of orphan rows). */
  instances: ResolvedViewInstance[];
  /** The RAW `view` value for one instance (the variant blob `{ type, ...opts }`),
   *  read straight off the config row (NOT the merged code+config options). For a
   *  not-yet-materialized default it returns the seed `{ type }` so callers always
   *  have a `type` to merge over. `undefined` only when the id is unknown. */
  viewFor: (id: string) => VariantValue | undefined;
  /**
   * What a view was DECLARED as: the `view` value of the row of its id in the
   * committed document (the repo's config, no user layer) — when that row
   * binds the same source; `undefined` for a view the repo does not ship (one
   * the user made, a copy). `null` while the committed document is not known
   * yet. Returns stored objects.
   */
  committedViewFor: ((id: string) => VariantValue | undefined) | null;
  /** Write a new `view` value for one instance. `{ merge: true }` shallow-merges
   *  over the existing raw view (`{ ...prev, ...view }`), preserving any
   *  host-injected keys the caller didn't carry; default replaces wholesale.
   *  A function is handed the LATEST raw view and returns the next one — for
   *  a write that rebuilds a nested key from what is there (`opts` unused), so
   *  two writes in one tick compose like two top-level merges do. */
  updateView: (id: string, view: ViewWrite, opts?: { merge?: boolean }) => void;
  /**
   * Append a new instance and return its id. With no arguments it is the
   * surface's DEFAULT view: the default source (the implicit entry — the sole
   * unnamed source, or a named one rows naming none bind to — else the first
   * entry), its first usable type (`usableTypes`), no filter. `type` /
   * `sourceId` pick another (a copy of the active view's shape). The seed row
   * is stamped with `source` only when it names a source rows without one
   * would not reach. Throws when the source is unknown or offers no type.
   */
  addView: (type?: string, sourceId?: string) => string;
  /**
   * Bind a view to another source (`ViewSourceEntry.id`): its type is kept
   * when the new source offers it, else it becomes that source's first usable
   * type. Everything else in the view blob is dropped — its sort, filter,
   * grouping and options name the OLD source's fields — so the moved view
   * starts as a new view of that source would. Its id, name and icon stay.
   * Throws on an unknown source.
   */
  setViewSource: (id: string, sourceId: string) => void;
  renameView: (id: string, name: string) => void;
  /** Set the switcher glyph; `null` reverts to the view-type's own icon. */
  setViewIcon: (id: string, icon: SavedSymbolName | null) => void;
  /** Insert a copy of `id` right after it and return the copy's id. The copy
   *  is named `"<name> copy"` and carries the source's icon and `view`, unless
   *  `overrides` names its own (a working copy saved as a new view). */
  duplicateView: (id: string, overrides?: DuplicateOverrides) => string;
  /** Insert a new row — at `at` (a config position), else at the end — with
   *  `id` (else a fresh one), and return its id: a copy of a view that is not
   *  a config row, or a locked view's placeholder. */
  insertView: (
    row: Omit<ViewConfigRow, "id">,
    opts?: { id?: string; at?: number },
  ) => string;
  deleteView: (id: string) => void;
  /**
   * Move a row to just before the row `before` (null: to the end). By
   * neighbour, never by index: rows the surface does not show (a placeholder
   * whose locked view is off, an unknown source, an orphan type) stay in the
   * config, so a position among the SHOWN views is no position among the rows.
   */
  moveView: (id: string, to: { before: string | null }) => void;
}

/** What a duplicate takes from the caller instead of its source row. */
export interface DuplicateOverrides {
  name?: string;
  icon?: SavedSymbolName;
  view?: VariantValue;
}

/** Stable random id for new config rows (the listField also injects one on the
 *  server, but we need one client-side for the optimistic mirror). */
function newId(): string {
  return viewIdKind.mint();
}

/**
 * Generic opaque-options config engine. Reads the supplied descriptor
 * (app-scoped), keeps an optimistic mirror, and debounces
 * `setConfig("views", next)`. Mirrors the proven pendingRef / timerRef / flush /
 * scheduleWrite / flush-on-unmount pattern.
 *
 * **Config is the single source of truth.** There is NO code synthesis of
 * default view-instances: the displayed instances come *only* from the authored
 * `config.views` rows. Authored rows may be **terse** (`{ name, view }`); `id`
 * is derived on read (`normalizeRows`) and order is the array position. When
 * config has zero rows the
 * engine returns an empty instance list and the host renders a placeholder. The
 * forcing function that an agent author the config is the descriptor's
 * `requiresAuthoredOverride` opt-in: `./equin build` seeds the config file
 * with a `// @review` marker, and `config:overrides-authored` fails until the
 * rows are reviewed and the marker deleted.
 *
 * The engine treats each row's `view` as an **opaque `VariantValue`** — it never
 * reads or writes `sort`/`filter`. The host layers those on through `viewFor` +
 * `updateView({ merge: true })`.
 *
 * `entries` is the ordered source-entry list (per-source contributions /
 * hierarchy / whitelist / options). Single-source consumers pass one implicit
 * entry (`id` undefined); each row resolves through the entry matching its
 * `source` key (`buildInstanceFromRow` — unknown source fail-softs).
 */
export function useViewsConfig<T extends ViewTypeMeta>(
  storageKey: string,
  descriptorMap: Map<string, ConfigDescriptor>,
  entries: ViewSourceEntry<T>[],
): ViewsConfigHandle {
  // Resolve the descriptor via the supplied map (reference identity against the
  // registered `ConfigV2.WebRegister` descriptor). A missing id means the marker
  // wasn't scraped into the consumer's manifest — fail loud rather than hand
  // `useConfig` an undefined descriptor (which throws opaquely downstream).
  const descriptor = descriptorMap.get(storageKey);
  if (!descriptor) {
    throw new Error(
      `view-core: no registered descriptor for storageKey "${storageKey}". ` +
        `Declare it (e.g. defineDataView("${storageKey}")) under the plugin's ` +
        `web/ and run \`./equin build\` to regenerate the manifest.`,
    );
  }
  // No `scopeId`: runtime per-instance edits write to the user-global layer
  // (mirroring reorder's `setConfig("items", …)`). view-core is a PRIMITIVE and
  // stays app-agnostic — it never reaches for the current appId. The
  // per-`storageKey` descriptor already scopes views to one surface; if per-app
  // config is ever wanted, thread a `scopeId` in as a prop (config_v2 scoped
  // read/write is symmetric now — fork-on-write makes the scope exist on first
  // write — so a threaded scopeId would persist and read back correctly).
  // READINESS-CARRYING read (`useConfigResult`, not `useConfig`): this document
  // decides whether the surface has any views AT ALL, and `useConfig` answers
  // the not-yet-known window with the descriptor's defaults — an empty `views`
  // list, indistinguishable from a genuinely unconfigured surface. That is what
  // made a DataView flash "No views configured" for the seconds before its
  // config arrived. Here the unknown window is reported as `ready: false` and
  // the host renders a loading state instead of an answer.
  //
  // `stale` (a value the server previously vouched for, held through a
  // transient error) counts as KNOWN — showing the last-known views beats
  // showing a skeleton over data we still have.
  //
  // A failure with nothing held is NOT loading: it is reported as `failure`,
  // so the host can say so rather than spin forever.
  const configRes = useConfigResult(descriptor);
  const knownConfig = foldResource(configRes, {
    loading: () => undefined,
    error: (_error, stale) => stale,
    ready: (data) => data,
  });
  const ready = knownConfig !== undefined;
  const failure = useMemo(
    () =>
      configRes.status === "error" && configRes.stale === undefined
        ? { error: configRes.error, refetch: configRes.refetch }
        : null,
    [configRes],
  );
  const setConfig = useSetConfig(descriptor);
  // The committed document beside it: what each row was DECLARED as, which
  // the user layer cannot say once an edit lands on the row.
  const committedRes = useCommittedConfigResult(descriptor);
  const committedDoc = foldResource(committedRes, {
    loading: () => undefined,
    error: (_error, stale) => stale,
    ready: (data) => data,
  });
  // A committed document whose read failed with nothing held stays not known:
  // the consumer renders its not-known state, never a guess.
  const committedRows = useMemo(
    () =>
      committedDoc === undefined
        ? null
        : new Map(
            normalizeRows(
              (committedDoc.views as RawViewRow[] | undefined) ?? [],
            ).map((r) => [r.id, r]),
          ),
    [committedDoc],
  );

  // Raw (possibly terse) rows straight off the config doc. `id` is derived on
  // read so the authored file can stay terse (`{ name, view }`); order is the
  // array position.
  const configRows = (knownConfig?.views as RawViewRow[] | undefined) ?? [];

  // Raw rows as one string: the reconcile below compares config by value, not
  // by the identity of a freshly-parsed document.
  const configJson = JSON.stringify(configRows);

  // Optimistic mirror of the normalized persisted rows. Config is the single
  // source — an empty config means **no views** (the host renders a
  // placeholder), never synthesized defaults. `basis` is the config the rows
  // were last reconciled against; `editing` says a local edit is not flushed
  // yet (the config it would overwrite is not adopted meanwhile).
  const [mirror, setMirror] = useState<{
    rows: ViewConfigRow[];
    basis: string;
    editing: boolean;
  }>(() => ({
    rows: normalizeRows(configRows),
    basis: configJson,
    editing: false,
  }));

  // Freshest setConfig + key for the debounced flush.
  const setConfigRef = useLatestRef(setConfig);

  const pendingRef = useRef<ViewConfigRow[] | null>(null);
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  // `flush` stays referentially stable (scheduleWrite + the unmount effect depend
  // on it) and writes through the freshest setConfig off the stable
  // `setConfigRef.current`.
  const flush = useCallback(() => {
    if (timerRef.current !== null) {
      clearTimeout(timerRef.current);
      timerRef.current = null;
    }
    const next = pendingRef.current;
    if (next === null) return;
    pendingRef.current = null;
    // Only when what is flushed is still what the mirror shows: an edit queued
    // behind this flush (its updater not run yet) keeps the mirror editing.
    setMirror((prev) =>
      prev.rows === next ? { ...prev, editing: false } : prev,
    );
    setConfigRef.current("views", next);
  }, []);

  const scheduleWrite = useCallback(
    (next: ViewConfigRow[]) => {
      pendingRef.current = next;
      if (timerRef.current !== null) clearTimeout(timerRef.current);
      timerRef.current = setTimeout(flush, WRITE_DEBOUNCE_MS);
    },
    [flush],
  );

  // Reconcile the mirror from config when external truth advances and no local
  // edit is pending. Incoming rows are normalized (terse → full) — an empty
  // config normalizes to `[]` — and shared row-by-row with the mirror
  // (`shareRows`), so an unchanged row (or list) keeps its identity: no
  // re-render thrash, and an edit to one view leaves the others' raw values
  // untouched.
  //
  // DURING RENDER (React's adjust-state-on-prop-change), never in an effect:
  // `ready` is read off the config in this very render, so a mirror one commit
  // behind it would commit `ready` with the rows of the config before — on the
  // first known config, zero rows, which the host renders as "No views
  // configured" for one frame before the effect caught up.
  let current = mirror;
  if (mirror.basis !== configJson) {
    current = mirror.editing
      ? { ...mirror, basis: configJson }
      : {
          rows: shareRows(mirror.rows, normalizeRows(configRows)),
          basis: configJson,
          editing: false,
        };
    setMirror(current);
  }

  // Flush any pending durable write on unmount.
  useEffect(() => () => flush(), [flush]);

  /** Apply `mutate` against the current (normalized) rows, then optimistically
   *  mirror + schedule the write. The first UI edit thus materializes from the
   *  authored rows (or empty) — never from code. */
  const applyMutation = useCallback(
    (mutate: (rows: ViewConfigRow[]) => ViewConfigRow[]) => {
      setMirror((prev) => {
        const next = mutate(prev.rows);
        scheduleWrite(next);
        return { ...prev, rows: next, editing: true };
      });
    },
    [scheduleWrite],
  );

  // The rows actually displayed: the normalized mirror (config is the only
  // source — no synthesized seed).
  const displayRows = current.rows;

  // Render in array order, resolving each row through its source entry's
  // contribution registry (unknown source / orphan type → fail-soft skip).
  const instances = useMemo<ResolvedViewInstance<T>[]>(() => {
    return displayRows
      .map((row) => buildInstanceFromRow(row, entries))
      .filter((r): r is ResolvedViewInstance<T> => r !== null);
  }, [displayRows, entries]);

  const rowById = useCallback(
    (id: string): ViewConfigRow | undefined =>
      displayRows.find((r) => r.id === id),
    [displayRows],
  );

  // The RAW view value off the config row (NOT the merged code+config options),
  // so writes never persist code-only `viewOptions` keys (e.g. gallery's
  // `renderBody`). For an unknown id → undefined; the row always has a `type`
  // (the seed sets `{ type }`), so a merge spread always carries a type.
  const viewFor = useCallback(
    (id: string): VariantValue | undefined => rowById(id)?.view,
    [rowById],
  );

  const committedViewFor = useMemo(() => {
    if (committedRows === null) return null;
    return (id: string): VariantValue | undefined => {
      const committed = committedRows.get(id);
      if (committed === undefined) return undefined;
      // A view moved to another source since is no longer the one declared.
      return committed.source === rowById(id)?.source
        ? committed.view
        : undefined;
    };
  }, [committedRows, rowById]);

  const mergeView = useCallback(
    (id: string, patch: (view: VariantValue) => VariantValue) => {
      applyMutation((rows) =>
        rows.map((r) => {
          if (r.id !== id) return r;
          const next = patch(r.view);
          // Drop keys whose value is `undefined` so a host can signal "remove
          // this key" by passing `undefined`. JSON.stringify already omits
          // undefined on write, but the in-memory optimistic mirror must match
          // so the JSON-identity reconcile stays stable.
          const cleaned = Object.fromEntries(
            Object.entries(next).filter(([, v]) => v !== undefined),
          ) as VariantValue;
          return { ...r, view: cleaned };
        }),
      );
    },
    [applyMutation],
  );

  const updateView = useCallback(
    (id: string, view: ViewWrite, opts?: { merge?: boolean }) => {
      // merge → shallow-merge over the existing raw view, preserving any
      // host-injected keys (sort/filter/future) the caller didn't carry. The
      // incoming `view` always carries `type`, so a type change overwrites
      // `type` + its options; stale old-type keys linger inert (same as before).
      // Default → replace wholesale.
      mergeView(id, (prev) => nextViewValue(prev, view, opts));
    },
    [mergeView],
  );

  const renameView = useCallback(
    (id: string, name: string) => {
      applyMutation((rows) =>
        rows.map((r) => (r.id === id ? { ...r, name } : r)),
      );
    },
    [applyMutation],
  );

  const setViewIcon = useCallback(
    (id: string, icon: SavedSymbolName | null) => {
      applyMutation((rows) =>
        rows.map((r) =>
          r.id !== id
            ? r
            : // Rebuilt in `normalizeRows`' key order, with its conditional
              // spreads (no icon = no key), so the JSON-identity reconcile
              // sees the echoed config row as equal.
              {
                id: r.id,
                name: r.name,
                ...(icon !== null ? { icon } : {}),
                view: r.view,
                ...(r.source !== undefined ? { source: r.source } : {}),
              },
        ),
      );
    },
    [applyMutation],
  );

  const addView = useCallback(
    (type?: string, sourceId?: string): string => {
      const entry =
        sourceId !== undefined
          ? entries.find((e) => e.id === sourceId)
          : (entries.find((e) => e.id === undefined || e.implicit === true) ??
            entries[0]);
      if (entry === undefined) {
        throw new Error(
          sourceId !== undefined
            ? `view-core(${storageKey}): addView — no source "${sourceId}"`
            : `view-core(${storageKey}): addView — the surface has no source`,
        );
      }
      const usable = usableTypes(entry);
      const contribution =
        type !== undefined
          ? entry.contributions.find((c) => c.type === type)
          : usable[0];
      if (contribution === undefined) {
        throw new Error(
          type !== undefined
            ? `view-core(${storageKey}): addView — source "${entry.id ?? "(implicit)"}" renders no view type "${type}"`
            : `view-core(${storageKey}): addView — source "${entry.id ?? "(implicit)"}" offers no view type`,
        );
      }
      // A row naming no source binds to the implicit entry, so a view of it
      // stays byte-identical to a single-source row.
      const source =
        entry.id === undefined || (sourceId === undefined && entry.implicit)
          ? undefined
          : entry.id;
      const id = newId();
      applyMutation((rows) => [
        // Append to the end — array position is the order.
        ...rows,
        {
          id,
          name: contribution.title,
          view: { type: contribution.type } as VariantValue,
          ...(source !== undefined ? { source } : {}),
        },
      ]);
      return id;
    },
    [applyMutation, entries, storageKey],
  );

  const setViewSource = useCallback(
    (id: string, sourceId: string) => {
      const entry = entries.find((e) => e.id === sourceId);
      if (entry === undefined) {
        throw new Error(
          `view-core(${storageKey}): setViewSource — no source "${sourceId}"`,
        );
      }
      const usable = usableTypes(entry);
      const first = usable[0];
      if (first === undefined) {
        throw new Error(
          `view-core(${storageKey}): setViewSource — source "${sourceId}" offers no view type`,
        );
      }
      applyMutation((rows) =>
        rows.map((r) => {
          if (r.id !== id || r.source === sourceId) return r;
          const kept = usable.some((c) => c.type === r.view.type);
          // Rebuilt in `normalizeRows`' key order (see `setViewIcon`).
          return {
            id: r.id,
            name: r.name,
            ...(r.icon !== undefined ? { icon: r.icon } : {}),
            view: { type: kept ? r.view.type : first.type } as VariantValue,
            source: sourceId,
          };
        }),
      );
    },
    [applyMutation, entries, storageKey],
  );

  const duplicateView = useCallback(
    (id: string, overrides?: DuplicateOverrides): string => {
      const newRowId = newId();
      applyMutation((rows) => {
        const idx = rows.findIndex((r) => r.id === id);
        if (idx < 0) return rows;
        const src = rows[idx]!;
        const icon = overrides?.icon ?? src.icon;
        const clone: ViewConfigRow = {
          id: newRowId,
          name: overrides?.name ?? `${src.name} copy`,
          ...(icon !== undefined ? { icon } : {}),
          // Deep-ish clone of the variant value (JSON-safe by construction).
          view: JSON.parse(
            JSON.stringify(overrides?.view ?? src.view),
          ) as VariantValue,
          // Copy the source binding explicitly (conditional spread keeps
          // source-less clones byte-identical — no `source` key).
          ...(src.source !== undefined ? { source: src.source } : {}),
        };
        // Insert immediately after the source row — array position is the order.
        return [...rows.slice(0, idx + 1), clone, ...rows.slice(idx + 1)];
      });
      return newRowId;
    },
    [applyMutation],
  );

  const insertView = useCallback(
    (
      row: Omit<ViewConfigRow, "id">,
      opts?: { id?: string; at?: number },
    ): string => {
      const newRowId = opts?.id ?? newId();
      applyMutation((rows) => {
        if (rows.some((r) => r.id === newRowId)) return rows;
        const next: ViewConfigRow = {
          id: newRowId,
          name: row.name,
          ...(row.icon !== undefined ? { icon: row.icon } : {}),
          view: JSON.parse(JSON.stringify(row.view)) as VariantValue,
          ...(row.source !== undefined ? { source: row.source } : {}),
        };
        const at = Math.max(0, Math.min(opts?.at ?? rows.length, rows.length));
        return [...rows.slice(0, at), next, ...rows.slice(at)];
      });
      return newRowId;
    },
    [applyMutation],
  );

  const deleteView = useCallback(
    (id: string) => {
      applyMutation((rows) => rows.filter((r) => r.id !== id));
    },
    [applyMutation],
  );

  const moveView = useCallback(
    (id: string, to: { before: string | null }) => {
      applyMutation((rows) => {
        const moved = rows.find((r) => r.id === id);
        if (moved === undefined) {
          throw new Error(`view-core(${storageKey}): no view "${id}" to move`);
        }
        const without = rows.filter((r) => r.id !== id);
        const at =
          to.before === null
            ? without.length
            : without.findIndex((r) => r.id === to.before);
        if (at < 0) {
          throw new Error(
            `view-core(${storageKey}): no view "${to.before}" to move "${id}" before`,
          );
        }
        // Array position IS the order (no rank math).
        return [...without.slice(0, at), moved, ...without.slice(at)];
      });
    },
    [applyMutation, storageKey],
  );

  return useMemo(
    () => ({
      ready,
      failure,
      instances,
      viewFor,
      committedViewFor,
      updateView,
      addView,
      setViewSource,
      renameView,
      setViewIcon,
      duplicateView,
      insertView,
      deleteView,
      moveView,
    }),
    [
      ready,
      failure,
      instances,
      viewFor,
      committedViewFor,
      updateView,
      addView,
      setViewSource,
      renameView,
      setViewIcon,
      duplicateView,
      insertView,
      deleteView,
      moveView,
    ],
  );
}
