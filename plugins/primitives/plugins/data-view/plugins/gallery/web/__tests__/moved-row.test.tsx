import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { cleanup, render } from "@testing-library/react";
import {
  PluginProvider,
  type LoadedPlugin,
} from "@plugins/framework/plugins/web-sdk/core";
import type {
  DataViewRenderProps,
  FieldDef,
} from "@plugins/primitives/plugins/data-view/web";
import { sealedRowActivation } from "@plugins/primitives/plugins/data-view/web/testing";
import { GalleryView } from "../components/gallery-view";

// A section folding shut keeps drawing its last rows until the fold has run —
// in a hidden tab, for ever. A row that moves to another section meanwhile is
// drawn there alone (`DrawnAt`; the list's own cases: `list/moved-row`).

type Row = { id: string; section: string };

const FIELDS: FieldDef<Row>[] = [
  { id: "id", label: "Id", type: "text", value: (r) => r.id, primary: true },
  {
    id: "section",
    label: "Section",
    type: "enum",
    value: (r) => r.section,
    groupable: true,
    options: ["mine", "working"].map((value) => ({ value, label: value })),
  },
];
const plugin = {
  id: "gallery-moved-row-test",
  description: "moved row fixture",
  contributions: [],
} as unknown as LoadedPlugin;

function draw(rows: Row[], shut: string[] = []): React.ReactElement {
  const props: DataViewRenderProps<Row> = {
    revealSelection: true,
    placement: {},
    rows,
    fields: FIELDS,
    rowKey: (r) => r.id,
    state: {
      sort: [],
      query: "",
      filter: null,
      groupBy: { fieldId: "section", groupingId: "value" },
    },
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
    collapsedSections: new Set(shut),
    rowActivation: sealedRowActivation(() => () => {}),
    options: undefined,
  };
  return (
    <PluginProvider plugins={[plugin]}>
      <GalleryView {...(props as DataViewRenderProps<unknown>)} />
    </PluginProvider>
  );
}

beforeEach(() => {
  vi.spyOn(window, "requestAnimationFrame").mockImplementation(() => 1);
  vi.spyOn(window, "cancelAnimationFrame").mockImplementation(() => {});
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

it("a row leaving a section that is folding shut is drawn once", () => {
  const rest = [
    { id: "other", section: "mine" },
    { id: "busy", section: "working" },
  ];
  const before = [{ id: "x", section: "mine" }, ...rest];
  const { rerender } = render(draw(before));
  rerender(draw(before, ["mine"]));
  // The fold in flight still draws its rows.
  expect(document.querySelectorAll('[data-row-key="x"]').length).toBe(1);
  rerender(draw([{ id: "x", section: "working" }, ...rest], ["mine"]));
  expect(document.querySelectorAll('[data-row-key="x"]').length).toBe(1);
  expect(document.querySelectorAll('[data-row-key="other"]').length).toBe(1);
});
