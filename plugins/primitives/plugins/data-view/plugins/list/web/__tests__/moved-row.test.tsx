import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, render } from "@testing-library/react";
import {
  PluginProvider,
  type LoadedPlugin,
} from "@plugins/framework/plugins/web-sdk/core";
import type {
  DataViewRenderProps,
  FieldDef,
} from "@plugins/primitives/plugins/data-view/web";
import { ListView } from "../components/list-view";

const plugin = {
  id: "data-view-list-moved-row-test",
  description: "moved row fixture",
  contributions: [],
} as unknown as LoadedPlugin;

type Row = { id: string; section: string; parent: string | null };

const FIELDS: FieldDef<Row>[] = [
  { id: "id", label: "Id", type: "text", value: (r) => r.id, primary: true },
  {
    id: "section",
    label: "Section",
    type: "enum",
    value: (r) => r.section,
    groupable: true,
    options: ["mine", "working", "done"].map((value) => ({
      value,
      label: value,
      alwaysGroup: true as const,
    })),
  },
];

const row = (id: string, section: string, parent: string | null = null) => ({
  id,
  section,
  parent,
});

const STATE = {
  sort: [],
  query: "",
  filter: null,
  groupBy: { fieldId: "section", groupingId: "value" },
};
const activation = () => {};

function draw(
  rows: Row[],
  over: Partial<DataViewRenderProps<Row>> = {},
): React.ReactElement {
  const props = {
    revealSelection: true,
    placement: {},
    rows,
    fields: FIELDS,
    rowKey: (r: Row) => r.id,
    state: STATE,
    setSort: () => {},
    setSortDirection: () => {},
    updateViewOptions: () => {},
    hideField: () => {},
    sortHeader: { active: [], sortable: new Set<string>() },
    setFilter: () => {},
    keep: "test",
    setExpanded: () => {},
    now: 0,
    groupOrder: "asc",
    rowsComplete: true,
    sectioning: { kind: "bucket" },
    rowActivation: () => activation,
    attach: {
      getKey: (r: Row) => r.id,
      getParentKey: (r: Row) => r.parent,
      defaultExpanded: true,
    },
    options: undefined,
    ...over,
  } as unknown as DataViewRenderProps<unknown>;
  return (
    <PluginProvider plugins={[plugin]}>
      <ListView {...props} />
    </PluginProvider>
  );
}

const copies = (key: string) =>
  document.querySelectorAll(`[data-row-key="${key}"]`).length;

describe("list: a row is drawn once, whatever still draws its old place", () => {
  beforeEach(() => {
    vi.spyOn(window, "requestAnimationFrame").mockImplementation(() => 1);
    vi.spyOn(window, "cancelAnimationFrame").mockImplementation(() => {});
  });
  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  const before = [
    row("other", "mine"),
    row("sup", "mine"),
    row("worker", "mine", "sup"),
    row("busy", "working"),
  ];
  const after = [
    row("other", "mine"),
    row("sup", "working"),
    row("worker", "mine", "sup"),
    row("busy", "working"),
  ];

  it("control: no fold in flight", () => {
    const { rerender } = render(draw(before));
    expect(copies("sup")).toBe(1);
    rerender(draw(after));
    expect([copies("sup"), copies("worker")]).toEqual([1, 1]);
  });

  it("a section folding shut", () => {
    const { rerender } = render(draw(before));
    rerender(draw(before, { collapsedSections: new Set(["mine"]) }));
    rerender(draw(after, { collapsedSections: new Set(["mine"]) }));
    expect([copies("sup"), copies("worker")]).toEqual([1, 1]);
  });

  it("attached rows folding shut", () => {
    const { rerender } = render(draw(before));
    const shut = { expanded: { "attach:sup": false } };
    rerender(draw(before, shut));
    rerender(
      draw(
        [
          row("other", "mine"),
          row("sup", "mine"),
          row("w2", "mine", "sup"),
          row("worker", "working"),
          row("busy", "working"),
        ],
        shut,
      ),
    );
    expect([copies("sup"), copies("worker")]).toEqual([1, 1]);
  });

  it("a row that moved, then left the list: no old copy comes back", () => {
    const { rerender } = render(draw(before));
    const shut = { collapsedSections: new Set(["mine"]) };
    rerender(draw(before, shut));
    rerender(draw(after, shut));
    rerender(draw([row("other", "mine"), row("busy", "working")], shut));
    // At most the row folding out where it last was, never the first place.
    expect(copies("sup")).toBeLessThanOrEqual(1);
    expect(copies("worker")).toBeLessThanOrEqual(1);
  });

  it("a row back where a fold holds it is drawn there, once", () => {
    const { rerender } = render(draw(before));
    const shut = { collapsedSections: new Set(["mine"]) };
    rerender(draw(before, shut));
    rerender(draw(after, shut));
    rerender(draw(before));
    expect([copies("sup"), copies("worker")]).toEqual([1, 1]);
  });

  // A tested surface has no way to list a key twice; its sources could.
  const twice = [row("x", "mine"), row("x", "working")];
  const doubledReports = (
    over: Partial<DataViewRenderProps<Row>> = {},
    rows = twice,
  ) => {
    vi.useFakeTimers();
    const reported = vi.fn<(error: unknown) => void>();
    const original = globalThis.reportError;
    globalThis.reportError = reported;
    try {
      const { rerender } = render(draw(rows, over));
      const drawn = copies("x");
      vi.advanceTimersByTime(1000);
      const early = reported.mock.calls.length;
      rerender(draw(rows, over));
      vi.advanceTimersByTime(5000);
      return {
        drawn,
        early,
        late: reported.mock.calls.map(([error]) => error as Error),
      };
    } finally {
      globalThis.reportError = original;
      vi.useRealTimers();
    }
  };

  it("a key two sections draw is drawn once, and reported once it lasts", () => {
    const { drawn, early, late } = doubledReports();
    expect(drawn).toBe(1);
    expect(early).toBe(0);
    expect(late.map((e) => e.name)).toEqual(["DoubledRowError"]);
    expect(late[0]!.message).toContain('"x"');
  });

  it("a key a collapsed section lists too is drawn where it shows", () => {
    const { drawn, late } = doubledReports({
      collapsedSections: new Set(["mine"]),
    });
    expect(drawn).toBe(1);
    expect(late).toEqual([]);
  });

  it("a key a closed row lists beneath it too is drawn where it shows", () => {
    // Beneath `p`, closed, in the first section; a row of its own in the next.
    const rows = [row("p", "mine"), row("x", "mine", "p"), row("x", "working")];
    const attach = {
      getKey: (r: Row) => (r.section === "mine" ? r.id : `${r.id}-own`),
      getParentKey: (r: Row) => r.parent,
      defaultExpanded: false,
    };
    const { drawn, late } = doubledReports(
      { attach } as unknown as Partial<DataViewRenderProps<Row>>,
      rows,
    );
    expect(drawn).toBe(1);
    expect(late).toEqual([]);
  });
});
