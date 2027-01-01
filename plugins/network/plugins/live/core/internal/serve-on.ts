import type {
  ExternalResource,
  KeyedResourceContract,
  ResourceContract,
  ResourceMode,
  ResourceParams,
} from "@plugins/network/plugins/live/plugins/resource-runtime/core";
import type { PointParams } from "@plugins/network/plugins/live/plugins/live-state/core";
import {
  readingKey,
  type Filterable,
  type FilterScalar,
  compareGroups,
} from "@plugins/network/plugins/live/plugins/filter/core";
import {
  freshnessOf,
  mintRowKeys,
  registerPagedOf,
  pairLifecycle,
  registerValueOf,
  tupleKey,
  type AnyServeOptions,
  type LiveRuntime,
  type LiveValueChanges,
  type LiveValueSource,
  type ServedFor,
  type ServedValueBase,
  type StopFn,
} from "./compile-value";
import {
  checkSetBudget,
  type AllBound,
} from "@plugins/network/plugins/live/plugins/query-resource/core";
import { LIVE_COLUMNS_KEY } from "./live-columns";
import type {
  LiveAllCollection,
  LiveCollection,
  LiveCountDescriptor,
  LiveLookupCollection,
} from "./live-collection";
import type {
  LiveKeyDirection,
  LivePagedPages,
  LivePagedValue,
  LiveValue,
  LiveValueOrigin,
} from "./live-value";
import type {
  LiveCountParams,
  LiveDecodedCountQuery,
  LiveDecodedGroupQuery,
  LiveDecodedQuery,
  LiveGroup,
  LiveGroupParams,
  LiveWindowParams,
} from "./query";
import type { LivePagedParams, LiveQueryParams } from "./query-value";
import type { LiveField } from "./live-fields";
import {
  windowAppPreload,
  type LiveExternalPreloadWindows,
  type LivePreloadedTuple,
} from "./preload-windows";
import { LIVE_ROW_KEY, type LiveCutKey } from "./row-key";
import { compareKeyParts } from "./key-order";

// The ONE serving code path every host of the live API runs — the Bun server
// (`network/live/server`), central (`network/live/central`) and any other
// host holding a `ResourceRuntime` (a browser server). A host contributes
// only its runtime (`LiveRuntime`) and which arms it can serve
// (`LiveHost.sources`); everything else — registering, the served object,
// `notify` by params or by question, a paged value's meta, an external
// collection's checks and `$key` minting — is here, so the hosts cannot drift.
// The host wrappers stay thin: the Bun server adds its `Resource.Declare`
// contributions (and a param'd preload's boot tuples); central adds nothing.

/**
 * Which `source` arms a host serves: the Bun server has a change feed
 * (`"db+external"`); central and a browser server have none (`"external"`).
 */
export type LiveHostSources = "db+external" | "external";

/** The `source` a host's `sources` admits (the type `serveValueOn` narrows `opts.source` to). */
export type LiveHostSource<H extends LiveHostSources> = H extends "external"
  ? "external"
  : LiveValueSource;

/** A host's serving capabilities, passed beside its runtime. */
export interface LiveHost<H extends LiveHostSources> {
  sources: H;
}

/**
 * A value served on a host, before the host shapes it: the runtime resource's
 * public fields plus what `serveValue` records, and — only for a
 * `"notified"` external value — `notify(subject)` (its params; the question
 * of a typed-query value).
 */
export type ServedValueOn<
  T,
  P extends Record<string, string>,
> = ServedValueBase<T, P> & {
  notify?: (subject?: unknown) => void;
};

/**
 * A paged value served on a host: its pages, its meta sibling (`null` unless
 * declared `paged.meta`) and — `"notified"` only — `notify(query)` reaching
 * every subscribed page of the question and its meta tuple.
 */
export type ServedPagedOn = ServedValueBase<unknown[], LivePagedParams> & {
  meta: ServedValueBase<unknown, LiveQueryParams> | null;
  notify?: (query: unknown) => void;
};

/** The options a host's `serveValue` hands down, erased, with `source` narrowed to its arms. */
export type ServeValueOnOptions<H extends LiveHostSources> = AnyServeOptions & {
  source: LiveHostSource<H>;
};

/** The source arm refused for a cast past {@link LiveHostSource}. */
function checkHostSource(
  where: string,
  source: unknown,
  host: LiveHost<LiveHostSources>,
): void {
  if (host.sources === "external" && source !== "external") {
    // Unreachable from typed code: `LiveHostSource<"external">`.
    throw new Error(
      `${where}: this host serves only \`source: "external"\` — it has no ` +
        `change feed to drive a \`source: ${JSON.stringify(source)}\` value.`,
    );
  }
}

/**
 * Serve a `liveValue` on `rt` — the body every host's `serveValue` runs. The
 * host's own overloads type the options against the declaration (a host's
 * `serveValue` keeps its public signature); this takes them erased, with
 * `source` narrowed to what the host serves (`host.sources`) — and refuses a
 * cast past it at runtime.
 *
 * ```ts
 * // central: (v, o) => serveValueOn(centralRuntime, v, o, { sources: "external" })
 * ```
 */
export function serveValueOn<H extends LiveHostSources>(
  rt: LiveRuntime,
  // biome-ignore lint/suspicious/noExplicitAny: a generic item's schema is invariant — erased, as page-source's `AnyPagedValue` is.
  value: LivePagedPages<any, any, any, LiveValueOrigin>,
  opts: ServeValueOnOptions<H>,
  host: LiveHost<H>,
): ServedPagedOn;
export function serveValueOn<
  T,
  P extends Record<string, string>,
  H extends LiveHostSources,
>(
  rt: LiveRuntime,
  value: LiveValue<T, P, LiveValueOrigin>,
  opts: ServeValueOnOptions<H>,
  host: LiveHost<H>,
): ServedValueOn<T, P>;
export function serveValueOn<T, P extends Record<string, string>>(
  rt: LiveRuntime,
  value:
    | LiveValue<T, P, LiveValueOrigin>
    // biome-ignore lint/suspicious/noExplicitAny: see above.
    | LivePagedPages<any, any, any, LiveValueOrigin>,
  opts: ServeValueOnOptions<LiveHostSources>,
  host: LiveHost<LiveHostSources>,
): ServedValueOn<T, P> | ServedPagedOn {
  checkHostSource(`serveValue("${value.key}")`, opts.source, host);
  if (host.sources === "external" && opts.follows !== undefined) {
    // Unreachable from typed code: no host without a change feed serves a
    // table-backed collection, so no follow target exists there.
    throw new Error(
      `serveValue("${value.key}"): this host has no change feed — a follow is reached through the followed collection's routes, which only a host with one compiles.`,
    );
  }
  // A paged value: its pages (a keyed window each, or — a snapshot — one
  // HTTP read each) and its meta.
  if ((value as { paged?: unknown }).paged !== undefined) {
    return servePagedOn(
      rt,
      value as unknown as LivePagedValue<
        unknown,
        unknown,
        unknown,
        unknown,
        LiveValueOrigin
      >,
      opts,
    );
  }
  const plain = value as LiveValue<T, P, LiveValueOrigin>;
  // Erased: the host's overloads checked the options against the
  // declaration's form, and the compilation dispatches on the declaration.
  const { resource, compiled } = registerValueOf<T, P, unknown>(
    rt,
    plain,
    opts,
  );
  const base: ServedValueBase<T, P> = {
    key: resource.key,
    mode: resource.mode,
    schema: resource.schema,
    ...(resource.preload !== undefined ? { preload: resource.preload } : {}),
    load: (params: P) => resource.load(params),
    source: opts.source,
    ...(compiled.changes !== undefined ? { changes: compiled.changes } : {}),
    keys: [plain.key],
  };
  if ("notify" in resource && compiled.changes === "notified") {
    const queried = (plain as { query?: unknown }).query !== undefined;
    return {
      ...base,
      // Only the params: `affectedIds` is a keyed concept. The runtime
      // canonicalizes them, so a notify reaches the tuple a read subscribed
      // however an absent optional param is spelled (`undefined`, `""`, left
      // out). A query value is notified by its QUESTION, which reaches the
      // one tuple the codec spells it as.
      notify: queried
        ? (query?: unknown) => {
            for (const tuple of compiled.tuplesOf(query)) {
              resource.notify(tuple);
            }
          }
        : (params?: unknown) => resource.notify(params as P | undefined),
      // On every non-query value (a param-less one's type hides it: its one
      // tuple is `notify()`'s).
      ...(queried
        ? {}
        : { notifyEverySubscribed: () => resource.notifyEverySubscribed() }),
    };
  }
  // A fresh object rather than the runtime's own: that one carries a working
  // `notify` its type merely hides, and a Postgres-backed value is driven by
  // the change feed alone — so the db arm has no `notify`, at runtime too;
  // nor has an immutable, fixed or snapshot external value (no change signal).
  return base;
}

