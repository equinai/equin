/**
 * The DataView → live-window adapter (`useLiveSource`) over a real
 * `createLiveStateHarness` (a real client and its QueryClient): which window tuple a view state lowers
 * to (the tuple the scroll subscribes, read back from the query cache), and
 * how the scroll maps onto what the body renders.
 *
 * - the lowering: field id → column rename, the source's scope ANDed first,
 *   the search debounced, a duplicate order column dropped;
 * - a one-bucket-per-value grouping prepends its column and orders sections by
 *   appearance; a bucketed one neither prepends nor reorders;
 * - a saved rule on a field that does not resolve is pending while the
 *   deferred tier loads, and the error arm once it settled;
 * - the skeleton until the head settles, then an empty set is empty;
 * - the paging: `canGrow` / `complete` from the scroll;
 * - a failed head read is the body's read-error arm: the failure with Retry,
 *   whose click re-reads the head (never a bare "Couldn't load" line).
 */

import type { DataViewId } from "../../core";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock(
  "@plugins/primitives/plugins/log-channels/web",
  async (importOriginal) => ({
    ...(await importOriginal<object>()),
    clientLog: () => {},
  }),
);

import {
  act,
  cleanup,
  fireEvent,
  render,
  renderHook,
  screen,
  waitFor,
} from "@testing-library/react";
import type { QueryClient } from "@tanstack/react-query";
import { useEffect, type ReactNode } from "react";
import { boolField } from "@plugins/fields/plugins/bool/plugins/config/core";
import { dateField } from "@plugins/fields/plugins/date/plugins/config/core";
import { stringListField } from "@plugins/fields/plugins/string-list/plugins/config/core";
import { textField } from "@plugins/fields/plugins/text/plugins/config/core";
import {
  markDeferredLoadComplete,
  PluginProvider,
} from "@plugins/framework/plugins/web-sdk/core";
import { resetDeferredLoadStateForTests } from "@plugins/framework/plugins/web-sdk/core/testing";
import {
  ResourceError,
  queryKeyFor,
} from "@plugins/network/plugins/live/plugins/live-state/web";
import {
  createLiveStateHarness,
  type LiveStateHarness,
} from "@plugins/network/plugins/live/plugins/live-state/web/testing";
import {
  liveCollection,
  type LiveGroupOrder,
  type LiveQuery,
  type LiveWhere,
  type LiveWindowBounds,
} from "@plugins/network/plugins/live/core";
import {
  and,
  canonicalizeFilter,
  clause,
  or,
  type Filter,
} from "@plugins/network/plugins/live/plugins/filter/core";
import {
  type FieldDef,
  type FieldGrouping,
  type FilterOperatorSet,
  type LiveDataSource,
  type SearchScope,
  type ViewState,
} from "../../core";
import { KeepScope } from "@plugins/primitives/plugins/kept-state/web";
import { liveDataSource } from "../internal/live-data-source";
import { liveGroupLowering, resolveLiveFields } from "../internal/live-fields";
import {
  useLiveSource,
  type FlatSourceView,
  type SectionedSourceView,
  type SourceView,
} from "../internal/live-source";
import { UnavailableSortRuleError } from "../internal/live-filter";
import { resolveBodyState } from "../internal/body-state";
import { BodyFallback } from "../components/body-fallback";

type Thread = {
  id: string;
  subject: string;
  /** Sorts, but no grouping can count it (not filterable). */
  folder: string;
  labelIds: string[];
  unread: boolean;
  lastMessageAt: Date;
};

let n = 0;
const threads = (options: { count?: true } = {}) =>
  liveCollection(`test.data-view.live-adapter-${n++}`, {
    fields: {
      subject: textField({ label: "Subject" }),
      labelIds: stringListField({ label: "Labels" }),
      unread: boolField({ label: "Unread" }),
      lastMessageAt: dateField({ label: "Last message" }),
    },
    // Sorts, but is not listed — so not filterable and no grouping can count it.
    carry: { fields: { id: textField(), folder: textField() } },
    id: "id",
    sortable: ["subject", "lastMessageAt", "folder"],
    default: { orderBy: [["lastMessageAt", "desc"]], limit: 2 },
    maxLimit: 6,
    ...options,
  });
type C = ReturnType<typeof threads>;

/** Operator sets reduced to what the lowering reads: a domain and one operator. */
const SETS: Record<string, FilterOperatorSet> = {
  text: {
    match: "text",
    domain: "text",
    operators: [
      {
        id: "is",
        label: "is",
        hasValue: true,
        ops: ["eq"],
        lower: (operand, ctx) =>
          typeof operand === "string" && operand !== ""
            ? clause(ctx.column, "eq", operand)
            : undefined,
      },
    ],
  },
  tags: {
    match: "tags",
    domain: "stringArray",
    operators: [
      {
        id: "has-any",
        label: "has any",
        hasValue: true,
        ops: ["hasAny"],
        lower: (operand, ctx) =>
          Array.isArray(operand) && operand.length > 0
            ? clause(ctx.column, "hasAny", operand as string[])
            : undefined,
      },
    ],
  },
  bool: { match: "bool", domain: "boolean", operators: [] },
  date: { match: "date", domain: "instant", operators: [] },
};
const resolveOperatorSet = (type: string) => SETS[type];

const PER_VALUE: FieldGrouping = {
  id: "value",
  label: "Value",
  ownOrder: () => "declared",
  oneBucketPerValue: true,
  plan: () => (v) => ({ key: String(v), label: String(v), order: 0 }),
};
const BY_DAY: FieldGrouping = {
  id: "day",
  label: "Day",
  ownOrder: () => "declared",
  plan: () => (v) => ({ key: String(v), label: String(v), order: 0 }),
};
/** One section per value, in the values' own order: what the server can page by. */
const IN_VALUE_ORDER: FieldGrouping = {
  ...PER_VALUE,
  id: "in-order",
  ownOrder: () => "value",
  // An ordinal that disagrees with the server's order: the page must not use it.
  plan: () => (v) => ({
    key: String(v),
    label: String(v),
    order: -String(v).charCodeAt(1),
  }),
};
const resolveGrouping = (_type: string, groupingId: string) =>
  groupingId === "day"
    ? BY_DAY
    : groupingId === "in-order"
      ? IN_VALUE_ORDER
      : PER_VALUE;

function fieldsOf(c: C): FieldDef<Thread>[] {
  return [
    { id: "subject", label: "Subject", type: "text", value: (t) => t.subject },
    { id: "folder", label: "Folder", type: "text", value: (t) => t.folder },
    {
      id: "labels",
      label: "Labels",
      type: "tags",
      values: (t) => t.labelIds,
      column: c.column("labelIds"),
    },
    { id: "unread", label: "Unread", type: "bool", value: (t) => t.unread },
    {
      id: "lastMessageAt",
      label: "Last message",
      type: "date",
      value: (t) => t.lastMessageAt,
    },
  ];
}

const baseState: ViewState = { sort: [], filter: null, query: "" };
const NO_COLLAPSED: ReadonlySet<string> = new Set();

