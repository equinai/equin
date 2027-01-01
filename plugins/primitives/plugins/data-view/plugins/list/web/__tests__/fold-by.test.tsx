import { describe, it, expect, afterEach } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import {
  PluginProvider,
  type LoadedPlugin,
} from "@plugins/framework/plugins/web-sdk/core";
import {
  foldGroupExpandKey,
  HELD_ROW_KEYS_ATTR,
  type DataViewFoldedRows,
  type DrawnViewState,
} from "@plugins/primitives/plugins/data-view/core";
import {
  type DataViewFoldGroup,
  type DataViewRenderProps,
  type FieldDef,
} from "@plugins/primitives/plugins/data-view/web";
import { ListView } from "../components/list-view";

// `fold.by`: rows the fold does not keep gather into one fold row per value
// of the field, at the value's first row; a press opens it in place.
const plugin = {
  id: "data-view-list-fold-by-test",
  description: "list fold-by fixture",
  contributions: [],
} as unknown as LoadedPlugin;
// One array, so a rerender keeps the provider (and the list) mounted.
const PLUGINS = [plugin];

type Row = { id: string; bundle: string | null; needsYou: boolean };

const FIELDS: FieldDef<Row>[] = [
  { id: "id", label: "Id", type: "text", value: (r) => r.id, primary: true },
  { id: "bundle", label: "Bundle", type: "text", value: (r) => r.bundle },
  {
    id: "needsYou",
    label: "Needs you",
    type: "bool",
    value: (r) => r.needsYou,
  },
];

const ROWS: Row[] = [
  { id: "a", bundle: "code", needsYou: false },
  { id: "b", bundle: null, needsYou: false },
  { id: "c", bundle: "code", needsYou: true },
  { id: "d", bundle: "news", needsYou: false },
  { id: "e", bundle: "code", needsYou: false },
];

const STATE: DrawnViewState = {
  sort: [],
  query: "",
  filter: null,
  fold: { by: "bundle" },
};

function renderList(over: Partial<DataViewRenderProps<Row>> = {}): {
  changes: { id: string; expanded: boolean }[][];
  rerender: (over: Partial<DataViewRenderProps<Row>>) => void;
} {
  const changes: { id: string; expanded: boolean }[][] = [];
  const props: DataViewRenderProps<Row> = {
    revealSelection: true,
    placement: {},
    rows: ROWS,
    fields: FIELDS,
    rowKey: (r) => r.id,
    state: STATE,
    setSort: () => {},
    setSortDirection: () => {},
    updateViewOptions: () => {},
    hideField: () => {},
    sortHeader: { active: [], sortable: new Set<string>() },
    setFilter: () => {},
    keep: "test",
    setExpanded: (c) => changes.push([...c]),
    now: 0,
    groupOrder: "asc",
    rowsComplete: true,
    sectioning: { kind: "bucket" },
    options: undefined,
    ...over,
  };
  const tree = (p: DataViewRenderProps<Row>) => (
    <PluginProvider plugins={PLUGINS}>
      <ListView {...(p as DataViewRenderProps<unknown>)} />
    </PluginProvider>
  );
  const { rerender } = render(tree(props));
  return {
    changes,
    rerender: (more) => rerender(tree({ ...props, ...more })),
  };
}

/** What the list draws, top to bottom: rows by key, fold rows as `[value]`. */
const drawn = (): string[] =>
  [...document.querySelectorAll("[data-row-key], [data-fold-row]")].map((el) =>
    el.hasAttribute("data-fold-row")
      ? `[${el.getAttribute("data-fold-row")}]`
      : el.getAttribute("data-row-key")!,
  );

/** Press a fold row (its toggle). */
const press = (value: string): void => {
  fireEvent.click(document.querySelector(`[data-fold-row="${value}"]`)!);
};

afterEach(cleanup);