/** A paged value: its pages and — declared `paged.meta` — its meta sibling, over one per-question lifecycle. */
function servePagedOn(
  rt: LiveRuntime,
  value: LivePagedValue<unknown, unknown, unknown, unknown, LiveValueOrigin>,
  opts: AnyServeOptions,
): ServedPagedOn {
  const { resource, compiled, meta } = registerPagedOf(rt, value, opts);
  const changes = compiled.changes;
  const base: ServedPagedOn = {
    key: resource.key,
    mode: resource.mode,
    schema: resource.schema,
    load: (params: LivePagedParams) => resource.load(params),
    source: "external",
    ...(changes !== undefined ? { changes } : {}),
    keys: [value.key, ...(meta === null ? [] : [meta.resource.key])],
    meta:
      meta === null
        ? null
        : {
            key: meta.resource.key,
            mode: meta.resource.mode,
            schema: meta.resource.schema,
            load: (params: LiveQueryParams) => meta.resource.load(params),
            source: "external",
            ...(changes !== undefined ? { changes } : {}),
            keys: [meta.resource.key],
          },
  };
  // Only a `"notified"` value is told of a change.
  if (changes !== "notified") return base;
  return {
    ...base,
    notify(query: unknown) {
      for (const tuple of compiled.tuplesOf(query)) resource.notify(tuple);
      if (meta === null) return;
      for (const tuple of meta.compiled.tuplesOf(query)) {
        meta.resource.notify(tuple);
      }
    },
  };
}

// ── External collections ───────────────────────────────────────────────
// A `liveCollection` whose rows live OUTSIDE Postgres (an in-memory list, a
// demo pack, a provider), served through the same minted descriptors a
// table-backed one is — so `useLive` reads it unchanged. The source answers
// each minted resource's question by hand:
//
// - a window collection: `window(q)` — the decoded window query `{ limit,
//   where?, orderBy, after?, until? }` → its rows, filtered, ordered and
//   cut by the source; `rows(ids)`; `groups?(q)`; `count(q)` exactly when
//   declared `count: true`;
// - an `all` collection: `all()` (every row, in the declared order) and
//   `rows(ids)`;
// - a lookup-only collection: `rows(ids)`.
//
// The window compiles to the runtime's external keyed window (its size and
// family from the collection's own codec), `:rows` to the external point arm
// (its ids from the point codec), `key` of an `all` collection to an external
// window holding the whole set, and `:groups` / `:count` to plain external
// push values. Every answer is checked against the declaration (the row
// schema, field by field; the ids; the size asked), and every window's rows
// are minted their `$key` — the one check a paged value's page runs
// (`mintRowKeys`). Nothing is routed: a change arrives as `notify` (D31).

/** How an external collection's rows change: a value's arms, never a snapshot. */
export type LiveCollectionChanges = Exclude<
  LiveValueChanges,
  { snapshot: unknown }
>;

/** An answer a source may compute synchronously or not. */
type Answer<T> = Promise<T> | T;

/**
 * What a source's answer is asked under. `signal` aborts once nobody is owed
 * the answer any more — every subscriber of the tuple left while it was
 * being computed (resource-runtime's `LoadRun.signal`). A source doing slow
 * or paced work (a provider's quota) passes it on and stops there, keeping
 * whatever it already stored. For a read nobody can abandon (a push re-read,
 * an HTTP read) it never aborts.
 */
export type LiveSourceRead = {
  /**
   * Why the answer is read. `"reader"`: somebody asked for it (a view opened,
   * a tab reconnected or reloaded, an HTTP read). `"change"`: the server
   * re-reads a tuple still open because of a change the source announced
   * (`notify`), or loads it for itself with no reader. A source that looks
   * for news on being read (Mail starts a sync step) does so for a reader
   * only: done for a change too, news that notifies starts the search again,
   * and one that keeps failing after it notified never ends. A reader who
   * joins a change's read in flight shares that read, so it is not told apart.
   */
  readonly cause: "reader" | "change";
  readonly signal: AbortSignal;
  /**
   * Say the answer is waiting on something outside this server (a provider's
   * per-minute quota), as a sentence a reader can show: every reader of the
   * tuple reads `loading` with that wait (`waiting`) instead of a bare
   * spinner, and a tab does not report it as an unanswered sub. `until`:
   * when the source expects the wait to end (epoch ms, an estimate — a
   * reader says "resumes in 18 s"). Returns the wait's end; one still open
   * when the answer lands ends with it. Told to the tuple's subscribers,
   * whoever's read it is (a subscription's, or an HTTP read they may join);
   * a no-op for a push re-read.
   *
   * A source doing paced work for a GROWTH read (a window with `after`: a
   * page past rows its reader already shows) treats the work that has added
   * nothing to the answer as background: it would land nowhere the reader
   * can see. The reader releases such a page once the list's end leaves the
   * screen (`signal`), so it also runs only while it is looked for. Mail's
   * fill maps it onto Gmail's speculative tier (report-1795741309-f9e293).
   */
  readonly wait: (on: string, opts?: { until?: number }) => () => void;
};

/** The signal of a read no one can abandon. */
const NEVER_CUT: AbortSignal = new AbortController().signal;
const NO_WAIT_END = () => {};
const NOBODY_SHOWN = () => NO_WAIT_END;
const sourceRead = (
  run:
    | {
        signal?: AbortSignal;
        wait?: (on: string, opts?: { until?: number }) => () => void;
      }
    | undefined,
): LiveSourceRead => ({
  // The runtime hands a signal to a reader's read, whatever its form, and to
  // no other (`LoadRun.signal`; an external source's reads never batch).
  cause: run?.signal === undefined ? "change" : "reader",
  signal: run?.signal ?? NEVER_CUT,
  wait: run?.wait ?? NOBODY_SHOWN,
});

/**
 * What an external source answers for a row: the row WITHOUT `$columns`. An
 * exposing collection's `$columns` is the fold of every exposure served on the
 * host (`LiveColumns.Expose`), as the SQL arm folds them — and an external
 * host serves none, so the served half adds `$columns: {}` itself (exactly the
 * SQL arm's row on a host with no exposing extension). A source can therefore
 * never spell another plugin's slice. A union's arm columns are `$columns`
 * too, but a union is refused (`arms: null`).
 */
export type ExternalSourceRow<Row> = typeof LIVE_COLUMNS_KEY extends keyof Row
  ? Omit<Row, typeof LIVE_COLUMNS_KEY>
  : Row;

/** The window collections an external source serves: single-table (no union). */
export type ExternalWindowCollection<
  Row,
  F,
  S extends string,
  Cn,
> = LiveCollection<Row, F, S> & {
  arms: null;
  count: Cn;
};

/**
 * An `all` collection an external source serves — keyed by one field: a
 * composite id (`compositeKey`) is a Postgres table's composite primary key,
 * served from the table (its parts routed off the change feed).
 */
export type ExternalAllCollection<Row> = LiveAllCollection<Row> & {
  id: keyof Row & string;
};

/** A lookup-only collection an external source serves. */
export type ExternalLookupCollection<Row> = LiveLookupCollection<Row>;

/** A sortable field whose row type is not text: its `$key` part needs `keyText`. */
type NonTextSortable<Row, S extends string> = {
  [K in S & keyof Row]: [Row[K]] extends [string | null] ? never : K;
}[S & keyof Row];

