/**
 * Per-layout reading column and pins (`viewOptions[type].measure` /
 * `.place`): Rows and Gallery of one list may read at different widths and
 * draw a field in different slots. Each layout's say lies over the surface's
 * own; without one the surface's applies, as before. Toggling the layout
 * re-centres the band on the new column without remounting the toolbar.
 */

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const buildModel = vi.fn();
vi.mock("../internal/use-data-view-model", () => ({
  useDataViewModel: (...args: unknown[]) => buildModel(...args) as unknown,
}));

import { cleanup, render } from "@testing-library/react";
import {
  PluginProvider,
  type Contribution,
  type LoadedPlugin,
} from "@plugins/framework/plugins/web-sdk/core";
import { createLiveStateHarness } from "@plugins/network/plugins/live/plugins/live-state/web/testing";
import { SlotRender } from "@plugins/primitives/plugins/slot-render/web";
import { symbol } from "@plugins/ui/plugins/icons/core";
import { fakeViewGetter } from "@plugins/primitives/plugins/data-view/plugins/view-core/web/testing";
import type {
  DataViewId,
  DataViewRenderProps,
  DataViewViewOptions,
  PlacementSpec,
} from "../../core";
import { DataView } from "../components/data-view";
import { DataViewSlots } from "../slots";

afterEach(() => {
  cleanup();
  buildModel.mockReset();
});

const refetch = () => Promise.resolve();
const seen: Record<string, PlacementSpec> = {};

const options: Record<string, unknown> = {};

function stub(type: string) {
  return DataViewSlots.View({
    type,
    title: type,
    icon: symbol("list"),
    component: (props: DataViewRenderProps<unknown>) => {
      seen[type] = props.placement;
      options[type] = props.options;
      return <div data-testid={`view-${type}`} />;
    },
  });
}

const VIEWS = { list: stub("list"), gallery: stub("gallery") };

function plugin(): LoadedPlugin {
  return {
    id: "data-view-layout-say-test",
    description: "two layouts of one list",
    contributions: [
      VIEWS.list,
      VIEWS.gallery,
      SlotRender.Order({
        useOrder: (_slot: unknown, items: readonly Contribution[]) => ({
          status: "ready",
          data: items.map((contribution) => ({
            kind: "item" as const,
            contribution,
          })),
          refetch,
        }),
      }),
    ],
    slots: { ...DataViewSlots, ...SlotRender },
  } as unknown as LoadedPlugin;
}

const STATE = {
  sort: [],
  filter: null,
  properties: null,
  groupBy: undefined,
  fold: null,
  query: "",
  expanded: {},
};
const NO_COLLAPSED: ReadonlySet<string> = new Set();

function inst(type: "list" | "gallery") {
  return {
    instance: {
      id: type,
      name: type,
      icon: symbol("list"),
      pickedIcon: null,
      type,
      options: {},
    },
    viewType: VIEWS[type],
  };
}

function model(activeId: string) {
  return {
    ready: true,
    instances: [inst("list"), inst("gallery")],
    activeId,
    setActiveView: () => {},
    drafts: null,
    homeViewId: null,
    stateFor: fakeViewGetter(() => STATE),
    dirtyFor: fakeViewGetter(() => false),
    filterAsPresetFor: fakeViewGetter(() => null),
    viewGroupFields: new Map(),
    setSort: () => {},
    setSortRules: () => {},
    setProperties: () => {},
    setFilter: () => {},
    resetFilter: () => {},
    setGroupBy: () => {},
    setFold: () => {},
    setQuery: () => {},
    searchScopeFor: fakeViewGetter(() => "view"),
    setSearchScope: () => {},
    sectionFor: fakeViewGetter(() => ({
      collapsed: false,
      hideWhenEmpty: false,
    })),
    renamingId: null,
    setRenamingId: () => {},
    setExpanded: () => {},
    collapsedSectionsFor: fakeViewGetter(() => NO_COLLAPSED),
    setSectionCollapsed: () => {},
    setViewCollapsed: () => {},
    actions: {
      sources: [],
      setViewSource: () => {},
      variantsFor: fakeViewGetter(() => new Map()),
      addView: () => {},
      renameView: () => {},
      setViewIcon: () => {},
      duplicateView: () => {},
      deleteView: () => {},
      reorderView: () => {},
      updateView: () => {},
    },
  };
}

type Row = { id: string; word: string; english: string };
const FIELDS = [
  {
    id: "word",
    label: "Word",
    type: "text",
    primary: true,
    value: (r: Row) => r.word,
  },
  {
    id: "english",
    label: "English",
    type: "text",
    value: (r: Row) => r.english,
  },
];

let Wrapper: ReturnType<typeof createLiveStateHarness>["Wrapper"];
beforeEach(() => {
  ({ Wrapper } = createLiveStateHarness());
});