/** The flat arm of a source view — the one a scroll over the whole query reads. */
function flat<T>(view: SourceView<T> | null): FlatSourceView<T> {
  if (view?.kind !== "flat")
    throw new Error(`expected a flat view, got ${view?.kind}`);
  return view;
}

/**
 * The harness's wrapper under an empty plugin registry: the body reads slot
 * contributions (field presentations) on every live source.
 */
function Provided(props: { live: LiveStateHarness; children: ReactNode }) {
  return (
    <PluginProvider plugins={[]}>
      <props.live.Wrapper>{props.children}</props.live.Wrapper>
    </PluginProvider>
  );
}
function providedBy(live: LiveStateHarness) {
  return function Wrap({ children }: { children: ReactNode }) {
    return <Provided live={live}>{children}</Provided>;
  };
}

function mount(
  live: LiveStateHarness,
  c: C,
  initial: {
    state: ViewState;
    scoped?: boolean;
    awaiting?: boolean;
    /** The source declares a `searchEverywhere` over `labelIds hasNone [SPAM]`. */
    everywhere?: boolean;
    searchScope?: SearchScope;
    /** The view's headed fold (`FoldByHeadRule`), by field ids. */
    foldHead?: { by: string; head: string };
  },
) {
  const all = liveDataSource(c, {
    searchable: ["subject"],
    ...TEST_SURFACE,
    ...(initial.everywhere === true
      ? {
          searchEverywhere: {
            where: clause("labelIds", "hasNone", ["SPAM"]),
            label: "All threads",
          },
        }
      : {}),
  });
  const source = initial.awaiting
    ? all.awaitingScope(["unread"])
    : initial.scoped
      ? all.scoped({ where: { unread: true } })
      : all;
  const fields = fieldsOf(c);
  const plan = resolveLiveFields(fields, source, resolveOperatorSet, "host");
  vi.spyOn(live.notifications, "hasEverBeenReady").mockReturnValue(true);
  const rendered = renderHook(
    (p: { state: ViewState }) =>
      useLiveSource<Thread>({
        source,
        collection: source.collection,
        plan,
        fields,
        state: p.state,
        resolveOperatorSet,
        resolveGrouping,
        now: 0,
        collapsedSections: NO_COLLAPSED,
        sectionsKeep: null,
        searchScope: initial.searchScope ?? "everywhere",
        ...(initial.foldHead !== undefined
          ? { foldHead: initial.foldHead }
          : {}),
      }),
    { wrapper: providedBy(live), initialProps: { state: initial.state } },
  );
  return rendered;
}

/** The window tuples of `c` the cache holds (one per subscribed segment). */
function tuples(client: QueryClient, c: C): unknown[] {
  return client
    .getQueryCache()
    .findAll()
    .filter((q) => (q.queryKey as unknown[])[0] === c.key)
    .map((q) => (q.queryKey as unknown[])[1] ?? {});
}
const expectTuple = (
  client: QueryClient,
  c: C,
  query: LiveQuery<C["filterable"], "subject" | "lastMessageAt" | "folder">,
) => expect(tuples(client, c)).toContainEqual(c.window.window.encode(query));

const wire = (ids: number[]) =>
  ids.map((i) => ({
    id: `t${i}`,
    subject: `s${i}`,
    folder: "inbox",
    labelIds: [],
    unread: true,
    lastMessageAt: new Date(i * 1000),
    $key: JSON.stringify([String(i), `t${i}`]),
  }));

beforeEach(() => resetDeferredLoadStateForTests());
afterEach(() => {
  cleanup();
  resetDeferredLoadStateForTests();
});