/** Per sortable field, the exact text a window's `$key` holds for its value. */
type KeyTextMap<Row, S extends string> = {
  [K in S & keyof Row]?: (value: Row[K]) => string | null;
};

/**
 * Every window mints each row's `$key` from its order fields' TEXT, whose
 * code-point order must be the source's order (a page is cut there, and the
 * served half checks every answer is in it). A text field is its own text; any
 * other sortable field needs `keyText.<field>` (tsc) — the source supplies the
 * precision, as Postgres `::text` does for a table (an instant at a fixed
 * precision, a zero-padded number).
 */
type KeyTextOption<Row, S extends string> = [NonTextSortable<Row, S>] extends [
  never,
]
  ? { keyText?: KeyTextMap<Row, S> }
  : {
      keyText: KeyTextMap<Row, S> & {
        [K in NonTextSortable<Row, S>]-?: (value: Row[K]) => string | null;
      };
    };

/** `count(q)` exactly when the collection is declared `count: true`. */
type CountOption<Cn> = [Cn] extends [null]
  ? { count?: never }
  : {
      /** How many rows match `q.where` — the window's rows, uncut and unlimited. */
      count: (q: LiveDecodedCountQuery, read: LiveSourceRead) => Answer<number>;
    };

/** What a `"notified"` collection's `whileSubscribed` is handed: the served collection's own `notify`. */
export type LiveCollectionNotify = (change?: LiveCollectionChange) => void;

/**
 * The change-signal hooks — a `"notified"` collection's only (tsc, and a
 * throw), with `serveValue`'s semantics:
 *
 * - `whileSubscribed(notify)` starts watching the source when the FIRST tuple
 *   of any minted resource (window, `:rows`, `:groups`, `:count`, `all`) is
 *   subscribed, and its returned stop runs when the LAST is released — one
 *   watcher for the whole collection, refcounted over every tuple, so a read
 *   that splits its pages never restarts it. `notify` is the served
 *   collection's own. An async start is awaited on the subscribe path (every
 *   tuple subscribed meanwhile waits for it too), and a release that arrives
 *   first stops it once it resolves.
 * - `throttleMs`: at most one flush per window for each minted resource (the
 *   runtime's `debounceMs`, per entry) — a burst of activity costs one re-read
 *   per window, not one per event.
 */
export type ChangeHooks<C> = ServedFor<
  C,
  {
    whileSubscribed?: (
      notify: LiveCollectionNotify,
    ) => StopFn | Promise<StopFn>;
    throttleMs?: number;
  },
  { whileSubscribed?: never; throttleMs?: never }
>;

/** What every external collection form takes. */
type ExternalCollectionBase<Row, C extends LiveCollectionChanges> = {
  /** The truth lives outside Postgres; a change arrives as `notify` (or never — `changes`). */
  source: "external";
  /**
   * How the rows change: `"notified"` — the served collection has `notify` —
   * or `{ immutable | fixed: { reason } }`, with none.
   */
  changes: C;
  /** The rows with these ids (any order; an id it cannot find is absent). */
  rows: (
    ids: readonly string[],
    read: LiveSourceRead,
  ) => Answer<readonly Row[]>;
} & ChangeHooks<C>;

/** An external window collection's answers (see the section header). */
export type ServeExternalWindowOptions<
  Row,
  F,
  S extends string,
  Cn,
  C extends LiveCollectionChanges,
> = ExternalCollectionBase<Row, C> & {
  /** The window `q` asks for: its rows matching `q.where`, in `q.orderBy` (the id breaking ties), inside `(q.after, q.until]`, at most `q.limit`. */
  window: (
    q: LiveDecodedQuery<S>,
    read: LiveSourceRead,
  ) => Answer<readonly Row[]>;
  /** The values `q.groupBy` takes over the rows matching `q.where`, with counts (and each group's total of `q.sum`, when it names a column) — ordered by `q.order`, then value; at most `q.limit`. Absent: `:groups` is not served. */
  groups?: (
    q: LiveDecodedGroupQuery<keyof F & string>,
    read: LiveSourceRead,
  ) => Answer<readonly LiveGroup<FilterScalar>[]>;
  /**
   * The windows an app's first frame reads, preloaded in that app's boot
   * snapshot from what the source already holds (`held(q)`, cache-only) —
   * see `core/internal/preload-windows.ts`. Served by the Bun host only (it
   * has the boot snapshot); another host refuses it.
   */
  preloadWindows?: LiveExternalPreloadWindows<Row, F, S>;
  all?: never;
} & CountOption<Cn> &
  KeyTextOption<Row, S> &
  TouchedOption<Row, S, C>;

/**
 * One held window a `notify({ ids })` asks the source about (`touched`): its
 * query and how far down its range its answers have reached — `end`, the
 * furthest last row of any full answer since it was held, or null when an
 * answer was short of `q.limit` (it reaches the range's end). Asked only for
 * a window that is not loading and none of whose answers since it was held
 * holds a changed id — those re-read without asking. (Every answer, not the
 * last: the one its readers were sent may be an earlier one — two loads in
 * flight, or a read its subscribers were not sent.)
 */
export interface LiveTouchedWindow<Row, S extends string> {
  q: LiveDecodedQuery<S>;
  end: Row | null;
}

/**
 * `touched(ids, windows)` — on a `"notified"` window collection, which held
 * windows a change to `ids` can still reach, one boolean per window, in
 * order: true when a changed row NOW belongs inside the window's range (it
 * entered — after `q.after`, up to `q.until`, and no further than `end`).
 * A window whose answers held a changed id (it left or changed in place), one
 * still loading, and one never answered re-read without asking. Called after the change is visible to the source's reads,
 * so `notify` only once the write landed. Absent: every window re-reads on
 * any `notify({ ids })` — one changed row costs a re-read of every open
 * window (report-1796235840-dq2qk4: 9 of 10 mail windows recomputed for
 * nothing). A throw re-reads every window asked, then surfaces.
 */
type TouchedOption<Row, S extends string, C> = ServedFor<
  C,
  {
    touched?: (
      ids: readonly string[],
      windows: readonly LiveTouchedWindow<Row, S>[],
    ) => Answer<readonly boolean[]>;
  },
  { touched?: never }
>;

/** An external `all` collection's answers: every row, in the declared order. */
export type ServeExternalAllOptions<
  Row,
  C extends LiveCollectionChanges,
> = ExternalCollectionBase<Row, C> & {
  all: (read: LiveSourceRead) => Answer<readonly Row[]>;
  window?: never;
  groups?: never;
  count?: never;
  keyText?: never;
  preloadWindows?: never;
};

/** An external lookup-only collection's one answer: rows by id. */
export type ServeExternalLookupOptions<
  Row,
  C extends LiveCollectionChanges,
> = ExternalCollectionBase<Row, C> & {
  all?: never;
  window?: never;
  groups?: never;
  count?: never;
  keyText?: never;
  preloadWindows?: never;
};

/**
 * A served external resource's public half — a fresh object, so a silent
 * collection's handles carry no working `notify` its type hides.
 */
export interface ServedExternalResource<T, P extends ResourceParams> {
  key: string;
  mode: ResourceMode;
  preload?: "boot" | "boot-and-keep";
  load(params: P): Promise<T>;
}

/**
 * A change to tell a `"notified"` external collection of: nothing (every
 * subscribed tuple of every minted resource re-reads), or the ids of the rows
 * that changed — then a `:rows` tuple re-reads only when its id set holds one
 * of them, a window only when its last answer holds one or the source's
 * `touched` says one entered it (without `touched`: every window), while
 * every `all`, `:groups` and `:count` tuple still re-reads (a changed row may
 * enter or leave any of them). A re-read that changes nothing ships an empty
 * delta.
 */
export interface LiveCollectionChange {
  ids: readonly string[];
}

/** What every served external collection carries. */
interface ServedExternalBase {
  source: "external";
  changes: LiveCollectionChanges;
  /** Every registered key, in mint order. */
  keys: string[];
  /** Every registered resource, in `keys` order — what a host declares. */
  resources: ServedExternalResource<unknown, ResourceParams>[];
}

