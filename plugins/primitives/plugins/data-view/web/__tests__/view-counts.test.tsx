/**
 * Per-view counts (`DataViewSwitcher viewCounts`) and declared sources:
 *
 * - each view of a live source is counted over `scope ∧ its own filter` — one
 *   `${key}:count` read per view — and the number lands on its chip
 *   (`dv.view-chip-count`); none while its count is not known;
 * - `viewCounts` over a collection not declared `count: true` throws;
 * - two contributions declaring the same collection throw: one collection is
 *   one source, its other lists are views with a filter.
 */

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock(
  "@plugins/primitives/plugins/log-channels/web",
  async (importOriginal) => ({
    ...(await importOriginal<object>()),
    clientLog: () => {},
  }),
);

let currentModel: unknown = null;
vi.mock("../internal/use-data-view-model", () => ({
  useDataViewModel: () => currentModel,
}));

import { act, cleanup, render, waitFor } from "@testing-library/react";
import type { QueryClient } from "@tanstack/react-query";
import type { ReactElement } from "react";
import {
  markDeferredLoadComplete,
  PluginProvider,
  type LoadedPlugin,
} from "@plugins/framework/plugins/web-sdk/core";
import { resetDeferredLoadStateForTests } from "@plugins/framework/plugins/web-sdk/core/testing";
import { createLiveStateHarness } from "@plugins/network/plugins/live/plugins/live-state/web/testing";
import { clause } from "@plugins/network/plugins/live/plugins/filter/core";
import { textField } from "@plugins/fields/plugins/text/plugins/config/core";
import { liveCollection } from "@plugins/network/plugins/live/core";
import { symbol } from "@plugins/ui/plugins/icons/core";
import type {
  DataViewId,
  DataViewRenderProps,
  FilterGroup,
  ViewState,
} from "../../core";
import { liveDataSource } from "../internal/live-data-source";
import { defineDataViewSources } from "../internal/define-data-view-sources";
import { DataViewSwitcher } from "../components/data-view-switcher";
import { DataViewSlots } from "../slots";
import { fakeViewGetter } from "@plugins/primitives/plugins/data-view/plugins/view-core/web/testing";

const STORAGE_KEY = "test-view-counts" as DataViewId;
const NO_COLLAPSED: ReadonlySet<string> = new Set();
const SECTION = { collapsed: false, hideWhenEmpty: false, description: null };

let n = 0;
const tasks = (count: boolean) =>
  liveCollection(`test.data-view.view-counts-${n++}`, {
    fields: {
      title: textField({ label: "Title" }),
      status: textField({ label: "Status" }),
    },
    carry: { fields: { id: textField() } },
    id: "id",
    sortable: ["title"],
    default: { orderBy: [["title", "asc"]], limit: 2 },
    maxLimit: 6,
    ...(count ? { count: true as const } : {}),
  });

function TestList(props: DataViewRenderProps<unknown>): ReactElement {
  return <ul data-testid="rows">{String(props.rows.length)}</ul>;
}

const LIST_VIEW = {
  type: "list",
  title: "List",
  icon: symbol("list"),
  component: TestList,
};

const DONE: FilterGroup = {
  kind: "group",
  id: "root",
  conjunction: "and",
  children: [
    {
      kind: "rule",
      id: "r",
      fieldId: "status",
      operatorId: "is",
      value: "done",
    },
  ],
};

const STATES: Record<string, ViewState> = {
  all: { sort: [], filter: null, query: "" },
  mem: { sort: [], filter: null, query: "" },
  done: { sort: [], filter: DONE, query: "" },
};

function model(sourceKey: string, memory: boolean) {
  const noop = () => {};
  const inst = (id: string, name: string) => ({
    instance: {
      id,
      name,
      icon: symbol("view-list"),
      pickedIcon: null,
      type: "list",
      source: sourceKey,
    },
    viewType: LIST_VIEW,
  });
  return {
    ready: true,
    instances: [
      inst("all", "All"),
      inst("done", "Done"),
      ...(memory
        ? [
            {
              ...inst("mem", "Mem"),
              instance: { ...inst("mem", "Mem").instance, source: "mem" },
            },
          ]
        : []),
    ],
    activeId: "all",
    setActiveView: noop,
    stateFor: fakeViewGetter((id: string) => STATES[id]!),
    setSort: noop,
    setSortRules: noop,
    setProperties: noop,
    setFilter: noop,
    setGroupBy: noop,
    setFold: noop,
    viewGroupFields: new Map(),
    setQuery: noop,
    searchScopeFor: fakeViewGetter(() => "everywhere" as const),
    setSearchScope: () => {},
    setExpanded: noop,
    collapsedSectionsFor: fakeViewGetter(() => NO_COLLAPSED),
    setSectionCollapsed: noop,
    sectionFor: fakeViewGetter(() => SECTION),
    setViewCollapsed: noop,
    actions: {
      sources: [],
      setViewSource: noop,
      addView: noop,
      renameView: noop,
      setViewIcon: noop,
      duplicateView: noop,
      deleteView: noop,
      reorderView: noop,
      updateView: noop,
    },
  };
}

const Sources = defineDataViewSources<Record<string, never>>();

