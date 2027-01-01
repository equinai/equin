import { afterEach, describe, expect, it } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { createLiveStateHarness } from "@plugins/network/plugins/live/plugins/live-state/web/testing";
import {
  PluginProvider,
  type LoadedPlugin,
} from "@plugins/framework/plugins/web-sdk/core";
import { symbol } from "@plugins/ui/plugins/icons/core";
import type {
  DataViewAttachConfig,
  DataViewId,
  DataViewRenderProps,
  FieldDef,
  SectionsToolbar,
  ViewState,
} from "../../core";
import { DataViewSectionsBody } from "../components/data-view-body";
import { DataViewSlots, type DataViewContribution } from "../slots";
import type { ResolvedViewInstance } from "@plugins/primitives/plugins/data-view/plugins/view-core/web";
import type { ReadyViewModel } from "../internal/use-data-view-model";
import type { DataViewShellChrome } from "../internal/body-types";
import { fakeViewGetter } from "@plugins/primitives/plugins/data-view/plugins/view-core/web/testing";

/**
 * The host settles a `hideWhenGrouped` field for the grouping in effect before
 * any view reads it — and never where a row may stand under another row's
 * heading (attached rows, a fold by a field). And which fields it offers to
 * group by: the groupable ones, and those a view of the SAME source groups by.
 */

type Row = { id: string; artist: string; genre: string };

/** Prints the Properties list the host handed it. */
function ProbeView(props: DataViewRenderProps<unknown>) {
  return (
    <p data-testid="drawn">
      {(props.state.properties ?? [])
        .filter((p) => !p.hidden)
        .map((p) => p.id)
        .join(",")}
    </p>
  );
}

const probeView = DataViewSlots.View({
  type: "probe",
  title: "Probe",
  icon: symbol("list"),
  nestsAttach: true,
  foldsBy: true,
  component: ProbeView,
}) as unknown as ResolvedViewInstance<DataViewContribution>["viewType"];

/** What the host offers each view to group by, read as the toolbar reads it. */
const offered = new Map<string, string[]>();
const probeControl = DataViewSlots.Control({
  id: "probe",
  label: "Probe",
  icon: symbol("list"),
  isApplicable: (ctx) => {
    offered.set(
      ctx.activeViewId,
      ctx.fields.filter(ctx.groupableField).map((f) => f.id),
    );
    return false;
  },
  summary: () => null,
  component: () => null,
});

const plugin = {
  id: "data-view-heading-field-test",
  description: "heading field fixture",
  contributions: [probeView, probeControl],
  slots: DataViewSlots,
} as unknown as LoadedPlugin;

const text = (id: keyof Row, primary = false): FieldDef<Row> => ({
  id,
  label: id,
  type: "text",
  groupable: true,
  value: (r) => r[id],
  ...(primary ? { primary } : {}),
});
const FIELDS = [text("id", true), text("artist"), text("genre")];
const ROWS: Row[] = [{ id: "a", artist: "Alkan", genre: "piano" }];
const ATTACH: DataViewAttachConfig<Row> = {
  getKey: (r) => r.id,
  getParentKey: () => null,
};
const NO_COLLAPSED: ReadonlySet<string> = new Set();
const NO_VARIANTS = new Map<string, never>();
const SECTIONS: SectionsToolbar = { kind: "sections" };
const CHROME: DataViewShellChrome = {
  switcher: { strip: null, chip: null },
  switcherCount: 0,
  toolbar: SECTIONS,
  stickyRef: () => {},
};