/** `notify` on a `"notified"` collection, nothing on a silent one. */
type NotifyArm<C> = ServedFor<
  C,
  { notify(change?: LiveCollectionChange): void },
  unknown
>;

/** A served external window collection. */
export type ServedExternalWindow<
  Row,
  C extends LiveCollectionChanges = LiveCollectionChanges,
> = ServedExternalBase & {
  window: ServedExternalResource<Row[], LiveWindowParams>;
  rows: ServedExternalResource<Row[], PointParams>;
  /** `null` when served without `groups`. */
  groups: ServedExternalResource<
    LiveGroup<FilterScalar>[],
    LiveGroupParams
  > | null;
  /** `null` unless declared `count: true`. */
  count: ServedExternalResource<number, LiveCountParams> | null;
} & NotifyArm<C>;

/** A served external `all` collection. */
export type ServedExternalAll<
  Row,
  C extends LiveCollectionChanges = LiveCollectionChanges,
> = ServedExternalBase & {
  all: ServedExternalResource<Row[], Record<string, never>>;
  rows: ServedExternalResource<Row[], PointParams>;
} & NotifyArm<C>;

/** A served external lookup-only collection. */
export type ServedExternalLookup<
  Row,
  C extends LiveCollectionChanges = LiveCollectionChanges,
> = ServedExternalBase & {
  rows: ServedExternalResource<Row[], PointParams>;
} & NotifyArm<C>;

/**
 * Serve a `liveCollection` from an external source on `rt` (any host — the
 * table-backed arm is the Bun `serveCollection`'s). See the section header.
 *
 * ```ts
 * const served = serveCollectionOn(rt, orders, {
 *   source: "external",
 *   changes: "notified",
 *   window: (q) => store.window(q),          // filtered, ordered, cut, ≤ q.limit
 *   rows: (ids) => store.byIds(ids),
 *   groups: (q) => store.groups(q),          // optional
 * });
 * served.notify({ ids: ["o1"] });            // or notify(): every tuple
 * ```
 */
export function serveCollectionOn<
  Row,
  const C extends LiveCollectionChanges = "notified",
>(
  rt: LiveRuntime,
  collection: ExternalAllCollection<Row>,
  opts: ServeExternalAllOptions<ExternalSourceRow<NoInfer<Row>>, C>,
): ServedExternalAll<Row, C>;
export function serveCollectionOn<
  Row,
  const C extends LiveCollectionChanges = "notified",
>(
  rt: LiveRuntime,
  collection: ExternalLookupCollection<Row>,
  opts: ServeExternalLookupOptions<ExternalSourceRow<NoInfer<Row>>, C>,
): ServedExternalLookup<Row, C>;
export function serveCollectionOn<
  Row,
  F,
  S extends string,
  Cn,
  const C extends LiveCollectionChanges = "notified",
>(
  rt: LiveRuntime,
  collection: ExternalWindowCollection<Row, F, S, Cn>,
  opts: ServeExternalWindowOptions<
    ExternalSourceRow<NoInfer<Row>>,
    NoInfer<F>,
    NoInfer<S>,
    NoInfer<Cn>,
    C
  >,
): ServedExternalWindow<Row, C>;
export function serveCollectionOn(
  rt: LiveRuntime,
  collection: AnyCollection,
  opts: AnyExternalCollectionOptions,
): AnyServedExternal {
  if (opts.preloadWindows !== undefined) {
    // Only the Bun host has a boot snapshot to carry them.
    throw new Error(
      `serveCollectionOn("${collection.key}"): \`preloadWindows\` rides the worktree's boot snapshot — serve it with the Bun \`serveCollection\`.`,
    );
  }
  return compileExternalCollection(rt, collection, opts);
}

/** Every served form, erased — the implementation's view. */
export type AnyServedExternal = ServedExternalBase & {
  window?: ServedExternalResource<unknown[], LiveWindowParams>;
  all?: ServedExternalResource<unknown[], Record<string, never>>;
  rows: ServedExternalResource<unknown[], PointParams>;
  groups?: ServedExternalResource<
    LiveGroup<FilterScalar>[],
    LiveGroupParams
  > | null;
  count?: ServedExternalResource<number, LiveCountParams> | null;
  notify?: (change?: LiveCollectionChange) => void;
  /**
   * The window's app preload (`preloadWindows`), when served with one — what
   * the Bun host declares on the window's `Resource.Declare`.
   */
  windowAppPreload?: { tuples: () => Promise<LivePreloadedTuple[]> };
};

/** Every collection form, erased — the implementation's view. */
export type AnyCollection = {
  key: string;
  id: string;
  row: { safeParse(v: unknown): ZodSafeParse; shape: Record<string, unknown> };
  rowKeys: readonly string[];
  rows: KeyedResourceContract<unknown[], PointParams> & {
    point: { decode: (params: Record<string, string>) => string[] };
  };
  all?:
    | (KeyedResourceContract<unknown[], Record<string, never>> & {
        all: AllBound;
      })
    | undefined;
  window?: KeyedResourceContract<unknown[], LiveWindowParams> & {
    window: {
      decode: (params: Record<string, string>) => LiveDecodedQuery<string>;
      familyOf: (params: LiveWindowParams) => string;
    };
  };
  groups?: ResourceContract<unknown[], LiveGroupParams> & {
    groups: {
      decode: (params: Record<string, string>) => LiveDecodedGroupQuery<string>;
    };
  };
  count?: LiveCountDescriptor<Filterable> | null;
  filterable?: unknown;
  contributed?: boolean;
  scopedColumns?: boolean;
  arms?: unknown;
  exposes?: unknown;
  pushesEveryWrite?: boolean;
};

type ZodSafeParse =
  | { success: true }
  | {
      success: false;
      error: { issues: { path: PropertyKey[]; message: string }[] };
    };

/** Every external collection form's options, erased. */
export interface AnyExternalCollectionOptions {
  source: string;
  changes?: LiveCollectionChanges;
  rows: (
    ids: readonly string[],
    read: LiveSourceRead,
  ) => Answer<readonly unknown[]>;
  window?: (
    q: LiveDecodedQuery<string>,
    read: LiveSourceRead,
  ) => Answer<readonly unknown[]>;
  all?: (read: LiveSourceRead) => Answer<readonly unknown[]>;
  groups?: (
    q: LiveDecodedGroupQuery<string>,
    read: LiveSourceRead,
  ) => Answer<readonly LiveGroup<FilterScalar>[]>;
  count?: (q: LiveDecodedCountQuery, read: LiveSourceRead) => Answer<number>;
  keyText?: Record<string, ((value: unknown) => string | null) | undefined>;
  preloadWindows?: {
    windows: () => unknown;
    held: (
      q: LiveDecodedQuery<string>,
    ) => Answer<{ held: true; rows: readonly unknown[] } | { held: false }>;
  };
  // A method: each window overload's `touched` takes its own row type, which
  // the erased view must accept (method parameters are bivariant).
  touched?(
    ids: readonly string[],
    windows: readonly LiveTouchedWindow<unknown, string>[],
  ): Answer<readonly boolean[]>;
  whileSubscribed?: (notify: LiveCollectionNotify) => StopFn | Promise<StopFn>;
  throttleMs?: number;
}

/** The `changes` an external collection declares, checked for an untyped caller. */
function checkCollectionChanges(
  fail: (message: string) => never,
  changes: unknown,
): LiveCollectionChanges {
  if (changes === "notified") return changes;
  if (changes === undefined) {
    return fail(
      'an external collection must declare `changes` — "notified", or ' +
        "{ immutable | fixed: { reason } }.",
    );
  }
  const arms =
    typeof changes === "object" && changes !== null ? Object.keys(changes) : [];
  const arm = arms[0];
  const reason = (changes as Record<string, { reason?: unknown } | undefined>)[
    arm ?? ""
  ]?.reason;
  if (
    arms.length !== 1 ||
    (arm !== "immutable" && arm !== "fixed") ||
    typeof reason !== "string"
  ) {
    return fail(
      `\`changes\` ${JSON.stringify(changes)} is not "notified" or one of ` +
        "{ immutable | fixed: { reason } } (a collection is never a snapshot).",
    );
  }
  if (reason.trim() === "") {
    return fail(
      `\`changes.${arm}.reason\` is empty — say why this collection is never ` +
        "told of a change.",
    );
  }
  return changes as LiveCollectionChanges;
}