/** The one text operator the filter needs: `is` → `eq`. */
const textFilter = DataViewSlots.Filter({
  match: "text",
  domain: "text",
  operators: [
    {
      id: "is",
      label: "Is",
      hasValue: true,
      ops: ["eq"],
      lower: (op, { column }) =>
        typeof op === "string" && op !== ""
          ? clause(column, "eq", op)
          : undefined,
    },
  ],
});

/** How many times the in-memory source's component rendered. */
let memoryRenders = 0;
function MemorySource({
  render: renderBundle,
}: {
  render: (bundle: never) => ReactElement;
}): ReactElement {
  memoryRenders++;
  return renderBundle({
    rows: [],
    rowKey: (r: { id: string }) => r.id,
    fields: [],
  } as never);
}

function mount(
  collections: readonly ReturnType<typeof tasks>[],
  memory = false,
): { client: QueryClient } {
  const contributions = collections.map((c, i) => {
    const source = liveDataSource(c, {
      searchable: ["title"],
      surface: STORAGE_KEY,
      unscoped: { reason: "a test surface" },
    });
    function TasksSource({
      render: renderBundle,
    }: {
      render: (bundle: never) => ReactElement;
    }): ReactElement {
      return renderBundle({ source } as never);
    }
    return Sources({
      source,
      title: `Tasks ${i}`,
      icon: symbol("list"),
      component: TasksSource as never,
    });
  });
  if (memory) {
    contributions.push(
      Sources({
        id: "mem",
        title: "Memory",
        icon: symbol("list"),
        component: MemorySource as never,
      }),
    );
  }
  memoryRenders = 0;
  currentModel = model(collections[0]!.key, memory);
  const plugin = {
    id: "data-view-view-counts-test",
    description: "per-view counts fixture",
    contributions: [...contributions, textFilter],
    slots: { ...DataViewSlots, sources: Sources },
  } as unknown as LoadedPlugin;
  const live = createLiveStateHarness();
  vi.spyOn(live.notifications, "hasEverBeenReady").mockReturnValue(true);
  render(
    <live.Wrapper>
      <PluginProvider plugins={[plugin]}>
        <DataViewSwitcher
          storageKey={STORAGE_KEY}
          sources={Sources}
          hostProps={{}}
          viewCounts
        />
      </PluginProvider>
    </live.Wrapper>,
  );
  return { client: live.queryClient };
}

/** The count reads of `key` the cache holds: [queryKey, params]. */
function countReads(client: QueryClient, key: string) {
  return client
    .getQueryCache()
    .findAll()
    .filter((q) => (q.queryKey as unknown[])[0] === `${key}:count`)
    .map((q) => q.queryKey);
}

function chipCounts(): Record<string, string | null> {
  const out: Record<string, string | null> = {};
  for (const chip of document.querySelectorAll<HTMLElement>(
    "[data-view-type][aria-label]",
  )) {
    out[chip.getAttribute("aria-label")!] =
      chip.querySelector('[data-part="dv.view-chip-count"]')?.textContent ??
      null;
  }
  return out;
}

class InertIntersectionObserver {
  observe(): void {}
  unobserve(): void {}
  disconnect(): void {}
  takeRecords(): IntersectionObserverEntry[] {
    return [];
  }
}

beforeEach(() => {
  resetDeferredLoadStateForTests();
  markDeferredLoadComplete();
  vi.stubGlobal("IntersectionObserver", InertIntersectionObserver);
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  cleanup();
  currentModel = null;
  resetDeferredLoadStateForTests();
});

describe("DataViewSwitcher viewCounts", () => {
  it("counts each view over its own filter and draws it on the view's chip", async () => {
    const c = tasks(true);
    const { client } = mount([c]);
    // One count per view: the unfiltered one, and `status = done`.
    await waitFor(() => expect(countReads(client, c.key)).toHaveLength(2));
    const reads = countReads(client, c.key);
    const filtered = reads.filter((k) => JSON.stringify(k).includes("done"));
    expect(filtered).toHaveLength(1);
    // Nothing known yet: no number on either chip.
    expect(chipCounts()).toEqual({ All: null, Done: null });
    act(() => {
      for (const k of reads) {
        client.setQueryData(k, JSON.stringify(k).includes("done") ? 3 : 10);
      }
    });
    await waitFor(() => expect(chipCounts()).toEqual({ All: "10", Done: "3" }));
  });

  it("counts no view of a source in memory, and never mounts it to count", async () => {
    const c = tasks(true);
    const { client } = mount([c], true);
    await waitFor(() => expect(countReads(client, c.key)).toHaveLength(2));
    act(() => {
      for (const k of countReads(client, c.key)) client.setQueryData(k, 4);
    });
    await waitFor(() =>
      expect(chipCounts()).toEqual({ All: "4", Done: "4", Mem: null }),
    );
    expect(memoryRenders).toBe(0);
  });

  it("throws over a collection not declared `count: true`", () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const c = tasks(false);
    expect(() => mount([c])).toThrow(/declare the collection `count: true`/);
  });

  it("throws when two sources declare the same collection", () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const c = tasks(true);
    expect(() => mount([c, c])).toThrow(/One collection is one source/);
  });
});