describe("useLiveSource — lowering", () => {
  it("renames a field onto its column, ANDs the scope first, and sorts by columns", () => {
    const c = threads();
    const live = createLiveStateHarness();
    const client = live.queryClient;
    mount(live, c, {
      scoped: true,
      state: {
        ...baseState,
        sort: [{ fieldId: "subject", direction: "asc" }],
        filter: {
          kind: "group",
          id: "g",
          conjunction: "and",
          children: [
            {
              kind: "rule",
              id: "r",
              fieldId: "labels",
              operatorId: "has-any",
              value: ["INBOX"],
            },
          ],
        },
      },
    });
    expectTuple(client, c, {
      where: and(
        clause("unread", "eq", true),
        clause("labelIds", "hasAny", ["INBOX"]),
      ),
      orderBy: [["subject", "asc"]],
      limit: 2,
    });
  });

  it("says what it reads: the view's filter and search without the source's scope, and its whole order", () => {
    const c = threads();
    const live = createLiveStateHarness();
    const { result } = mount(live, c, {
      scoped: true,
      state: {
        ...baseState,
        query: "hello",
        sort: [
          { fieldId: "folder", direction: "asc" },
          { fieldId: "lastMessageAt", direction: "desc" },
        ],
        filter: {
          kind: "group",
          id: "g",
          conjunction: "and",
          children: [
            {
              kind: "rule",
              id: "r",
              fieldId: "labels",
              operatorId: "has-any",
              value: ["INBOX"],
            },
          ],
        },
      },
    });
    expect(result.current?.read).toEqual({
      kind: "ready",
      viewWhere: canonicalizeFilter(
        and(
          clause("labelIds", "hasAny", ["INBOX"]),
          or(clause("subject", "contains", "hello")),
        ),
        c.filterable,
      ),
      orderBy: [
        ["folder", "asc"],
        ["lastMessageAt", "desc"],
      ],
    });
  });

  it("a view narrowing nothing reads its source's default order; one not known yet is loading", () => {
    const c = threads();
    const live = createLiveStateHarness();
    const { result } = mount(live, c, { scoped: true, state: baseState });
    expect(result.current?.read).toEqual({
      kind: "ready",
      viewWhere: undefined,
      orderBy: c.window.window.defaultOrderBy,
    });
    cleanup();
    const awaiting = mount(createLiveStateHarness(), c, {
      awaiting: true,
      state: baseState,
    });
    expect(awaiting.result.current?.read).toEqual({ kind: "loading" });
  });

  it("debounces the search, and a search-only change keeps the previous rows until the new head settles", async () => {
    const c = threads();
    const live = createLiveStateHarness();
    const client = live.queryClient;
    const { result, rerender } = mount(live, c, { state: baseState });
    act(() => {
      client.setQueryData(queryKeyFor(c.key, { limit: "2" }), wire([1]));
    });
    await waitFor(() => expect(result.current!.loading).toBe(false));

    rerender({ state: { ...baseState, query: "hello" } });
    // Not yet: the keystroke has not settled.
    expect(tuples(client, c)).toHaveLength(1);
    const searched = c.window.window.encode({
      where: or(clause("subject", "contains", "hello")),
      limit: 2,
    });
    await waitFor(() => expect(tuples(client, c)).toContainEqual(searched), {
      timeout: 1000,
    });
    // The previous rows stay on screen, never the skeleton.
    expect(result.current!.loading).toBe(false);
    expect(result.current!.rows.map((r) => r.id)).toEqual(["t1"]);
    act(() => {
      client.setQueryData(queryKeyFor(c.key, searched), []);
    });
    await waitFor(() => expect(result.current!.rows).toEqual([]));
    expect(result.current!.loading).toBe(false);
  });

  it("a headed fold is the read's: asked, and said (`foldsHeads`), only while the debounced search is empty", async () => {
    const c = threads();
    const live = createLiveStateHarness();
    const client = live.queryClient;
    const foldHead = { by: "subject", head: "unread" };
    const { result, rerender } = mount(live, c, {
      state: baseState,
      everywhere: true,
      foldHead,
    });
    const heads = or(
      clause("subject", "isEmpty"),
      clause("unread", "eq", true),
    );
    expect(tuples(client, c)).toContainEqual(
      c.window.window.encode({
        where: and(heads) as LiveWhere<C["filterable"]>,
        limit: 2,
      }),
    );
    expect(result.current!.foldsHeads).toBe(true);

    // A keystroke: until the search settles the read is still the fold's,
    // and says so.
    rerender({ state: { ...baseState, query: "hello" } });
    expect(result.current!.foldsHeads).toBe(true);
    const searched = c.window.window.encode({
      where: and(
        clause("labelIds", "hasNone", ["SPAM"]),
        or(clause("subject", "contains", "hello")),
      ),
      limit: 2,
    });
    await waitFor(() => expect(tuples(client, c)).toContainEqual(searched), {
      timeout: 1000,
    });
    expect(result.current!.foldsHeads).toBe(false);
    act(() => {
      client.setQueryData(queryKeyFor(c.key, searched), wire([7]));
    });
    await waitFor(() =>
      expect(result.current!.rows.map((r) => r.id)).toEqual(["t7"]),
    );

    // The search cleared: until the debounce the rows are still the
    // search's (headless), so the read does not say it folds — the host
    // draws no fold over them (report-1796990009-gotgo5).
    rerender({ state: baseState });
    expect(result.current!.foldsHeads).toBe(false);
    expect(result.current!.rows.map((r) => r.id)).toEqual(["t7"]);
    await waitFor(() => expect(result.current!.foldsHeads).toBe(true), {
      timeout: 1000,
    });
    // Folding again starts the read over: no search row is held under it.
    expect(result.current!.rows.map((r) => r.id)).not.toContain("t7");
  });

  describe("search everywhere (`searchEverywhere`)", () => {
    const inboxFilter: ViewState["filter"] = {
      kind: "group",
      id: "g",
      conjunction: "and",
      children: [
        {
          kind: "rule",
          id: "r",
          fieldId: "labels",
          operatorId: "has-any",
          value: ["INBOX"],
        },
      ],
    };

    it("a search everywhere drops the view's filter for the source's everywhere, keeping the scope and sort", () => {
      const c = threads();
      const live = createLiveStateHarness();
      mount(live, c, {
        scoped: true,
        everywhere: true,
        searchScope: "everywhere",
        state: {
          ...baseState,
          sort: [{ fieldId: "subject", direction: "asc" }],
          filter: inboxFilter,
          query: "hello",
        },
      });
      expectTuple(live.queryClient, c, {
        where: and(
          clause("unread", "eq", true),
          clause("labelIds", "hasNone", ["SPAM"]),
          or(clause("subject", "contains", "hello")),
        ),
        orderBy: [["subject", "asc"]],
        limit: 2,
      });
    });

    it("a search restricted to the view keeps the view's filter", () => {
      const c = threads();
      const live = createLiveStateHarness();
      mount(live, c, {
        scoped: true,
        everywhere: true,
        searchScope: "view",
        state: { ...baseState, filter: inboxFilter, query: "hello" },
      });
      expectTuple(live.queryClient, c, {
        where: and(
          clause("unread", "eq", true),
          clause("labelIds", "hasAny", ["INBOX"]),
          or(clause("subject", "contains", "hello")),
        ),
        limit: 2,
      });
    });

    it("no query reads the view, whatever the scope", () => {
      const c = threads();
      const live = createLiveStateHarness();
      mount(live, c, {
        everywhere: true,
        searchScope: "everywhere",
        state: { ...baseState, filter: inboxFilter },
      });
      expectTuple(live.queryClient, c, {
        where: and(clause("labelIds", "hasAny", ["INBOX"])),
        limit: 2,
      });
    });

    it("a view rule the source cannot run refuses nothing while searching everywhere", () => {
      markDeferredLoadComplete();
      const c = threads();
      const live = createLiveStateHarness();
      const { result } = mount(live, c, {
        everywhere: true,
        searchScope: "everywhere",
        state: {
          ...baseState,
          query: "hello",
          filter: {
            kind: "group",
            id: "g",
            conjunction: "and",
            children: [
              {
                kind: "rule",
                id: "r",
                fieldId: "gone",
                operatorId: "has-any",
                value: ["x"],
              },
            ],
          },
        },
      });
      expect(result.current!.error).toBeNull();
      expectTuple(live.queryClient, c, {
        where: and(
          clause("labelIds", "hasNone", ["SPAM"]),
          or(clause("subject", "contains", "hello")),
        ),
        limit: 2,
      });
    });

    it("a source without searchEverywhere searches in the view", () => {
      const c = threads();
      const live = createLiveStateHarness();
      mount(live, c, {
        searchScope: "everywhere",
        state: { ...baseState, filter: inboxFilter, query: "hello" },
      });
      expectTuple(live.queryClient, c, {
        where: and(
          clause("labelIds", "hasAny", ["INBOX"]),
          or(clause("subject", "contains", "hello")),
        ),
        limit: 2,
      });
    });
  });

  it("a one-bucket-per-value grouping over a column no grouping counts leads the order (the default after it), sections by appearance", () => {
    const c = threads();
    const live = createLiveStateHarness();
    const client = live.queryClient;
    const { result } = mount(live, c, {
      state: {
        ...baseState,
        groupBy: { fieldId: "folder", groupingId: "value" },
      },
    });
    expectTuple(client, c, {
      orderBy: [
        ["folder", "asc"],
        ["lastMessageAt", "desc"],
      ],
      limit: 2,
    });
    expect(flat(result.current).sectionOrder).toBe("appearance");
  });

  it("a grouped column the sort already names is not named twice", () => {
    const c = threads();
    const live = createLiveStateHarness();
    const client = live.queryClient;
    mount(live, c, {
      state: {
        ...baseState,
        sort: [
          { fieldId: "lastMessageAt", direction: "asc" },
          { fieldId: "folder", direction: "desc" },
        ],
        groupBy: { fieldId: "folder", groupingId: "value" },
      },
    });
    expectTuple(client, c, {
      orderBy: [
        ["folder", "desc"],
        ["lastMessageAt", "asc"],
      ],
      limit: 2,
    });
  });

  it("a bucketed grouping neither prepends nor reorders the user's sort", () => {
    const c = threads();
    const live = createLiveStateHarness();
    const client = live.queryClient;
    const { result } = mount(live, c, {
      state: {
        ...baseState,
        sort: [{ fieldId: "subject", direction: "asc" }],
        groupBy: { fieldId: "lastMessageAt", groupingId: "day" },
      },
    });
    expectTuple(client, c, { orderBy: [["subject", "asc"]], limit: 2 });
    expect(flat(result.current).sectionOrder).toBe("bucket");
  });
});