/**
 * How many ids a held window's answers may have named before it stops being
 * narrowed (every notify re-reads it): a long-held page with mail flowing
 * through it keeps memory bounded.
 */
const SEEN_MAX = 2000;

/** One registered resource and, on a `"notified"` collection, the tuples subscribed to it now. */
interface Registered {
  resource: ExternalResource<unknown, ResourceParams>;
  held: Map<string, ResourceParams>;
  /** A `:rows` tuple's ids — what a `notify({ ids })` narrows by. */
  idsOf?: (params: ResourceParams) => readonly string[];
  /** A window's narrowing by its last answer and the source's `touched`. */
  narrow?: WindowNarrowing;
}

/**
 * How a window resource narrows a `notify({ ids })`: `ask` answers null when
 * the tuple re-reads at once (loading, never answered, or its last answer
 * holds a changed id), else the window to ask `touched` about. `hold` /
 * `release` follow the tuple's subscription, so only held tuples keep a last
 * answer.
 */
export interface WindowNarrowing {
  hold(params: ResourceParams): void;
  release(params: ResourceParams): void;
  ask(
    params: ResourceParams,
    ids: ReadonlySet<string>,
  ): LiveTouchedWindow<unknown, string> | null;
  touched: (
    ids: readonly string[],
    windows: readonly LiveTouchedWindow<unknown, string>[],
  ) => Answer<readonly boolean[]>;
}

/**
 * What every registration of one external collection's minted resources
 * spreads into its `defineExternalResource` options: the subscribe hooks that
 * track its live tuples (a `"notified"` collection's only), the flush throttle
 * and the declared freshness.
 */
export interface ExternalCollectionCommon {
  onFirstSubscribe?: (params: ResourceParams) => void | Promise<void>;
  onLastUnsubscribe?: (params: ResourceParams) => void;
  debounceMs?: number;
  freshness: ReturnType<typeof freshnessOf>;
}

/** The change half of an external collection's options (see `ChangeHooks`), erased. */
export interface ExternalCollectionChangeOptions {
  changes?: LiveCollectionChanges;
  whileSubscribed?: (notify: LiveCollectionNotify) => StopFn | Promise<StopFn>;
  throttleMs?: number;
}

/**
 * How one external collection's minted resources are registered and told of a
 * change — shared by the external arm (`compileExternalCollection`) and the
 * SQL arm served off the change feed (the Bun `serveCollection` with
 * `changes`, `server/internal/serve-off-feed.ts`): every resource is
 * registered through `register` (handed the options to spread), and `seal`
 * builds the served collection's common half — its keys, its resources and,
 * on a `"notified"` collection, `notify`. Checks `changes` and the change
 * hooks for an untyped caller (`where` prefixes every error).
 */
export function externalCollectionRegistrar(
  where: string,
  opts: ExternalCollectionChangeOptions,
): {
  register: <T, P extends ResourceParams>(
    define: (common: ExternalCollectionCommon) => ExternalResource<T, P>,
    idsOf?: (params: ResourceParams) => readonly string[],
    narrow?: WindowNarrowing,
  ) => ServedExternalResource<T, P>;
  seal: () => ServedExternalBase & {
    notify?: (change?: LiveCollectionChange) => void;
  };
} {
  const fail = (message: string): never => {
    throw new Error(`${where}: ${message}`);
  };
  const changes = checkCollectionChanges(fail, opts.changes);
  const notified = changes === "notified";
  const freshness = freshnessOf(changes);
  // The change-signal hooks react to `notify`: a silent collection has none
  // (tsc); refused for a cast.
  const hookNames = (["whileSubscribed", "throttleMs"] as const).filter(
    (h) => opts[h] !== undefined,
  );
  if (!notified && hookNames.length > 0) {
    fail(
      `\`${hookNames.join("`, `")}\` reacts to a change signal, and a ` +
        `\`changes: ${JSON.stringify(changes)}\` collection has none — declare \`changes: "notified"\`.`,
    );
  }
  if (
    opts.whileSubscribed !== undefined &&
    typeof opts.whileSubscribed !== "function"
  ) {
    fail("`whileSubscribed` must be a function `(notify) => stop`.");
  }
  if (
    opts.throttleMs !== undefined &&
    !(Number.isFinite(opts.throttleMs) && opts.throttleMs > 0)
  ) {
    fail(
      `\`throttleMs\` ${JSON.stringify(opts.throttleMs)} is not a positive number of ms.`,
    );
  }
  /** Every minted resource's flush throttle (the runtime's per-entry `debounceMs`). */
  const throttle =
    opts.throttleMs !== undefined ? { debounceMs: opts.throttleMs } : {};

  const registered: Registered[] = [];

  // `whileSubscribed`: ONE watcher for the collection, refcounted over every
  // subscribed tuple of every minted resource — started by the first, stopped
  // by the last (`pairLifecycle` over the one collection-wide subject `{}`).
  // `notify` is bound by `seal`, once every resource is registered; a watcher
  // starts only once a tuple is subscribed, after that.
  let notifyCollection: LiveCollectionNotify | undefined;
  const whileSubscribed = opts.whileSubscribed;
  const watcher =
    whileSubscribed === undefined
      ? undefined
      : pairLifecycle<Record<string, never>>(() =>
          whileSubscribed((change) => {
            if (notifyCollection === undefined) {
              throw new Error(
                `${where}: notify used before the collection was registered.`,
              );
            }
            notifyCollection(change);
          }),
        );
  let heldTuples = 0;
  // The watcher's async start still resolving: a tuple subscribed meanwhile
  // waits for it too — the runtime reads a tuple only once its 0→1 hook
  // settles, so nothing is loaded before the source is watched.
  let starting: Promise<void> | undefined;
  const enter = (): void | Promise<void> => {
    heldTuples += 1;
    if (watcher === undefined) return;
    if (heldTuples > 1) return starting;
    const started = watcher.onFirstSubscribe({});
    if (started instanceof Promise) {
      // Settled either way: a failed start is reported on the first tuple's
      // subscribe path (the runtime awaits `started` itself).
      const settled = started.then(
        () => undefined,
        () => undefined,
      );
      starting = settled;
      void settled.then(() => {
        if (starting === settled) starting = undefined;
      });
    }
    return started;
  };
  const leave = (): void => {
    heldTuples -= 1;
    if (heldTuples === 0) watcher?.onLastUnsubscribe({});
  };

  const register = <T, P extends ResourceParams>(
    define: (common: ExternalCollectionCommon) => ExternalResource<T, P>,
    idsOf?: (params: ResourceParams) => readonly string[],
    narrow?: WindowNarrowing,
  ): ServedExternalResource<T, P> => {
    // The subscribe hooks tracking the resource's live tuples — only a
    // `"notified"` collection needs them.
    const held = new Map<string, ResourceParams>();
    const resource = define({
      ...(notified
        ? {
            onFirstSubscribe: (params: ResourceParams) => {
              const k = tupleKey(params);
              if (held.has(k)) return;
              held.set(k, params);
              narrow?.hold(params);
              return enter();
            },
            onLastUnsubscribe: (params: ResourceParams) => {
              if (held.delete(tupleKey(params))) {
                narrow?.release(params);
                leave();
              }
            },
          }
        : {}),
      ...throttle,
      freshness,
    });
    registered.push({
      resource: resource as unknown as ExternalResource<
        unknown,
        ResourceParams
      >,
      held,
      ...(idsOf !== undefined ? { idsOf } : {}),
      ...(narrow !== undefined && notified ? { narrow } : {}),
    });
    return {
      key: resource.key,
      mode: resource.mode,
      ...(resource.preload !== undefined ? { preload: resource.preload } : {}),
      load: (params: P) => resource.load(params),
    };
  };

  const seal = (): ServedExternalBase & {
    notify?: (change?: LiveCollectionChange) => void;
  } => {
    const resources = registered.map((r) => ({
      key: r.resource.key,
      mode: r.resource.mode,
      ...(r.resource.preload !== undefined
        ? { preload: r.resource.preload }
        : {}),
      load: (params: ResourceParams) => r.resource.load(params),
    }));
    const base: ServedExternalBase = {
      source: "external",
      changes,
      keys: registered.map((r) => r.resource.key),
      resources,
    };
    // No change signal ⇒ no `notify`, at runtime too.
    if (!notified) return base;
    const notify = (change?: LiveCollectionChange) => {
      const ids = change === undefined ? null : new Set(change.ids);
      for (const r of registered) {
        const asks: {
          params: ResourceParams;
          window: LiveTouchedWindow<unknown, string>;
        }[] = [];
        for (const params of r.held.values()) {
          if (ids !== null) {
            if (
              r.idsOf !== undefined &&
              !r.idsOf(params).some((id) => ids.has(id))
            ) {
              continue;
            }
            const window = r.narrow?.ask(params, ids) ?? null;
            if (window !== null) {
              asks.push({ params, window });
              continue;
            }
          }
          r.resource.notify(params);
        }
        if (asks.length > 0 && ids !== null) {
          // A rejection surfaces as an unhandled one (reported), once every
          // window asked has re-read.
          void askTouched(r, [...ids], asks);
        }
      }
    };
    notifyCollection = notify;
    return { ...base, notify };
  };

  return { register, seal };
}