function surface(props: {
  measure?: string;
  place?: PlacementSpec["place"];
  viewOptions?: DataViewViewOptions;
}) {
  return (
    <Wrapper>
      <PluginProvider plugins={[plugin()]}>
        <DataView<Row>
          storageKey={"test-layout-say" as DataViewId}
          rows={[]}
          fields={FIELDS}
          rowKey={(r) => r.id}
          views={["list", "gallery"]}
          {...props}
        />
      </PluginProvider>
    </Wrapper>
  );
}

/** The `--dv-measure` published on the band surface, or null with no column. */
function published(container: HTMLElement): string | null {
  const el = [...container.querySelectorAll<HTMLElement>("[style]")].find(
    (e) => e.style.getPropertyValue("--dv-measure") !== "",
  );
  return el?.style.getPropertyValue("--dv-measure") ?? null;
}

describe("viewOptions[type].measure", () => {
  it("draws each layout in its own column, re-centred on a toggle", () => {
    const viewOptions = {
      list: { measure: "45rem" },
      gallery: { measure: "65rem" },
    };
    buildModel.mockReturnValue(model("list"));
    const { container, rerender, getByTestId } = render(
      surface({ viewOptions }),
    );
    expect(published(container)).toBe("45rem");
    const toolbar = container.querySelector("[data-part='dv.toolbar']");
    expect(toolbar).not.toBeNull();

    buildModel.mockReturnValue(model("gallery"));
    rerender(surface({ viewOptions }));
    expect(getByTestId("view-gallery")).toBeTruthy();
    expect(published(container)).toBe("65rem");
    // The band was re-centred, not remounted.
    expect(container.querySelector("[data-part='dv.toolbar']")).toBe(toolbar);
  });

  it("falls back to the surface's measure for a layout that says none", () => {
    buildModel.mockReturnValue(model("gallery"));
    const { container } = render(
      surface({
        measure: "45rem",
        viewOptions: { list: { measure: "40rem" } },
      }),
    );
    expect(published(container)).toBe("45rem");
  });

  it("keeps the column box with no width for a layout without one", () => {
    const viewOptions = { gallery: { measure: "65rem" } };
    buildModel.mockReturnValue(model("gallery"));
    const { container, rerender } = render(surface({ viewOptions }));
    const toolbar = container.querySelector("[data-part='dv.toolbar']");
    expect(toolbar).not.toBeNull();
    buildModel.mockReturnValue(model("list"));
    rerender(surface({ viewOptions }));
    expect(published(container)).toBe("none");
    expect(container.querySelector("[data-part='dv.toolbar']")).toBe(toolbar);
  });

  it("throws beside a band-less toolbar, like the surface's measure", () => {
    buildModel.mockReturnValue(model("list"));
    vi.spyOn(console, "error").mockImplementation(() => {});
    expect(() =>
      render(
        <Wrapper>
          <PluginProvider plugins={[plugin()]}>
            <DataView<Row>
              storageKey={"test-layout-say" as DataViewId}
              rows={[]}
              fields={FIELDS}
              rowKey={(r) => r.id}
              views={["list", "gallery"]}
              viewOptions={{ gallery: { measure: "65rem" } }}
              toolbar={{ kind: "sections" }}
            />
          </PluginProvider>
        </Wrapper>,
      ),
    ).toThrow(/in-flow band/);
  });

  it("publishes no column when no layout and no surface has one, as before", () => {
    buildModel.mockReturnValue(model("list"));
    const { container } = render(surface({}));
    expect(published(container)).toBeNull();
  });
});

describe("viewOptions[type].place", () => {
  it("lays a layout's pins over the surface's, field by field", () => {
    const viewOptions = { gallery: { place: { english: "line2" as const } } };
    buildModel.mockReturnValue(model("gallery"));
    const { rerender } = render(
      surface({ place: { english: "trail", word: "title" }, viewOptions }),
    );
    expect(seen.gallery!.place).toEqual({ english: "line2", word: "title" });

    buildModel.mockReturnValue(model("list"));
    rerender(
      surface({ place: { english: "trail", word: "title" }, viewOptions }),
    );
    expect(seen.list!.place).toEqual({ english: "trail", word: "title" });
  });

  it("never reaches the view's own options", () => {
    buildModel.mockReturnValue(model("gallery"));
    render(
      surface({
        viewOptions: {
          gallery: { place: { english: "line2" }, measure: "65rem", size: 3 },
        },
      }),
    );
    expect(options.gallery).toEqual({ size: 3 });
  });

  it("is the layout's alone when the surface pins nothing", () => {
    buildModel.mockReturnValue(model("gallery"));
    render(
      surface({ viewOptions: { gallery: { place: { english: "line2" } } } }),
    );
    expect(seen.gallery!.place).toEqual({ english: "line2" });
  });
});