describe("useLiveSource — states", () => {
  it("a scope not known yet reads nothing and is the loading state", () => {
    const c = threads();
    const live = createLiveStateHarness();
    const client = live.queryClient;
    const { result } = mount(live, c, { awaiting: true, state: baseState });
    expect(result.current?.loading).toBe(true);
    expect(result.current?.rows).toEqual([]);
    expect(tuples(client, c)).toEqual([]);
  });

  it("a saved sort on a field that does not resolve is pending before the deferred tier settles, the error arm after", async () => {
    const c = threads();
    const live = createLiveStateHarness();
    const client = live.queryClient;
    const { result } = mount(live, c, {
      state: {
        ...baseState,
        sort: [{ fieldId: "playCount", direction: "desc" }],
      },
    });
    expect(result.current!.loading).toBe(true);
    expect(result.current!.error).toBeNull();
    expect(tuples(client, c)).toHaveLength(0);
    act(() => markDeferredLoadComplete());
    await waitFor(() =>
      expect(result.current!.error).toBeInstanceOf(UnavailableSortRuleError),
    );
    expect(result.current!.loading).toBe(false);
  });

  it("the skeleton until the head settles; an empty head is the empty state", async () => {
    const c = threads();
    const live = createLiveStateHarness();
    const client = live.queryClient;
    const { result } = mount(live, c, { state: baseState });
    expect(result.current!.loading).toBe(true);
    act(() => {
      client.setQueryData(queryKeyFor(c.key, { limit: "2" }), []);
    });
    await waitFor(() => expect(result.current!.loading).toBe(false));
    expect(result.current!.rows).toEqual([]);
    expect(flat(result.current).paging.complete).toBe(true);
  });

  it("the paging can grow while the scroll can", async () => {
    const c = threads();
    const live = createLiveStateHarness();
    const client = live.queryClient;
    const { result } = mount(live, c, { state: baseState });
    act(() => {
      client.setQueryData(queryKeyFor(c.key, { limit: "2" }), wire([1, 2]));
    });
    await waitFor(() => expect(flat(result.current).paging.canGrow).toBe(true));
    expect(flat(result.current).paging.complete).toBe(false);
    expect(result.current!.rows.map((r) => r.id)).toEqual(["t1", "t2"]);
    // `$key` never reaches the view.
    expect(Object.keys(result.current!.rows[0]!)).not.toContain("$key");
  });
});

/**
 * The body's path for a live source, minus the views: the adapter's answer,
 * `resolveBodyState`, and what renders in place of the view.
 */
function LiveBody(props: {
  source: LiveDataSource<Thread>;
  fields: FieldDef<Thread>[];
}) {
  const plan = resolveLiveFields(
    props.fields,
    props.source,
    resolveOperatorSet,
    "host",
  );
  const origin = useLiveSource<Thread>({
    source: props.source,
    collection: props.source.collection,
    plan,
    fields: props.fields,
    state: baseState,
    resolveOperatorSet,
    resolveGrouping,
    now: 0,
    collapsedSections: NO_COLLAPSED,
    sectionsKeep: null,
    searchScope: "view",
  });
  const state = resolveBodyState({
    server: origin,
    readiness: undefined,
    readFields: [],
    unavailable: { filter: [], fold: [], sort: [] },
    deferredComplete: true,
  });
  return state.kind === "view" ? (
    <ul>
      {origin!.rows.map((r) => (
        <li key={r.id}>{r.subject}</li>
      ))}
    </ul>
  ) : (
    <BodyFallback
      state={state}
      errorState={undefined}
      loadingState={<p>loading</p>}
      loadingVariant={undefined}
      loadingCount={undefined}
      onRemoveRules={() => {}}
    />
  );
}

describe("useLiveSource — a failed head read", () => {
  it("renders the read's failure with Retry, and Retry re-reads the head", async () => {
    const c = threads();
    const live = createLiveStateHarness();
    const client = live.queryClient;
    const source = liveDataSource(c, {
      searchable: ["subject"],
      ...TEST_SURFACE,
    });
    const notifications = live.notifications;
    vi.spyOn(notifications, "hasEverBeenReady").mockReturnValue(true);
    render(
      <Provided live={live}>
        <LiveBody source={source} fields={fieldsOf(c)} />
      </Provided>,
    );
    expect(screen.getByText("loading")).toBeTruthy();

    const head = queryKeyFor(c.key, { limit: "2" });
    const fetch = vi
      .spyOn(notifications, "fetchOverHttp")
      .mockRejectedValueOnce(new Error("boom"));
    await act(async () => {
      await expect(
        client.getQueryCache().find({ queryKey: head, exact: true })!.fetch(),
      ).rejects.toThrow("boom");
    });
    // The read's own failure, typed — not a bare server-error line.
    await waitFor(() => expect(screen.getByText(/boom/)).toBeTruthy());
    const retry = screen.getByRole("button", { name: "Retry" });

    fetch.mockResolvedValueOnce(wire([1, 2]));
    await act(async () => {
      fireEvent.click(retry);
      await Promise.resolve();
    });
    await waitFor(() => expect(screen.getByText("s1")).toBeTruthy());
    expect(screen.queryByRole("button", { name: "Retry" })).toBeNull();
  });

  it("the adapter hands the head failure over as a read error, not a query error", async () => {
    const c = threads();
    const live = createLiveStateHarness();
    const client = live.queryClient;
    const { result } = mount(live, c, { state: baseState });
    const notifications = live.notifications;
    vi.spyOn(notifications, "fetchOverHttp").mockRejectedValueOnce(
      new Error("boom"),
    );
    await act(async () => {
      await expect(
        client
          .getQueryCache()
          .find({ queryKey: queryKeyFor(c.key, { limit: "2" }), exact: true })!
          .fetch(),
      ).rejects.toThrow("boom");
    });
    await waitFor(() => expect(result.current!.readError).not.toBeNull());
    expect(result.current!.error).toBeNull();
    expect(result.current!.loading).toBe(false);
    expect(result.current!.readError!.error).toBeInstanceOf(ResourceError);
  });
});

/**
 * Grouped by a GROUPABLE column (an own filterable text / number / boolean
 * one), the source is server-sectioned: one grouping read lists the sections
 * with exact counts, and a section reads its own rows only once its footer
 * asked for them (expanded and in view), until it is collapsed.
 */