/**
 * The windows `touched` says a change reached, re-read; every window asked
 * when it throws or answers the wrong count (then the error surfaces). A
 * window released meanwhile is not re-read.
 */
async function askTouched(
  r: Registered,
  ids: readonly string[],
  asks: readonly {
    params: ResourceParams;
    window: LiveTouchedWindow<unknown, string>;
  }[],
): Promise<void> {
  const reread = (params: ResourceParams) => {
    if (r.held.has(tupleKey(params))) r.resource.notify(params);
  };
  let answers: readonly boolean[];
  try {
    answers = await r.narrow!.touched(
      ids,
      asks.map((a) => a.window),
    );
  } catch (err) {
    for (const a of asks) reread(a.params);
    throw err;
  }
  if (answers.length !== asks.length) {
    for (const a of asks) reread(a.params);
    throw new Error(
      `touched(ids, windows) answered ${answers.length} booleans for ${asks.length} windows.`,
    );
  }
  asks.forEach((a, i) => {
    if (answers[i] === true) reread(a.params);
  });
}

/**
 * The external compilation, erased (see the section header) — what a host's
 * own typed overloads (the Bun `serveCollection`) dispatch to.
 */
export function compileExternalCollection(
  rt: LiveRuntime,
  collection: AnyCollection,
  opts: AnyExternalCollectionOptions,
): AnyServedExternal {
  const where = `serveCollection("${collection.key}")`;
  const fail = (message: string): never => {
    throw new Error(`${where}: ${message}`);
  };
  if (opts.source !== "external") {
    // Unreachable from typed code: `serveCollectionOn` serves the external arm.
    fail(
      `serveCollectionOn serves \`source: "external"\` — got ${JSON.stringify(opts.source)} (a table-backed collection is the Bun serveCollection's).`,
    );
  }
  // A union is typed away (`arms: null`) and refused against a cast; a column
  // scope, which no type tells apart, is refused here.
  if ((collection.arms ?? null) !== null) {
    fail(
      "a union collection (declared with `arms`) reads several tables — it has no external spelling.",
    );
  }
  if (collection.scopedColumns === true) {
    fail(
      "a `scopedColumns` collection folds scoped column sets from Postgres — it has no external spelling.",
    );
  }
  // A scoped `all` set (`all: { by }`) is typed away (`ExternalAllCollection`
  // is the param-less set): its scope compiles to SQL and to route matches,
  // which an external source has neither of.
  if (
    (collection.all as { all?: { by?: unknown } } | undefined)?.all?.by !==
    undefined
  ) {
    fail(
      "a scoped `all` collection (declared `all: { by }`) is served from Postgres — its scope compiles to SQL and to route matches; it has no external spelling.",
    );
  }
  // An exposing collection's rows carry the fold of the exposures served on
  // this host — none on an external one (`ExternalSourceRow`).
  const folds = (collection.exposes ?? null) !== null;
  const form =
    collection.all !== undefined
      ? "all"
      : collection.window !== undefined
        ? "window"
        : "lookup";
  // Each form takes exactly its answers (tsc); refused for a cast.
  const allowed: readonly string[] = {
    all: ["all"],
    window: [
      "window",
      "groups",
      "count",
      "keyText",
      "preloadWindows",
      "touched",
    ],
    lookup: [],
  }[form];
  const stray = (
    [
      "window",
      "all",
      "groups",
      "count",
      "keyText",
      "preloadWindows",
      "touched",
    ] as const
  )
    .filter((f) => opts[f] !== undefined && !allowed.includes(f))
    .map((f) => `\`${f}\``);
  if (stray.length > 0) {
    fail(
      `${stray.join(", ")} ${stray.length === 1 ? "is" : "are"} not answered by ${form === "lookup" ? "a lookup-only" : form === "all" ? "an `all`" : "a window"} collection.`,
    );
  }
  if (typeof opts.rows !== "function") fail("`rows(ids)` is required.");
  const reg = externalCollectionRegistrar(where, opts);

  /** One answer's rows, checked against the declaration and projected onto the row schema's keys. */
  const checkedRows = (
    what: string,
    answer: unknown,
    limit: number | null,
  ): Record<string, unknown>[] => {
    if (!Array.isArray(answer)) {
      fail(`${what} returned ${typeof answer}, not an array of rows.`);
    }
    const rows = answer as unknown[];
    if (limit !== null && rows.length > limit) {
      fail(`${what} returned ${rows.length} rows for at most ${limit}.`);
    }
    const seen = new Set<string>();
    return rows.map((source, i) => {
      if (
        folds &&
        typeof source === "object" &&
        source !== null &&
        LIVE_COLUMNS_KEY in source
      ) {
        fail(
          `${what} row ${i} carries "${LIVE_COLUMNS_KEY}" — an exposing collection's columns are the fold of the exposures served on the host (none on an external one), never the source's.`,
        );
      }
      const row: unknown =
        folds && typeof source === "object" && source !== null
          ? { ...source, [LIVE_COLUMNS_KEY]: {} }
          : source;
      const parsed = collection.row.safeParse(row);
      if (!parsed.success) {
        const issue = parsed.error.issues[0];
        fail(
          `${what} row ${i}: field "${issue?.path.map(String).join(".") ?? "?"}" — ${issue?.message ?? "invalid"}.`,
        );
      }
      const fields = row as Record<string, unknown>;
      const id = fields[collection.id];
      if (typeof id !== "string") {
        fail(
          `${what} row ${i}: the id "${collection.id}" is ${JSON.stringify(id)}, not a string.`,
        );
      }
      if (seen.has(id as string)) {
        fail(`${what} returned the id "${id as string}" twice.`);
      }
      seen.add(id as string);
      // The projection IS the row schema — exactly its keys, as a table's.
      const out: Record<string, unknown> = {};
      for (const k of collection.rowKeys) {
        if (k in fields) out[k] = fields[k];
      }
      // `rowKeys` are the author's fields; the fold rides beside them.
      if (folds) out[LIVE_COLUMNS_KEY] = {};
      return out;
    });
  };

  // ── :rows (every form) ──
  const pointDecode = collection.rows.point.decode;
  const rows = reg.register(
    (common) =>
      rt.defineExternalResource(collection.rows, {
        membership: { kind: "point", idsOf: (params) => pointDecode(params) },
        loader: async (params: PointParams, _ctx, run) => {
          const ids = pointDecode(params);
          const asked = new Set(ids);
          const out = checkedRows(
            "rows(ids)",
            await opts.rows(ids, sourceRead(run)),
            ids.length,
          );
          for (const row of out) {
            if (!asked.has(row[collection.id] as string)) {
              fail(
                `rows(ids) returned the id "${row[collection.id] as string}", which was not asked for.`,
              );
            }
          }
          return out;
        },
        ...common,
      }),
    (params) => pointDecode(params),
  );

  let served: Omit<
    AnyServedExternal,
    keyof ServedExternalBase | "notify" | "windowAppPreload"
  >;
  let windowAppPreloadOf: AnyServedExternal["windowAppPreload"];

  if (form === "all") {
    const allAnswer = opts.all;
    if (typeof allAnswer !== "function") fail("`all()` is required.");
    // The whole set is one keyed tuple `{}`: an external window as wide as
    // the set (no family — nothing derives from it), its change a re-read
    // diffed by key. Its contract is keyed, so it is never a plain value.
    // A capped set (`all: { max }`) is that wide and no wider: an answer past
    // the cap is a loud loader error, as a window's past `q.limit`.
    // A whole set (`unbounded: { reason, budget }`) is served past its
    // budget, and reported: every notify() re-reads the whole set, so its
    // growth cannot pass unseen.
    const bound = collection.all!.all;
    const max = bound.max ?? null;
    const all = reg.register((common) =>
      rt.defineExternalResource(
        collection.all as KeyedResourceContract<
          unknown[],
          Record<string, never>
        >,
        {
          membership: {
            kind: "window",
            limitOf: () => max ?? Number.MAX_SAFE_INTEGER,
          },
          loader: async (_params, _ctx, run) => {
            const out = checkedRows(
              "all()",
              await allAnswer!(sourceRead(run)),
              max,
            );
            checkSetBudget(collection.key, bound, {}, out.length);
            return out;
          },
          ...common,
        },
      ),
    );
    served = { all, rows };
  } else if (form === "window") {
    const windowAnswer = opts.window;
    if (typeof windowAnswer !== "function") fail("`window(q)` is required.");
    const descriptor = collection.window!;
    const codec = descriptor.window;
    const keyText = opts.keyText ?? {};
    // Fields sorting as people read them (`LiveField.textOrder`): their `$key`
    // part is the reading-order key, so the source answers in that order
    // (by `readingKey`) and every check compares it by code point.
    const readingFields = new Set(
      Object.values(
        (collection as { fields?: Record<string, LiveField> }).fields ?? {},
      )
        .filter((f) => f.textOrder === "reading")
        .map((f) => f.id),
    );
    for (const field of readingFields) {
      if (keyText[field] !== undefined) {
        fail(
          `keyText.${field}: "${field}" sorts in reading order, so its key is its reading-order key — drop keyText.`,
        );
      }
    }
    /** One window answer, checked against the declaration and its rows minted their `$key`. */
    const windowRows = (
      what: string,
      q: LiveDecodedQuery<string>,
      answer: unknown,
    ) => {
      const out = checkedRows(what, answer, q.limit);
      // The key: the order's parts, then the id unless the order names it.
      const named = q.orderBy.some(([c]) => c === collection.id);
      const dirs = dirsOf(q);
      return mintRowKeys(
        out,
        (row): LiveCutKey => [
          ...q.orderBy.map(([c]) =>
            c === collection.id
              ? (row[collection.id] as string)
              : partOf(row, c),
          ),
          ...(named ? [] : [row[collection.id] as string]),
        ],
        dirs,
        { after: q.after ?? null, until: q.until ?? null },
        (detail) => fail(`${what}: ${detail}`),
      );
    };
    /** A window key's directions: the order's, then the id's unless the order names it. */
    const dirsOf = (q: LiveDecodedQuery<string>): LiveKeyDirection[] => [
      ...q.orderBy.map(([, d]) => d),
      ...(q.orderBy.some(([c]) => c === collection.id)
        ? []
        : (["asc"] as const)),
    ];
    /** One order field's `$key` part: its text, or NULL. */
    const partOf = (row: Record<string, unknown>, field: string) => {
      const value = row[field];
      const toText = keyText[field];
      if (toText !== undefined) {
        const text = toText(value);
        if (text !== null && typeof text !== "string") {
          fail(
            `keyText.${field} returned ${JSON.stringify(text)}, not text or null.`,
          );
        }
        return text;
      }
      if (value === null || value === undefined) return null;
      if (typeof value === "string") {
        return readingFields.has(field) ? readingKey(value) : value;
      }
      return fail(
        `order field "${field}" of row "${row[collection.id] as string}" is ${typeof value} — ` +
          `pass \`keyText.${field}\`: its exact text, whose code-point order is its order.`,
      );
    };
    // `touched`: each held window's last answer and loads in flight, so a
    // `notify({ ids })` re-reads only the windows a changed row can reach.
    const touched = opts.touched;
    if (touched !== undefined && typeof touched !== "function") {
      fail("`touched` must be a function `(ids, windows) => boolean[]`.");
    }
    /**
     * Per held window tuple: loads in flight, every id any answer held since
     * it was held (null: none yet; past `SEEN_MAX`, never narrowed), and the
     * furthest end an answer reached (`"open"`: one was short of its limit,
     * or its last row has no key to compare).
     */
    const answered = new Map<
      string,
      {
        seen: Set<string> | null;
        end: Record<string, unknown> | "open" | null;
      }
    >();
    /**
     * Loads in flight per tuple, held or not: a release and re-hold during a
     * load must still see it loading (its answer may be what the re-held
     * subscription is sent).
     */
    const inFlight = new Map<string, number>();
    const record = (
      a: NonNullable<ReturnType<typeof answered.get>>,
      q: LiveDecodedQuery<string>,
      out: readonly Record<string, unknown>[],
    ) => {
      if (a.seen === null) a.seen = new Set();
      for (const row of out) a.seen.add(row[collection.id] as string);
      const lastRow = out.at(-1);
      const key = lastRow?.[LIVE_ROW_KEY];
      if (out.length < q.limit || typeof key !== "string") {
        a.end = "open";
        return;
      }
      if (a.end === "open") return;
      const prev = a.end?.[LIVE_ROW_KEY];
      if (
        a.end === null ||
        typeof prev !== "string" ||
        compareKeyParts(
          JSON.parse(key) as LiveCutKey,
          JSON.parse(prev) as LiveCutKey,
          dirsOf(q),
        ) > 0
      ) {
        a.end = lastRow!;
      }
    };
    const narrow: WindowNarrowing | undefined =
      touched === undefined
        ? undefined
        : {
            hold: (params) => {
              answered.set(tupleKey(params), { seen: null, end: null });
            },
            release: (params) => {
              answered.delete(tupleKey(params));
            },
            ask: (params, ids) => {
              const k = tupleKey(params);
              const a = answered.get(k);
              if (
                a === undefined ||
                (inFlight.get(k) ?? 0) > 0 ||
                a.seen === null ||
                a.seen.size > SEEN_MAX ||
                a.end === null
              ) {
                return null;
              }
              for (const id of ids) if (a.seen.has(id)) return null;
              return {
                q: codec.decode(params as LiveWindowParams),
                end: a.end === "open" ? null : a.end,
              };
            },
            touched,
          };
    const window = reg.register(
      (common) =>
        rt.defineExternalResource(descriptor, {
          // No mode: the window is keyed (its descriptor's `keyed`), sized and
          // familied by its own codec, as the paged value's pages are.
          membership: {
            kind: "window",
            limitOf: (params) => codec.decode(params).limit,
            familyOf: (params) => codec.familyOf(params as LiveWindowParams),
          },
          loader: async (params: LiveWindowParams, _ctx, run) => {
            const q = codec.decode(params);
            // Counted for every load; recorded into the entry held when it
            // lands (released: dropped; re-held meanwhile: the new one).
            const k = tupleKey(params);
            inFlight.set(k, (inFlight.get(k) ?? 0) + 1);
            try {
              const out = windowRows(
                "window(q)",
                q,
                await windowAnswer!(q, sourceRead(run)),
              );
              const a = answered.get(k);
              if (a !== undefined) record(a, q, out);
              return out;
            } finally {
              const n = (inFlight.get(k) ?? 1) - 1;
              if (n === 0) inFlight.delete(k);
              else inFlight.set(k, n);
            }
          },
          ...common,
        }),
      undefined,
      narrow,
    );
    // `preloadWindows`: the same tuples a reader subscribes, answered from
    // `held(q)` and checked and keyed exactly as `window(q)`'s answer.
    const preloadSpec = opts.preloadWindows;
    if (preloadSpec !== undefined) {
      if (typeof preloadSpec.held !== "function") {
        fail(
          "`preloadWindows.held(q)` is required — an external source's preload answers from what it already holds, never from its provider.",
        );
      }
      windowAppPreloadOf = windowAppPreload(
        where,
        descriptor.window as unknown as Parameters<typeof windowAppPreload>[1],
        preloadSpec,
        async (params) => {
          const q = codec.decode(params);
          const h = await preloadSpec.held(q);
          if (!h.held) return { held: false };
          return {
            held: true,
            value: windowRows("preloadWindows.held(q)", q, h.rows),
          };
        },
      );
    }

    let groups: AnyServedExternal["groups"] = null;
    const groupsAnswer = opts.groups;
    if (groupsAnswer !== undefined && collection.groups !== undefined) {
      const groupCodec = collection.groups.groups;
      groups = reg.register((common) =>
        rt.defineExternalResource(
          collection.groups as ResourceContract<
            LiveGroup<FilterScalar>[],
            LiveGroupParams
          > & { keyed?: never },
          {
            mode: "push",
            loader: async (params: LiveGroupParams, _ctx, run) => {
              const q = groupCodec.decode(params);
              return checkedGroups(
                fail,
                collection,
                q,
                await groupsAnswer(q, sourceRead(run)),
              );
            },
            ...common,
          },
        ),
      );
    }

    let count: AnyServedExternal["count"] = null;
    const countDescriptor = collection.count ?? null;
    if ((countDescriptor === null) !== (opts.count === undefined)) {
      // Unreachable from typed code (`CountOption`).
      fail(
        countDescriptor === null
          ? "`count` is served only for a collection declared `count: true`."
          : "the collection is declared `count: true` — serve it with `count(q)`.",
      );
    }
    const countAnswer = opts.count;
    if (countDescriptor !== null && countAnswer !== undefined) {
      count = reg.register((common) =>
        rt.defineExternalResource(
          countDescriptor as unknown as ResourceContract<
            number,
            LiveCountParams
          > & { keyed?: never },
          {
            mode: "push",
            loader: async (params: LiveCountParams, _ctx, run) => {
              const n = await countAnswer(
                countDescriptor.count.decode(params),
                sourceRead(run),
              );
              if (!Number.isSafeInteger(n) || n < 0) {
                fail(`count(q) returned ${JSON.stringify(n)}, not a count.`);
              }
              return n;
            },
            ...common,
          },
        ),
      );
    }
    served = { window, rows, groups, count };
  } else {
    served = { rows };
  }

  return {
    ...served,
    ...reg.seal(),
    ...(windowAppPreloadOf !== undefined
      ? { windowAppPreload: windowAppPreloadOf }
      : {}),
  };
}