function renderBody(
  state: Partial<ViewState>,
  {
    attach,
    fields = FIELDS,
    sources = [undefined],
    viewGroupFields = new Map(),
  }: {
    attach?: DataViewAttachConfig<Row>;
    fields?: FieldDef<Row>[];
    /** One view per entry, bound to that source. */
    sources?: (string | undefined)[];
    viewGroupFields?: ReadyViewModel["viewGroupFields"];
  } = {},
): void {
  const full: ViewState = {
    sort: [],
    filter: null,
    query: "",
    expanded: {},
    properties: [
      { id: "id" },
      { id: "artist", hideWhenGrouped: true },
      { id: "genre" },
    ],
    ...state,
  };
  const section = { hideWhenEmpty: false, description: null, collapsed: false };
  const viewModel: ReadyViewModel & { ready: true } = {
    ready: true,
    instances: sources.map((source) => ({
      instance: {
        id: source ?? "v",
        name: "View",
        icon: symbol("list"),
        pickedIcon: null,
        type: "probe",
        ...(source === undefined ? {} : { source }),
      },
      viewType: probeView,
    })),
    activeId: sources[0] ?? "v",
    setActiveView: () => {},
    stateFor: fakeViewGetter(() => full),
    setSort: () => {},
    setSortRules: () => {},
    setProperties: () => {},
    setFilter: () => {},
    setGroupBy: () => {},
    setFold: () => {},
    setQuery: () => {},
    searchScopeFor: fakeViewGetter(() => "everywhere" as const),
    setSearchScope: () => {},
    setExpanded: () => {},
    collapsedSectionsFor: fakeViewGetter(() => NO_COLLAPSED),
    setSectionCollapsed: () => {},
    sectionFor: fakeViewGetter(() => section),
    setViewCollapsed: () => {},
    actions: {
      sources: [],
      setViewSource: () => {},
      variantsFor: fakeViewGetter(() => NO_VARIANTS),
      addView: () => {},
      renameView: () => {},
      setViewIcon: () => {},
      duplicateView: () => {},
      deleteView: () => {},
      reorderView: () => {},
      updateView: () => {},
    },
    dirtyFor: fakeViewGetter(() => false),
    filterAsPresetFor: fakeViewGetter(() => true),
    viewGroupFields,
    resetFilter: () => {},
    drafts: null,
    homeViewId: null,
    renamingId: null,
    setRenamingId: () => {},
  };
  const { Wrapper } = createLiveStateHarness();
  render(
    <Wrapper>
      <PluginProvider plugins={[plugin]}>
        <DataViewSectionsBody<Row>
          storageKey={"heading-field" as DataViewId}
          rows={ROWS}
          fields={fields}
          rowKey={(r) => r.id}
          {...(attach ? { attach } : {})}
          viewModel={viewModel}
          instances={viewModel.instances}
          chrome={CHROME}
        />
      </PluginProvider>
    </Wrapper>,
  );
}

function drawn(
  state: Partial<ViewState>,
  attach?: DataViewAttachConfig<Row>,
): string | null {
  renderBody(state, attach ? { attach } : {});
  return screen.getByTestId("drawn").textContent;
}

const byArtist = { fieldId: "artist", groupingId: "value" };

afterEach(() => {
  cleanup();
  offered.clear();
});

describe("a hideWhenGrouped field", () => {
  it("is left out only while the view is grouped by it", () => {
    expect(drawn({ groupBy: byArtist })).toBe("id,genre");
    cleanup();
    expect(drawn({ groupBy: { ...byArtist, fieldId: "genre" } })).toBe(
      "id,artist,genre",
    );
    cleanup();
    expect(drawn({})).toBe("id,artist,genre");
  });

  it("stays where a row may stand under another's heading", () => {
    expect(drawn({ groupBy: byArtist }, ATTACH)).toBe("id,artist,genre");
    cleanup();
    expect(drawn({ groupBy: byArtist, nesting: "flat" }, ATTACH)).toBe(
      "id,genre",
    );
    cleanup();
    expect(drawn({ groupBy: byArtist, fold: { by: "genre" } })).toBe(
      "id,artist,genre",
    );
  });
});

describe("the fields offered to group by", () => {
  it("adds one a view of the same source groups by, never another source's", () => {
    const plain = FIELDS.map((f) => ({ ...f, groupable: f.id === "genre" }));
    renderBody(
      {},
      {
        fields: plain,
        sources: ["songs", "queue"],
        viewGroupFields: new Map([["songs", new Set(["artist"])]]),
      },
    );
    // A section's controls are read once its options are open.
    for (const trigger of screen.getAllByLabelText("Section options")) {
      fireEvent.click(trigger);
      fireEvent.click(trigger);
    }
    expect(offered.get("songs")).toEqual(["artist", "genre"]);
    expect(offered.get("queue")).toEqual(["genre"]);
  });
});