describe("useLiveSource — server sections", () => {
  function Sectioned(props: {
    source: LiveDataSource<Thread>;
    fields: FieldDef<Thread>[];
    state: ViewState;
    collapsed: ReadonlySet<string>;
    /** The read's `sectionsKeep`, under a place (a `KeepScope`). */
    keep?: string;
    onView: (view: SourceView<Thread> | null) => void;
  }) {
    const plan = resolveLiveFields(
      props.fields,
      props.source,
      resolveOperatorSet,
      "host",
    );
    const view = useLiveSource<Thread>({
      source: props.source,
      collection: props.source.collection,
      plan,
      fields: props.fields,
      state: props.state,
      resolveOperatorSet,
      resolveGrouping,
      now: 0,
      collapsedSections: props.collapsed,
      sectionsKeep: props.keep ?? null,
      searchScope: "view",
    });
    const { onView } = props;
    useEffect(() => onView(view));
    return view?.kind === "sectioned" ? <>{view.readers}</> : null;
  }

  function mountSectioned(
    live: LiveStateHarness,
    c: C,
    initial: {
      state: ViewState;
      scoped?: boolean;
      keep?: string;
      /** The schema, when not `fieldsOf(c)`. */
      fields?: FieldDef<Thread>[];
    },
  ) {
    const all = liveDataSource(c, { searchable: ["subject"], ...TEST_SURFACE });
    const source = initial.scoped
      ? all.scoped({ where: { labelIds: { hasAny: ["INBOX"] } } })
      : all;
    const fields = initial.fields ?? fieldsOf(c);
    let latest: SourceView<Thread> | null = null;
    const onView = (view: SourceView<Thread> | null) => {
      latest = view;
    };
    vi.spyOn(live.notifications, "hasEverBeenReady").mockReturnValue(true);
    const sectioned = (state: ViewState, collapsed: ReadonlySet<string>) => (
      <Sectioned
        source={source}
        fields={fields}
        state={state}
        collapsed={collapsed}
        {...(initial.keep === undefined ? {} : { keep: initial.keep })}
        onView={onView}
      />
    );
    const tree = (state: ViewState, collapsed: ReadonlySet<string>) => (
      <Provided live={live}>
        {initial.keep === undefined ? (
          sectioned(state, collapsed)
        ) : (
          <KeepScope segment="p:sections-test">
            {sectioned(state, collapsed)}
          </KeepScope>
        )}
      </Provided>
    );
    const rendered = render(tree(initial.state, NO_COLLAPSED));
    return {
      view(): SectionedSourceView<Thread> {
        const v = latest as SourceView<Thread> | null;
        if (v?.kind !== "sectioned") {
          throw new Error(`expected a sectioned view, got ${v?.kind}`);
        }
        return v;
      },
      rerender(state: ViewState, collapsed: ReadonlySet<string>) {
        rendered.rerender(tree(state, collapsed));
      },
      unmount() {
        rendered.unmount();
        latest = null;
      },
    };
  }

  /** The groups tuple a sectioned view reads: 100 at first. */
  const groupsKey = (
    c: C,
    groupBy: "unread" | "subject",
    where?: Filter,
    ask: { limit?: number; orderBy?: LiveGroupOrder } = {},
  ) =>
    queryKeyFor(
      `${c.key}:groups`,
      c.groups.groups.encode({
        groupBy,
        ...(where === undefined
          ? {}
          : { where: where as LiveWhere<C["filterable"]> }),
        limit: 100,
        // No value of the field is named: the values' own order.
        orderBy: [["value", "asc"]],
        ...ask,
      }),
    );
  const sectionKey = (c: C, where: Filter) =>
    queryKeyFor(
      c.key,
      c.window.window.encode({
        where: where as LiveWhere<C["filterable"]>,
        limit: 2,
      }),
    );
  const observers = (client: QueryClient, key: readonly unknown[]) =>
    client
      .getQueryCache()
      .find({ queryKey: key, exact: true })
      ?.getObserversCount() ?? 0;

  const byUnread: ViewState = {
    ...baseState,
    groupBy: { fieldId: "unread", groupingId: "value" },
  };

  it("reads ONE grouping over the view's whole where, and no rows until a section asks", async () => {
    const c = threads();
    const live = createLiveStateHarness();
    const client = live.queryClient;
    const state: ViewState = {
      ...byUnread,
      filter: {
        kind: "group",
        id: "g",
        conjunction: "and",
        children: [
          {
            kind: "rule",
            id: "r",
            fieldId: "subject",
            operatorId: "is",
            value: "hello",
          },
        ],
      },
    };
    const m = mountSectioned(live, c, { state, scoped: true });
    const where = and(
      clause("labelIds", "hasAny", ["INBOX"]),
      clause("subject", "eq", "hello"),
    );
    await waitFor(() =>
      expect(observers(client, groupsKey(c, "unread", where))).toBeGreaterThan(
        0,
      ),
    );
    // One grouping read, and it is that one.
    expect(
      client
        .getQueryCache()
        .findAll()
        .filter((q) => (q.queryKey as unknown[])[0] === `${c.key}:groups`),
    ).toHaveLength(1);
    expect(m.view().loading).toBe(true);
    // The body's own scroll reads nothing: each section reads its own.
    expect(tuples(client, c)).toEqual([]);

    act(() => {
      client.setQueryData(groupsKey(c, "unread", where), [
        { value: true, count: 3 },
        { value: false, count: 2 },
        { value: null, count: 1 },
      ]);
    });
    await waitFor(() => expect(m.view().loading).toBe(false));
    const sections = m.view().sections;
    // Every section, with the server's exact count; "None" last.
    expect(sections.map((s) => [s.label, s.count])).toEqual([
      ["true", 3],
      ["false", 2],
      ["None", 1],
    ]);
    expect(sections.every((s) => s.rows.length === 0)).toBe(true);
    expect(sections.every((s) => s.paging.canGrow)).toBe(true);
    expect(tuples(client, c)).toEqual([]);
  });

  it("another order of the groups asks the groups alone again: the sections, their rows and their reads stay", async () => {
    const c = threads();
    const live = createLiveStateHarness();
    const client = live.queryClient;
    const byCount: ViewState = {
      ...byUnread,
      groupBy: {
        ...byUnread.groupBy!,
        sort: { by: "count", direction: "asc" },
      },
    };
    const own = [
      { value: true, count: 3 },
      { value: false, count: 2 },
      { value: null, count: 1 },
    ];
    act(() => {
      client.setQueryData(groupsKey(c, "unread"), own);
    });
    const m = mountSectioned(live, c, { state: byUnread });
    await waitFor(() => expect(m.view().sections).toHaveLength(3));
    act(() => m.view().sections[0]!.paging.loadMore());
    const trueKey = sectionKey(c, clause("unread", "eq", true));
    await waitFor(() => expect(observers(client, trueKey)).toBe(1));
    act(() => {
      client.setQueryData(trueKey, wire([7, 8]));
    });
    await waitFor(() => expect(m.view().sections[0]!.rows).toHaveLength(2));

    m.rerender(byCount, NO_COLLAPSED);
    // The order is the server's to answer — a group past the read's limit
    // cannot be ranked here.
    const ordered = queryKeyFor(
      `${c.key}:groups`,
      c.groups.groups.encode({
        groupBy: "unread",
        orderBy: [["count", "asc"]],
        limit: 100,
      }),
    );
    await waitFor(() => expect(observers(client, ordered)).toBeGreaterThan(0));
    // Meanwhile: the sections as they were, no skeleton, the read held.
    expect(m.view().loading).toBe(false);
    expect(m.view().sections.map((s) => s.label)).toEqual([
      "true",
      "false",
      "None",
    ]);
    expect(m.view().sections[0]!.rows).toHaveLength(2);
    expect(observers(client, trueKey)).toBe(1);

    act(() => {
      client.setQueryData(ordered, [own[2], own[1], own[0]]);
    });
    await waitFor(() =>
      expect(m.view().sections.map((s) => s.label)).toEqual([
        "false",
        "true",
        "None",
      ]),
    );
    expect(m.view().sections[1]!.rows.map((r) => r.id)).toEqual(["t7", "t8"]);
    expect(observers(client, trueKey)).toBe(1);
    // No other section was read for it.
    expect(tuples(client, c)).toHaveLength(1);
  });

  it("a section reads its value only once its footer asks; collapsing it unsubscribes", async () => {
    const c = threads();
    const live = createLiveStateHarness();
    const client = live.queryClient;
    const m = mountSectioned(live, c, { state: byUnread });
    act(() => {
      client.setQueryData(groupsKey(c, "unread"), [
        { value: true, count: 3 },
        { value: false, count: 2 },
        { value: null, count: 1 },
      ]);
    });
    await waitFor(() => expect(m.view().sections).toHaveLength(3));

    // The footer of "false" came into view: its first page starts its read.
    act(() => m.view().sections[1]!.paging.loadMore());
    const falseKey = sectionKey(c, clause("unread", "eq", false));
    await waitFor(() => expect(observers(client, falseKey)).toBe(1));
    expect(tuples(client, c)).toHaveLength(1);
    expect(m.view().sections[1]!.paging.growing).toBe(true);

    act(() => {
      client.setQueryData(falseKey, wire([7, 8]));
    });
    await waitFor(() =>
      expect(m.view().sections[1]!.rows.map((r) => r.id)).toEqual(["t7", "t8"]),
    );
    expect(m.view().rows.map((r) => r.id)).toEqual(["t7", "t8"]);

    // "None" reads the empty value.
    act(() => m.view().sections[2]!.paging.loadMore());
    await waitFor(() =>
      expect(
        observers(client, sectionKey(c, clause("unread", "isEmpty"))),
      ).toBe(1),
    );

    // Collapsing "false" stops its read.
    m.rerender(byUnread, new Set(["false"]));
    await waitFor(() => expect(observers(client, falseKey)).toBe(0));
    expect(m.view().sections[1]!.rows).toEqual([]);
  });

  it("the sections read are the place's: a list mounted again reads them from its first render, a new query none", async () => {
    const c = threads();
    const live = createLiveStateHarness();
    const client = live.queryClient;
    const groups = [
      { value: true, count: 3 },
      { value: false, count: 2 },
    ];
    act(() => {
      client.setQueryData(groupsKey(c, "unread"), groups);
    });
    const falseKey = sectionKey(c, clause("unread", "eq", false));
    const trueKey = sectionKey(c, clause("unread", "eq", true));
    const first = mountSectioned(live, c, { state: byUnread, keep: "list" });
    await waitFor(() => expect(first.view().sections).toHaveLength(2));
    // "false" came into view; "true" never did.
    act(() => first.view().sections[1]!.paging.loadMore());
    await waitFor(() => expect(observers(client, falseKey)).toBe(1));
    first.unmount();
    await waitFor(() => expect(observers(client, falseKey)).toBe(0));

    // The place shown again (a pane returned to, a reload): nothing sighted.
    const again = mountSectioned(live, c, { state: byUnread, keep: "list" });
    await waitFor(() => expect(observers(client, falseKey)).toBe(1));
    expect(again.view().sections[1]!.paging.growing).toBe(true);
    expect(observers(client, trueKey)).toBe(0);

    // Another query of the same list starts over.
    const sorted: ViewState = {
      ...byUnread,
      sort: [{ fieldId: "subject", direction: "desc" }],
    };
    again.rerender(sorted, NO_COLLAPSED);
    await waitFor(() => expect(observers(client, falseKey)).toBe(0));
    await waitFor(() => expect(again.view().sections).toHaveLength(2));
    // No section of the new query is read (its reads have their own keys).
    expect(
      client
        .getQueryCache()
        .findAll()
        .filter((q) => (q.queryKey as unknown[])[0] === c.key)
        .filter((q) => q.getObserversCount() > 0),
    ).toEqual([]);
    expect(again.view().sections.every((s) => !s.paging.growing)).toBe(true);
  });

  it("how far a section had grown is the place's: mounted again it holds that room and grows back to it", async () => {
    const c = threads();
    const live = createLiveStateHarness();
    const client = live.queryClient;
    act(() => {
      client.setQueryData(groupsKey(c, "unread"), [{ value: true, count: 6 }]);
    });
    const where = clause("unread", "eq", true) as LiveWhere<C["filterable"]>;
    const page = (limit: number, bounds: LiveWindowBounds = {}) =>
      queryKeyFor(c.key, c.window.window.encode({ where, limit }, bounds));
    const cut = JSON.stringify(["2", "t2"]);
    const head = page(2);
    const known = page(4, { until: cut });
    const rest = page(2, { after: cut });

    const first = mountSectioned(live, c, { state: byUnread, keep: "grown" });
    await waitFor(() => expect(first.view().sections).toHaveLength(1));
    act(() => first.view().sections[0]!.paging.loadMore());
    await waitFor(() => expect(observers(client, head)).toBe(1));
    act(() => {
      client.setQueryData(head, wire([1, 2]));
    });
    await waitFor(() => expect(first.view().sections[0]!.rows).toHaveLength(2));
    // The reader pages it once: four rows.
    act(() => first.view().sections[0]!.paging.loadMore());
    await waitFor(() => expect(observers(client, rest)).toBe(1));
    act(() => {
      client.setQueryData(known, wire([1, 2]));
      client.setQueryData(rest, wire([3, 4]));
    });
    await waitFor(() => expect(first.view().sections[0]!.rows).toHaveLength(4));
    first.unmount();
    await waitFor(() => expect(observers(client, rest)).toBe(0));
    act(() => client.clear());
    act(() => {
      client.setQueryData(groupsKey(c, "unread"), [{ value: true, count: 6 }]);
    });

    // The place shown again: its first page on its way, all four rows' room.
    const again = mountSectioned(live, c, { state: byUnread, keep: "grown" });
    await waitFor(() => expect(observers(client, head)).toBe(1));
    const roomOf = () =>
      again
        .view()
        .sections[0]!.paging.placeholders.after.reduce(
          (rows, p) => rows + p.rows,
          0,
        );
    expect(again.view().sections[0]!.rows).toEqual([]);
    expect(roomOf()).toBe(4);
    // Its head lands: it grows on with nothing sighted, the rest's room held.
    act(() => {
      client.setQueryData(head, wire([1, 2]));
    });
    await waitFor(() => expect(observers(client, rest)).toBe(1));
    expect(again.view().sections[0]!.rows).toHaveLength(2);
    expect(roomOf()).toBe(2);
    act(() => {
      client.setQueryData(known, wire([1, 2]));
      client.setQueryData(rest, wire([3, 4]));
    });
    await waitFor(() => expect(again.view().sections[0]!.rows).toHaveLength(4));
    expect(roomOf()).toBe(0);
  });

  it("a blank text value is the one None; a grouping full at its max says so", async () => {
    const c = threads();
    const live = createLiveStateHarness();
    const client = live.queryClient;
    const m = mountSectioned(live, c, {
      state: {
        ...baseState,
        groupBy: { fieldId: "subject", groupingId: "value" },
      },
      // The page knows the order (a declared one), so it asks for every value
      // it names at once — clamped to what a grouping holds.
      fields: fieldsOf(c).map((f) =>
        f.id === "subject"
          ? {
              ...f,
              valueOrder: Array.from({ length: 3000 }, (_, i) => `s${i}`),
            }
          : f,
      ),
    });
    const max = c.groups.groups.maxLimit;
    expect(max).toBe(2000);
    act(() => {
      client.setQueryData(
        groupsKey(c, "subject", undefined, {
          limit: max,
          orderBy: [["count", "desc"]],
        }),
        [
          { value: "", count: 2 },
          { value: null, count: 1 },
          ...Array.from({ length: max - 2 }, (_, i) => ({
            value: `s${i}`,
            count: 1,
          })),
        ],
      );
    });
    await waitFor(() => expect(m.view().loading).toBe(false));
    const sections = m.view().sections;
    expect(sections).toHaveLength(max - 2 + 1);
    expect(sections.at(-1)).toMatchObject({ label: "None", count: 3 });
    expect(m.view().groupsPaging.truncated).not.toBe(false);
    expect(m.view().groupsPaging.complete).toBe(false);
    expect(m.view().groupsPaging.canGrow).toBe(false);
  });

  describe("more groups than one page", () => {
    const bySubject: ViewState = {
      ...baseState,
      groupBy: { fieldId: "subject", groupingId: "in-order" },
    };
    const ASC: LiveGroupOrder = [["value", "asc"]];
    const name = (i: number) => `s${String(i).padStart(3, "0")}`;
    const groupsOf = (from: number, to: number) =>
      Array.from({ length: to - from }, (_, i) => ({
        value: name(from + i),
        count: 2,
      }));
    const pageKey = (c: C, limit: number) =>
      groupsKey(c, "subject", undefined, { limit, orderBy: ASC });

    it("asks in the drawn order and grows: the next page only lands after the sections there", async () => {
      const c = threads();
      const live = createLiveStateHarness();
      const client = live.queryClient;
      const m = mountSectioned(live, c, { state: bySubject });
      act(() => {
        client.setQueryData(pageKey(c, 100), groupsOf(0, 100));
      });
      await waitFor(() => expect(m.view().sections).toHaveLength(100));
      const first = m.view().sections.map((s) => s.label);
      // As the server ordered them, never by the grouping's own ordinal.
      expect(first).toEqual(groupsOf(0, 100).map((g) => g.value));
      expect(m.view().groupsPaging).toMatchObject({
        canGrow: true,
        growing: false,
        complete: false,
        truncated: false,
      });

      act(() => m.view().groupsPaging.loadMore());
      await waitFor(() =>
        expect(observers(client, pageKey(c, 200))).toBeGreaterThan(0),
      );
      // Growing, the sections already there stay.
      expect(m.view().loading).toBe(false);
      expect(m.view().groupsPaging.growing).toBe(true);
      expect(m.view().sections).toHaveLength(100);

      act(() => {
        client.setQueryData(pageKey(c, 200), [
          ...groupsOf(0, 150),
          { value: "", count: 1 },
          { value: null, count: 3 },
        ]);
      });
      await waitFor(() => expect(m.view().sections).toHaveLength(151));
      const all = m.view().sections;
      expect(all.slice(0, 100).map((s) => s.label)).toEqual(first);
      expect(all.at(-1)).toMatchObject({ label: "None", count: 4 });
      expect(m.view().groupsPaging).toMatchObject({
        canGrow: false,
        growing: false,
        complete: true,
        truncated: false,
      });
    });

    it("by a number the server pages that order: a page lands after the sections there, None once all are", async () => {
      const c = threads();
      const live = createLiveStateHarness();
      const client = live.queryClient;
      const DESC: LiveGroupOrder = [["count", "desc"]];
      const key = (limit: number) =>
        groupsKey(c, "subject", undefined, { limit, orderBy: DESC });
      const m = mountSectioned(live, c, {
        state: {
          ...bySubject,
          groupBy: {
            ...bySubject.groupBy!,
            sort: { by: "count", direction: "desc" },
          },
        },
      });
      const none = { value: null, count: 9 };
      act(() => {
        client.setQueryData(key(100), [none, ...groupsOf(0, 99)]);
      });
      await waitFor(() => expect(m.view().sections).toHaveLength(99));
      const first = m.view().sections.map((s) => s.label);
      // Equal counts as the server ordered them; None waits for the end.
      expect(first).toEqual(groupsOf(0, 99).map((g) => g.value));
      act(() => m.view().groupsPaging.loadMore());
      act(() => {
        client.setQueryData(key(200), [none, ...groupsOf(0, 150)]);
      });
      await waitFor(() => expect(m.view().sections).toHaveLength(151));
      const all = m.view().sections;
      expect(all.slice(0, 99).map((s) => s.label)).toEqual(first);
      expect(all.at(-1)).toMatchObject({ label: "None", count: 9 });
      expect(m.view().groupsPaging.complete).toBe(true);
    });

    it("a refresh that fails over part of the groups keeps None waiting", async () => {
      const c = threads();
      const live = createLiveStateHarness();
      const client = live.queryClient;
      const key = groupsKey(c, "subject", undefined, {
        orderBy: [["count", "desc"]],
      });
      const m = mountSectioned(live, c, {
        state: {
          ...bySubject,
          groupBy: {
            ...bySubject.groupBy!,
            sort: { by: "count", direction: "desc" },
          },
        },
      });
      act(() => {
        client.setQueryData(key, [
          { value: null, count: 9 },
          ...groupsOf(0, 99),
        ]);
      });
      await waitFor(() => expect(m.view().sections).toHaveLength(99));
      vi.spyOn(live.notifications, "fetchOverHttp").mockRejectedValueOnce(
        new Error("boom"),
      );
      await act(async () => {
        await expect(
          client.getQueryCache().find({ queryKey: key, exact: true })!.fetch(),
        ).rejects.toThrow("boom");
      });
      await waitFor(() =>
        expect(m.view().groupsPaging.notices).toHaveLength(1),
      );
      expect(m.view().sections).toHaveLength(99);
      expect(m.view().groupsPaging.complete).toBe(false);
    });

    it("an order options give is asked for only once they are read", async () => {
      const c = threads();
      const live = createLiveStateHarness();
      const client = live.queryClient;
      const fields = fieldsOf(c).map((f): FieldDef<Thread> =>
        f.id === "subject"
          ? ({
              ...f,
              optionOrder: "manual",
              optionsResult: { status: "loading" },
            } as FieldDef<Thread>)
          : f,
      );
      const reads = () =>
        client
          .getQueryCache()
          .findAll()
          .filter((q) => (q.queryKey as unknown[])[0] === `${c.key}:groups`);
      const m = mountSectioned(live, c, {
        state: bySubject,
        fields,
      });
      await act(async () => {});
      expect(reads()).toHaveLength(0);
      expect(m.view().loading).toBe(true);
    });

    it("a new search keeps the sections it had, whole as they were, until its own land", async () => {
      const c = threads();
      const live = createLiveStateHarness();
      const client = live.queryClient;
      const m = mountSectioned(live, c, { state: bySubject });
      act(() => {
        client.setQueryData(pageKey(c, 100), groupsOf(0, 3));
      });
      await waitFor(() => expect(m.view().groupsPaging.complete).toBe(true));
      m.rerender({ ...bySubject, query: "s00" }, NO_COLLAPSED);
      await waitFor(
        () =>
          expect(
            client
              .getQueryCache()
              .findAll()
              .filter((q) => (q.queryKey as unknown[])[0] === `${c.key}:groups`)
              .length,
          ).toBe(2),
        { timeout: 2000 },
      );
      expect(m.view().sections).toHaveLength(3);
      expect(m.view().groupsPaging).toMatchObject({
        complete: true,
        canGrow: false,
      });
    });

    it("counts the rows only while some groups are not listed", async () => {
      const c = threads({ count: true });
      const live = createLiveStateHarness();
      const client = live.queryClient;
      const m = mountSectioned(live, c, { state: bySubject });
      const watched = () =>
        client
          .getQueryCache()
          .findAll()
          .filter((q) => (q.queryKey as unknown[])[0] === `${c.key}:count`)
          .filter((q) => q.getObserversCount() > 0)
          .map((q) => q.queryKey);
      // What a skipped count watches: no query's.
      const skipped = JSON.stringify(watched());
      const counts = () =>
        watched().filter((key) => !skipped.includes(JSON.stringify(key)));
      act(() => {
        client.setQueryData(pageKey(c, 100), groupsOf(0, 100));
      });
      await waitFor(() => expect(counts()).toHaveLength(1));
      expect(m.view().rowsTotal).toBeNull();
      act(() => {
        client.setQueryData(counts()[0]!, 3490);
      });
      await waitFor(() => expect(m.view().rowsTotal).toBe(3490));

      act(() => m.view().groupsPaging.loadMore());
      act(() => {
        client.setQueryData(pageKey(c, 200), groupsOf(0, 150));
      });
      await waitFor(() => expect(m.view().groupsPaging.complete).toBe(true));
      await waitFor(() => expect(counts()).toHaveLength(0));
      expect(m.view().rowsTotal).toBeNull();
    });

    it("a next page that fails keeps the sections and offers Retry", async () => {
      const c = threads();
      const live = createLiveStateHarness();
      const client = live.queryClient;
      const m = mountSectioned(live, c, { state: bySubject });
      act(() => {
        client.setQueryData(pageKey(c, 100), groupsOf(0, 100));
      });
      await waitFor(() => expect(m.view().sections).toHaveLength(100));
      act(() => m.view().groupsPaging.loadMore());
      await waitFor(() =>
        expect(observers(client, pageKey(c, 200))).toBeGreaterThan(0),
      );
      const fetchOverHttp = vi
        .spyOn(live.notifications, "fetchOverHttp")
        .mockRejectedValueOnce(new Error("boom"));
      await act(async () => {
        await expect(
          client
            .getQueryCache()
            .find({ queryKey: pageKey(c, 200), exact: true })!
            .fetch(),
        ).rejects.toThrow("boom");
      });
      await waitFor(() => expect(m.view().groupsPaging.stalled).not.toBeNull());
      expect(m.view().readError).toBeNull();
      expect(m.view().sections).toHaveLength(100);
      expect(m.view().groupsPaging.complete).toBe(false);

      fetchOverHttp.mockResolvedValueOnce(groupsOf(0, 150) as never);
      const { stalled } = m.view().groupsPaging;
      if (stalled === null) throw new Error("unreachable");
      act(() => stalled.retry());
      act(() => {
        client.setQueryData(pageKey(c, 200), groupsOf(0, 150));
      });
      await waitFor(() => expect(m.view().sections).toHaveLength(150));
      expect(m.view().groupsPaging.stalled).toBeNull();
    });

    it("how many groups were loaded is the place's: mounted again it asks for them at once", async () => {
      const c = threads();
      const live = createLiveStateHarness();
      const client = live.queryClient;
      const first = mountSectioned(live, c, {
        state: bySubject,
        keep: "groups",
      });
      act(() => {
        client.setQueryData(pageKey(c, 100), groupsOf(0, 100));
      });
      await waitFor(() => expect(first.view().sections).toHaveLength(100));
      act(() => first.view().groupsPaging.loadMore());
      act(() => {
        client.setQueryData(pageKey(c, 200), groupsOf(0, 150));
      });
      await waitFor(() => expect(first.view().sections).toHaveLength(150));
      // The read of 200 is kept by the place; no second, longer one is asked.
      expect(first.view().groupsPaging.complete).toBe(true);
      first.unmount();
      await waitFor(() => expect(observers(client, pageKey(c, 200))).toBe(0));
      act(() => client.clear());

      const again = mountSectioned(live, c, {
        state: bySubject,
        keep: "groups",
      });
      await waitFor(() =>
        expect(observers(client, pageKey(c, 200))).toBeGreaterThan(0),
      );
      expect(observers(client, pageKey(c, 100))).toBe(0);
      expect(again.view().loading).toBe(true);
    });
  });
});