/**
 * A grouping's answer, checked: at most `q.limit` groups, each a value the
 * row field can hold (NULL its own group) and a positive count, a finite
 * total exactly when the query sums a column, in the query's order — the
 * order a table's grouping has.
 */
function checkedGroups(
  fail: (message: string) => never,
  collection: AnyCollection,
  q: LiveDecodedGroupQuery<string>,
  answer: unknown,
): LiveGroup<FilterScalar>[] {
  if (!Array.isArray(answer)) {
    fail(`groups(q) returned ${typeof answer}, not an array of groups.`);
  }
  const groups = answer as LiveGroup<FilterScalar>[];
  if (groups.length > q.limit) {
    fail(`groups(q) returned ${groups.length} groups for at most ${q.limit}.`);
  }
  const field = collection.row.shape[q.groupBy] as
    { safeParse(v: unknown): ZodSafeParse } | undefined;
  const [measure, direction] = q.order;
  let previous: LiveGroup<FilterScalar> | null = null;
  return groups.map((g, i) => {
    if (!Number.isSafeInteger(g.count) || g.count <= 0) {
      fail(
        `groups(q) group ${i}: count ${JSON.stringify(g.count)} is not a positive count.`,
      );
    }
    if ((q.sum !== undefined) !== Number.isFinite(g.sum)) {
      fail(
        `groups(q) group ${i}: sum ${JSON.stringify(g.sum)} ${q.sum === undefined ? "for a query that sums nothing" : `is not a total of "${q.sum}"`}.`,
      );
    }
    if (previous !== null) {
      if (compareGroups(previous, g, q.order) > 0) {
        fail(
          `groups(q) is not ordered by ${measure} ${direction === "desc" ? "descending" : "ascending"}${measure === "value" ? "" : ", equal ones by value"} (group ${i}).`,
        );
      }
    }
    previous = g;
    if (g.value !== null && field !== undefined) {
      const parsed = field.safeParse(g.value);
      if (!parsed.success) {
        fail(
          `groups(q) group ${i}: ${JSON.stringify(g.value)} is not a value of field "${q.groupBy}" — ${parsed.error.issues[0]?.message ?? "invalid"}.`,
        );
      }
    }
    return {
      value: g.value,
      count: g.count,
      ...(g.sum === undefined ? {} : { sum: g.sum }),
    };
  });
}