describe("data-view list: fold by a field", () => {
  // Whether the `code` fold row is open (a closing fold keeps its members
  // mounted while it folds away, so the row's own state is what is asked).
  const codeOpen = (): string | null =>
    document
      .querySelector('[data-fold-row="code"]')!
      .getAttribute("aria-expanded");
  const newsOpen = (): string | null =>
    document
      .querySelector('[data-fold-row="news"]')!
      .getAttribute("aria-expanded");

  it("draws one closed fold row per value at its first row; rows with no value stay", () => {
    renderList();
    expect(drawn()).toEqual(["[code]", "b", "[news]"]);
    const code = document.querySelector('[data-fold-row="code"]')!;
    expect(code.textContent).toContain("code");
    // a, c, e
    expect(code.textContent).toContain("3");
    expect(code.getAttribute("aria-expanded")).toBe("false");
    // Closed, it stands for its first member on screen (a paged read's
    // viewport measures `[data-row-key]`).
    expect(code.getAttribute("data-row-key")).toBe("a");
    // …and for every other member it counts, so their pages stay held too
    // (an older member's page released would take it out of the fold row).
    expect(JSON.parse(code.getAttribute(HELD_ROW_KEYS_ATTR)!)).toEqual([
      "c",
      "e",
    ]);
  });

  it("open, it holds no member's key: each member draws its own", () => {
    renderList();
    press("code");
    const code = document.querySelector('[data-fold-row="code"]')!;
    expect(code.hasAttribute("data-row-key")).toBe(false);
    expect(code.hasAttribute(HELD_ROW_KEYS_ATTR)).toBe(false);
  });

  it("reports the rows its fold rows stand for: an open one's held, every member drawn away", () => {
    const reports: DataViewFoldedRows[] = [];
    const reportFoldedRows = (rows: DataViewFoldedRows) => reports.push(rows);
    renderList({ reportFoldedRows });
    // Closed: `a` is worn by the fold row; `c` and `e` are drawn nowhere.
    expect(reports.at(-1)).toEqual({ held: [], away: ["c", "e"] });
    press("code");
    expect(reports.at(-1)).toEqual({
      held: ["a", "c", "e"],
      away: ["a", "c", "e"],
    });
    press("code");
    expect(reports.at(-1)).toEqual({ held: [], away: ["c", "e"] });
  });

  it("a press opens it in place, and writes nothing to the view's expand map", () => {
    const { changes } = renderList();
    press("code");
    expect(codeOpen()).toBe("true");
    expect(changes).toEqual([]);
  });

  it("starts closed whatever the saved expand map holds", () => {
    renderList({ expanded: { [foldGroupExpandKey("bundle", "code")]: true } });
    expect(codeOpen()).toBe("false");
  });

  it("opening a fold row closes the open one", () => {
    renderList();
    press("code");
    press("news");
    expect(codeOpen()).toBe("false");
    expect(newsOpen()).toBe("true");
  });

  it("opening a fold row closes the one open because it holds the selected row", () => {
    const { rerender } = renderList({ selectedRowId: "c" });
    expect(codeOpen()).toBe("true");
    press("news");
    expect(codeOpen()).toBe("false");
    rerender({ selectedRowId: "c" });
    expect(codeOpen()).toBe("false");
  });

  it("closing the open fold row leaves every fold row closed", () => {
    renderList();
    press("news");
    press("news");
    expect(codeOpen()).toBe("false");
    expect(newsOpen()).toBe("false");
  });

  it("a click on another row closes the open fold row", () => {
    renderList();
    press("code");
    fireEvent.click(document.querySelector('[data-row-key="b"]')!);
    expect(codeOpen()).toBe("false");
  });

  it("a click inside the open group closes nothing", () => {
    renderList();
    press("code");
    fireEvent.click(document.querySelector('[data-row-key="c"]')!);
    expect(codeOpen()).toBe("true");
  });

  it("a click on empty space of the list closes the open fold row", () => {
    renderList();
    press("code");
    const root = document
      .querySelector('[data-fold-row="code"]')!
      .closest("[data-fold-group]")!.parentElement!;
    fireEvent.click(root);
    expect(codeOpen()).toBe("false");
  });

  it("open, it draws its members beneath it, in the view's order", () => {
    renderList();
    press("code");
    expect(drawn()).toEqual(["[code]", "a", "c", "e", "b", "[news]"]);
  });

  it("a selected member opens its fold row", () => {
    renderList({ selectedRowId: "d" });
    expect(drawn()).toEqual(["[code]", "b", "[news]", "d"]);
  });

  it("a press collapses a fold row holding the selected row, and the selection keeps it shut", () => {
    const { rerender } = renderList({ selectedRowId: "c" });
    expect(codeOpen()).toBe("true");
    press("code");
    expect(codeOpen()).toBe("false");
    // The selection (and the reader) stay on c.
    rerender({ selectedRowId: "c" });
    expect(codeOpen()).toBe("false");
    // A press opens it again…
    press("code");
    expect(codeOpen()).toBe("true");
    // …and a press closes it again.
    press("code");
    rerender({ selectedRowId: "c" });
    expect(codeOpen()).toBe("false");
  });

  it("a collapse holds for one selection: selecting a member again reveals it", () => {
    const { rerender } = renderList({ selectedRowId: "c" });
    press("code");
    expect(codeOpen()).toBe("false");
    // Selected elsewhere: still shut.
    rerender({ selectedRowId: "b" });
    expect(codeOpen()).toBe("false");
    // A member selected (a link, the reader's next) — even c again — is
    // revealed again.
    rerender({ selectedRowId: "c" });
    expect(codeOpen()).toBe("true");
  });

  it("draws the surface's summary, and offers Open as a view while the read can grow", () => {
    const opened: DataViewFoldGroup[] = [];
    renderList({
      rowsComplete: false,
      foldBy: {
        renderSummary: (g) => `from ${g.rows.map((r) => r.id).join("+")}`,
        openAsView: (g) => opened.push(g as DataViewFoldGroup),
      },
    });
    press("news");
    expect(screen.getByText("from a+c+e")).toBeTruthy();
    // The rows it holds — what opening it shows — even while more may load.
    const text = document.querySelector('[data-fold-row="code"]')!.textContent;
    expect(text).toContain("code3");
    expect(text).not.toContain("3+");
    fireEvent.click(screen.getByText("Open news as a view"));
    expect(opened.map((g) => g.valueKey)).toEqual(["news"]);
  });

  it("renderOpen: members false — an open fold row opens onto the surface's body alone", () => {
    renderList({
      foldBy: {
        renderOpen: (g) =>
          g.valueKey === "code"
            ? { body: <p>{`itinerary of ${g.label}`}</p>, members: false }
            : undefined,
      },
    });
    press("code");
    expect(screen.getByText("itinerary of code")).toBeTruthy();
    expect(drawn()).toEqual(["[code]", "b", "[news]"]);
    // undefined: the members, as without it.
    // code, folding away, keeps its body (never its members).
    press("news");
    expect(drawn()).toEqual(["[code]", "b", "[news]", "d"]);
  });

  it("renderOpen: a body drawn above the fold row's real members", () => {
    renderList({
      foldBy: {
        renderOpen: (g) => ({
          body: <p>{`itinerary of ${g.label}`}</p>,
          members: true,
        }),
      },
    });
    press("code");
    const body = screen.getByText("itinerary of code");
    // Its members are drawn too, as rows of the list, under the body.
    expect(drawn()).toEqual(["[code]", "a", "c", "e", "b", "[news]"]);
    const firstMember = document.querySelector('[data-row-key="a"]')!;
    expect(
      body.compareDocumentPosition(firstMember) &
        Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
  });

  it("no Open as a view once every row is loaded", () => {
    renderList({ foldBy: { openAsView: () => {} } });
    press("news");
    expect(screen.queryByText("Open news as a view")).toBeNull();
  });

  it("draws the surface's actions on the fold row, each pressed apart from the row", () => {
    const acted: string[] = [];
    const { changes } = renderList({
      foldBy: {
        renderActions: (g) =>
          g.valueKey === "news" ? null : (
            <button
              type="button"
              onClick={() => acted.push(g.rows.map((r) => r.id).join("+"))}
            >
              Done all
            </button>
          ),
      },
    });
    // A hover cluster mounts once its row is reached (row-actions).
    for (const row of document.querySelectorAll("[data-fold-row]"))
      fireEvent.pointerOver(row);
    // One per group that offers it: news offers none.
    expect(screen.getAllByText("Done all")).toHaveLength(1);
    fireEvent.click(screen.getByText("Done all"));
    expect(acted).toEqual(["a+c+e"]);
    // The action is no press on the row: nothing opened.
    expect(changes).toEqual([]);
  });
  // report-1796228974-4h1xlu: Done all on a bundle — an open fold row (and
  // its members) leaving the list under the same query is still drawn while
  // it folds out, so a framed list must place pieces it holds no entry for.
  it("a framed list draws an open fold row whose rows all leave the list", () => {
    const { rerender } = renderList({
      options: { frame: "section" },
      selectedRowId: "c",
    });
    expect(drawn()).toEqual(["[code]", "a", "c", "e", "b", "[news]"]);
    rerender({
      options: { frame: "section" },
      selectedRowId: "c",
      rows: ROWS.filter((r) => r.bundle !== "code"),
    });
    // The leaving rows are still drawn (folding out), and nothing crashed.
    expect(drawn()).toContain("b");
    expect(drawn()).toContain("[news]");
  });
  // A Done all on a bundle holding a pinned thread (or one member marked
  // done): the fold row stays, so the section sees no row leave — the members
  // it lost fold away inside it, still drawn (inert) while they go.
  // The rows' order as a live read answers them (by id), which places an
  // open fold row's anchor.
  const BY_ID = (x: Row, y: Row) => (x.id < y.id ? -1 : x.id > y.id ? 1 : 0);

  it("open, it keeps its place when its first row leaves; closed, it takes its read place", () => {
    const { rerender } = renderList({ readOrder: BY_ID });
    press("code");
    // a (its first row) leaves: the read places `code` at c, after b.
    const rows = ROWS.filter((r) => r.id !== "a");
    rerender({ rows });
    const before = (x: string, y: string) =>
      drawn().indexOf(x) < drawn().indexOf(y);
    expect(codeOpen()).toBe("true");
    expect(before("[code]", "b")).toBe(true);
    press("code");
    rerender({ rows });
    expect(codeOpen()).toBe("false");
    expect(before("b", "[code]")).toBe(true);
  });

  it("open, a row of its value arriving above it does not move it", () => {
    const { rerender } = renderList({ readOrder: BY_ID });
    press("code");
    // A new row of `code` sorts first, before b and before the anchor (a).
    const rows = [{ id: "0", bundle: "code", needsYou: false }, ...ROWS];
    rerender({ rows });
    expect(drawn().slice(0, 1)).toEqual(["[code]"]);
    expect(drawn().indexOf("0")).toBeGreaterThan(0);
    // A row of no value sorting before the anchor stays above it.
    rerender({ rows: [{ id: "0", bundle: null, needsYou: false }, ...ROWS] });
    expect(drawn()[0]).toBe("0");
    expect(drawn()[1]).toBe("[code]");
  });

  it("open, it leaves once none of its rows is loaded", () => {
    const { rerender } = renderList({ readOrder: BY_ID });
    press("code");
    rerender({ rows: ROWS.filter((r) => r.bundle !== "code") });
    // Drawn only while it folds out (held inert, `useRowFold`).
    expect(
      document.querySelector('[data-fold-row="code"]')?.closest("[inert]"),
    ).not.toBeNull();
  });

  it("a member leaving an open fold row folds away inside it", () => {
    const { rerender } = renderList();
    press("code");
    expect(drawn()).toEqual(["[code]", "a", "c", "e", "b", "[news]"]);
    rerender({
      rows: ROWS.filter((r) => r.id !== "c" && r.id !== "e"),
    });
    expect(drawn()).toEqual(["[code]", "a", "c", "e", "b", "[news]"]);
    const fold = (key: string) =>
      document
        .querySelector(`[data-row-key="${key}"]`)!
        .closest("[data-state]")!;
    expect(fold("c").getAttribute("data-state")).toBe("closed");
    expect(fold("e").getAttribute("data-state")).toBe("closed");
    expect(fold("a").getAttribute("data-state")).toBe("open");
  });

  it("rows leaving with a released page land as they are: the placeholder stands for them", () => {
    const { rerender } = renderList();
    expect(drawn()).toEqual(["[code]", "b", "[news]"]);
    // The read released the page holding `a` and `b`: a placeholder before.
    rerender({
      rows: ROWS.filter((r) => r.id !== "a" && r.id !== "b"),
      placeholders: { before: [{ key: "page:0", rows: 2 }], after: [] },
    });
    // Nothing folds out: `b` is gone at once (its room is the placeholder's),
    // and CODE's fold row, whose first row was released, is not re-placed.
    expect(drawn()).not.toContain("b");
    expect(drawn()).toEqual(["[news]"]);
  });

  it("members dropped by a new query land as they are", () => {
    const { rerender } = renderList();
    press("code");
    rerender({
      rows: ROWS.filter((r) => r.id !== "a"),
      state: { ...STATE, query: "c" },
    });
    expect(drawn()).not.toContain("a");
  });
  // Two quick Dones: the second leaver was the first one's anchor — both
  // stay drawn, in their places, while they fold.
  it("a member leaving after the one anchored to it keeps both folding", () => {
    const { rerender } = renderList();
    press("code");
    rerender({
      rows: ROWS.filter((r) => r.id !== "e"),
    });
    rerender({
      rows: ROWS.filter((r) => r.id !== "e" && r.id !== "c"),
    });
    expect(drawn()).toEqual(["[code]", "a", "c", "e", "b", "[news]"]);
  });
});