describe("liveGroupLowering — what the Group-by control offers under a live source", () => {
  const c = threads();
  const source = liveDataSource(c, {
    searchable: ["subject"],
    ...TEST_SURFACE,
  });
  const fields: FieldDef<Thread>[] = [
    ...fieldsOf(c),
    // A derived value: bound to no column.
    { id: "derived", label: "Derived", type: "text", value: (t) => t.id },
  ];
  const plan = resolveLiveFields(fields, source, resolveOperatorSet, "host");
  const field = (id: string) => fields.find((f) => f.id === id)!;

  it("server sections over a groupable column", () => {
    expect(liveGroupLowering(plan, field("unread"), PER_VALUE)).toMatchObject({
      kind: "sections",
      column: { name: "unread", domain: "boolean" },
    });
    expect(liveGroupLowering(plan, field("subject"), PER_VALUE).kind).toBe(
      "sections",
    );
  });

  it("an order prefix over a column that only sorts", () => {
    expect(liveGroupLowering(plan, field("folder"), PER_VALUE)).toEqual({
      kind: "prefix",
      column: "folder",
    });
  });

  it("buckets over a sortable column; nothing over a derived value", () => {
    expect(liveGroupLowering(plan, field("lastMessageAt"), BY_DAY).kind).toBe(
      "buckets",
    );
    expect(liveGroupLowering(plan, field("derived"), PER_VALUE).kind).toBe(
      "none",
    );
    expect(liveGroupLowering(plan, field("unread"), BY_DAY).kind).toBe("none");
  });
});

const TEST_SURFACE = {
  surface: "test.surface" as DataViewId,
  unscoped: { reason: "a test surface" },
};