// ── A host's typed external-arm surface ─────────────────────────────

/** A value served on the external arm with no change signal (immutable / fixed / snapshot). */
export type ExternalSilentValue<
  T,
  P extends Record<string, string>,
> = ServedValueBase<T, P> & {
  source: "external";
  changes: LiveValueChanges;
};

/**
 * The `notify` of a `"notified"` value with params `P`: `notify()` on a
 * param-less value (its one tuple, `{}`), `notify(params)` — required — on a
 * value declared with params. A param'd value has no no-argument spelling:
 * it would recompute the `{}` tuple, which no reader of a param'd value
 * subscribes, so the push reached nobody and nothing failed (the Slides pane
 * stayed on "Checking LibreOffice…", task-1797766094-afcd23). A value whose
 * params are all optional names its empty tuple explicitly: `notify({})`.
 * A param-less value's `P` is `Record<string, never>` (an index signature,
 * `string extends keyof P`); a declared one's keys are literal.
 */
export type NotifyByParams<P extends Record<string, string>> =
  string extends keyof P
    ? {
        /** The truth changed: recompute (and push) the value's one tuple. */
        notify(): void;
      }
    : {
        /** The truth changed: recompute (and push) this tuple. */
        notify(params: P): void;
        /**
         * The truth changed for tuples this change cannot name (a sweep, a
         * reconnect): recompute (and push) every tuple subscribed now.
         */
        notifyEverySubscribed(): void;
      };

/** A `changes: "notified"` external value: `notify(params)` recomputes (and pushes) that tuple — see {@link NotifyByParams}. */
export type ExternalNotifiedValue<
  T,
  P extends Record<string, string>,
> = ExternalSilentValue<T, P> & NotifyByParams<P>;

/** A `"notified"` external typed-query value: `notify(query)` reaches its question's tuple. */
export type ExternalNotifiedQueryValue<
  T,
  P extends Record<string, string>,
  Q,
> = ExternalSilentValue<T, P> & {
  notify(query: Q): void;
};

/** An external paged value declared `changes: { immutable | fixed }`: its pages and its meta sibling, no `notify`. */
export type ExternalSilentPagedValue<Item> = ServedValueBase<
  Item[],
  LivePagedParams
> & {
  source: "external";
  changes: LiveValueChanges;
  meta: ServedValueBase<unknown, LiveQueryParams> | null;
};

/** A `"notified"` external paged value: `notify(query)` reaches every subscribed page of the question and its meta. */
export type ExternalNotifiedPagedValue<Item, Q> =
  ExternalSilentPagedValue<Item> & {
    notify(query: Q): void;
  };
