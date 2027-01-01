/**
 * `DataViewViews`: one surface's views built ONCE above it, for a list of
 * them outside it (Mail's app sidebar beside the pane drawing the list).
 * The view model is stubbed (the config read is not under test); what is:
 *
 * - the model is built by the provider alone, bound to the address it is
 *   handed — the `DataViewSwitcher` under it builds none of its own;
 * - `DataViewViewList surface` lists the provided views outside any DataView;
 * - a switcher under a provider that states a model input of its own throws;
 * - `ready={false}` builds no model, and the list shows loading.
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
/** The `boundViewParam` argument of every model build. */
const bindings: unknown[] = [];
vi.mock("../internal/use-data-view-model", () => ({
  useDataViewModel: (...args: unknown[]) => {
    bindings.push(args[6]);
    return currentModel;
  },
}));

import { cleanup, render, screen } from "@testing-library/react";
import type { ReactElement, ReactNode } from "react";
import {
  PluginProvider,
  type LoadedPlugin,
} from "@plugins/framework/plugins/web-sdk/core";
import { resetDeferredLoadStateForTests } from "@plugins/framework/plugins/web-sdk/core/testing";
import { createLiveStateHarness } from "@plugins/network/plugins/live/plugins/live-state/web/testing";
import { textField } from "@plugins/fields/plugins/text/plugins/config/core";
import { liveCollection } from "@plugins/network/plugins/live/core";
import { symbol } from "@plugins/ui/plugins/icons/core";
import { fakeViewGetter } from "@plugins/primitives/plugins/data-view/plugins/view-core/web/testing";
import type { DataViewId, DataViewRenderProps, ViewState } from "../../core";
import { liveDataSource } from "../internal/live-data-source";
import { defineDataViewSources } from "../internal/define-data-view-sources";
import { DataViewSwitcher } from "../components/data-view-switcher";
import { DataViewViews } from "../components/data-view-views";
import { DataViewViewList } from "../components/view-list";
import { DataViewSlots } from "../slots";

const STORAGE_KEY = "test-provided-views" as DataViewId;
const LIST_ICON = symbol("view-list");

const items = liveCollection("test.data-view.provided-views", {
  fields: { title: textField({ label: "Title" }) },
  carry: { fields: { id: textField() } },
  id: "id",
  sortable: ["title"],
  default: { orderBy: [["title", "asc"]], limit: 2 },
  maxLimit: 6,
  scopedColumns: true,
});

function TestList(props: DataViewRenderProps<unknown>): ReactElement {
  return <ul data-testid="rows">{props.rows.length}</ul>;
}

const LIST_VIEW = {
  type: "list",
  title: "List",
  icon: symbol("list"),
  component: TestList,
};

// One object per getter: a getter answers the same object until its inputs
// change (`ReadyViewModel`'s contract).
const STATE: ViewState = { sort: [], filter: null, query: "" };
const NO_COLLAPSED: ReadonlySet<string> = new Set();
const SECTION = { collapsed: false, hideWhenEmpty: false, description: null };

function model() {
  const noop = () => {};
  const inst = (id: string, name: string) => ({
    instance: {
      id,
      name,
      icon: LIST_ICON,
      pickedIcon: null,
      type: "list",
      source: items.key,
    },
    viewType: LIST_VIEW,
  });
  return {
    ready: true,
    instances: [inst("inbox", "Inbox"), inst("sent", "Sent")],
    activeId: "inbox",
    setActiveView: noop,
    stateFor: fakeViewGetter(() => STATE),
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
      setViewSource: () => {},
      addView: noop,
      renameView: noop,
      setViewIcon: noop,
      duplicateView: noop,
      deleteView: noop,
      reorderView: noop,
      updateView: noop,
    },
    dirtyFor: () => false,
    drafts: null,
    homeViewId: null,
    renamingId: null,
    setRenamingId: noop,
  };
}

const Sources = defineDataViewSources<Record<string, never>>();
const source = liveDataSource(items, {
  searchable: ["title"],
  surface: STORAGE_KEY,
});

function ItemsSource({
  render: renderBundle,
}: {
  render: (bundle: never) => ReactElement;
}): ReactElement {
  return renderBundle({ source } as never);
}

const plugin = {
  id: "data-view-provided-views-test",
  description: "provided views fixture",
  contributions: [
    Sources({
      source,
      title: "Items",
      icon: symbol("list"),
      component: ItemsSource as never,
    }),
  ],
  slots: { ...DataViewSlots, sources: Sources },
} as unknown as LoadedPlugin;

/** The index pane's address, as `indexPane.useIndexViewParam` hands it. */
const address = { value: undefined, set: () => {} };

function mount(opts: { ready?: boolean; inner?: ReactNode } = {}) {
  const live = createLiveStateHarness();
  vi.spyOn(live.notifications, "hasEverBeenReady").mockReturnValue(true);
  return render(
    <live.Wrapper>
      <PluginProvider plugins={[plugin]}>
        <DataViewViews
          storageKey={STORAGE_KEY}
          sources={Sources}
          defaultView="inbox"
          viewParam={address}
          ready={opts.ready ?? true}
        >
          <nav data-testid="sidebar">
            <DataViewViewList
              surface={STORAGE_KEY}
              countFor={() => undefined}
            />
          </nav>
          {opts.inner ?? (
            <DataViewSwitcher
              storageKey={STORAGE_KEY}
              sources={Sources}
              hostProps={{}}
              switcherForm="none"
            />
          )}
        </DataViewViews>
      </PluginProvider>
    </live.Wrapper>,
  );
}

const listedIds = () =>
  [
    ...screen
      .getByTestId("sidebar")
      .querySelectorAll<HTMLElement>("[data-view-id]"),
  ].map((e) => e.dataset.viewId);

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
  vi.stubGlobal("IntersectionObserver", InertIntersectionObserver);
  currentModel = model();
  bindings.length = 0;
});
afterEach(() => {
  vi.unstubAllGlobals();
  cleanup();
  currentModel = null;
  resetDeferredLoadStateForTests();
});

describe("DataViewViews", () => {
  it("builds the model once, above the surface, bound to the address it is handed", () => {
    mount();
    expect(bindings.length).toBeGreaterThan(0);
    // Every build is the provider's: the switcher under it builds none.
    expect(bindings.every((b) => b === address)).toBe(true);
  });

  it("lists the provided views outside any DataView", () => {
    mount();
    expect(listedIds()).toEqual(["inbox", "sent"]);
  });

  it("refuses a switcher stating a model input of its own", () => {
    const errors = vi.spyOn(console, "error").mockImplementation(() => {});
    expect(() =>
      mount({
        inner: (
          <DataViewSwitcher
            storageKey={STORAGE_KEY}
            sources={Sources}
            hostProps={{}}
            defaultView="sent"
          />
        ),
      }),
    ).toThrow(/`defaultView` is the DataViewViews provider's to state/);
    errors.mockRestore();
  });

  it("not ready: builds no model, and the list shows loading", () => {
    mount({ ready: false });
    expect(bindings).toEqual([]);
    expect(listedIds()).toEqual([]);
  });
});
