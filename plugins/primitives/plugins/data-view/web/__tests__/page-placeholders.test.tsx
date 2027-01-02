/**
 * A paged read's pages past the stale budget, drawn by the DataView as
 * height-keeping placeholders — against a laid-out page (`mountPagedDataView`,
 * `web/testing`, `"stack"` layout): every `[data-row-key]` element stacks in
 * document order (a row its own height, a placeholder its `style.height`)
 * inside a scroller whose `scrollTop` the test drives, and an
 * IntersectionObserver that answers from that layout, as a browser does. A
 * bare test view isolates the body; each real view runs the same contract in
 * its own `paged-conformance.test.tsx`.
 *
 * - a consumer's paging: a placeholder is one element per page, as tall as
 *   its rows at the measured row pitch, drawn through `primitives/loading`;
 *   on screen it is reported to the read by its key (which subscribes the
 *   page again); a release moves nothing; a landing that changed size, or
 *   an `isPaged` read's far pages leaving (it draws no placeholder), moves
 *   the reader by exactly the room that changed and writes no scroll —
 *   keeping the reader is the scroll owner's, run in a browser;
 * - a live source scrolled deep: the rows drawn stay bounded (the live band
 *   plus the stale budget) whatever the depth, the rest standing as
 *   placeholders — every row of the read accounted for;
 * - a live source grouped into server sections: a section whose first page
 *   is still loading holds the room of its counted rows, so the sections
 *   below it do not move when its rows land.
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

import { act, cleanup, waitFor } from "@testing-library/react";
import type { ReactElement } from "react";
import { markDeferredLoadComplete } from "@plugins/framework/plugins/web-sdk/core";
import { resetDeferredLoadStateForTests } from "@plugins/framework/plugins/web-sdk/core/testing";
import { queryKeyFor } from "@plugins/network/plugins/live/plugins/live-state/web";
import { textField } from "@plugins/fields/plugins/text/plugins/config/core";
import { floatField } from "@plugins/fields/plugins/float/plugins/config/core";
import { liveCollection } from "@plugins/network/plugins/live/core";
import type {
  DataViewPaging,
  DataViewRenderProps,
  DataViewVisibleRows,
  FieldDef,
} from "../../core";
import { fieldOverrides } from "../../core";
import { liveDataSource } from "../internal/live-data-source";
import { SectionBody } from "../components/section-body";
import type { DataViewSourceBundle } from "../internal/body-types";
import {
  consumerPaging,
  mountPagedDataView,
  PAGED_VIEWPORT_PX as VIEW,
  type PagedDataView,
} from "../testing";

type Item = { id: string; n: number };

const FIELDS: FieldDef<Item>[] = [
  { id: "n", label: "N", type: "number", value: (r) => r.n },
];

/** The one view: a row per entry, marked with its row key as every view's is. */
function TestList(props: DataViewRenderProps<unknown>): ReactElement {
  return (
    <ul data-testid="rows">
      {(props.rows as Item[]).map((r, i) => (
        <li key={props.rowKey(r, i)} data-row-key={props.rowKey(r, i)}>
          {r.id}
        </li>
      ))}
    </ul>
  );
}

/** Mount the test list over `bundle()` — re-read on every `rerender`. */
const mount = (bundle: () => DataViewSourceBundle<Item>): PagedDataView =>
  mountPagedDataView({
    view: { type: "list", component: TestList },
    bundle,
    layout: "stack",
  });

/** The in-memory origin over `rows`, paged by `paging`. */
const held = (rows: Item[], paging: DataViewPaging<Item>) => ({
  fields: FIELDS,
  rows,
  rowKey: (r: Item) => r.id,
  paging,
});

beforeEach(() => {
  resetDeferredLoadStateForTests();
});
afterEach(() => {
  cleanup();
  resetDeferredLoadStateForTests();
});

// ── A consumer's paging: what the body draws and reports ─────────────────

const items = (from: number, to: number): Item[] =>
  Array.from({ length: to - from }, (_, i) => ({
    id: `c${from + i}`,
    n: from + i,
  }));

describe("page placeholders — what the DataView draws", () => {
  it("one element per page, as tall as its rows; on screen, reported to the read by its key", async () => {
    const reports: DataViewVisibleRows[] = [];
    let rows = items(0, 10);
    let paging = consumerPaging<Item>([], [], reports);
    const view = mount(() => held(rows, paging));
    await waitFor(() => expect(view.drawnRows()).toHaveLength(10));
    view.scrollTo(0);
    await view.settle();
    // Rows c4… shown, and two far pages of 2 rows before them, one after.
    rows = items(4, 10);
    paging = consumerPaging(
      [
        { key: "page-a", rows: 2 },
        { key: "page-b", rows: 2 },
      ],
      [{ key: "page-z", rows: 3 }],
      reports,
    );
    view.rerender();
    // page-a / page-b at the room c0–c3 took (20px each); page-z, standing
    // for rows never drawn, at the pitch measured from the rows: 20px.
    expect(view.placeholders()).toEqual([
      { key: "page-a", height: "40px" },
      { key: "page-b", height: "40px" },
      { key: "page-z", height: "60px" },
    ]);
    // Never a row: no field rendered. Released is deferred, not loading.
    const first = view.element("page-a");
    expect(first.hasAttribute("data-deferred")).toBe(true);
    expect(first.hasAttribute("aria-busy")).toBe(false);
    expect(first.querySelector('[aria-busy], [role="status"]')).toBeNull();
    expect(first.textContent).toBe("");
    expect(view.drawnRows()).toEqual(items(4, 10).map((r) => r.id));

    // At the top: the placeholders are what is on screen, named by key.
    view.scrollTo(0);
    await view.settle();
    expect(reports.at(-1)).toEqual({
      kind: "rows",
      first: "page-a",
      last: "c9",
    });
  });

  it("rows on their way for the first time are loading, not deferred", async () => {
    const rows = items(0, 10);
    const paging = consumerPaging<Item>(
      [],
      [{ key: "page-z", rows: 3, loading: true }],
      [],
    );
    const view = mount(() => held(rows, paging));
    await waitFor(() => expect(view.drawnRows()).toHaveLength(10));
    const first = view.element("page-z");
    expect(first.getAttribute("aria-busy")).toBe("true");
    expect(first.hasAttribute("data-deferred")).toBe(false);
    expect(first.querySelector('[role="status"]')).not.toBeNull();
  });

  it("a page released above the viewport is drawn at exactly the room its rows took: nothing moves, nothing is anchored", async () => {
    const reports: DataViewVisibleRows[] = [];
    let rows = items(0, 10);
    let paging = consumerPaging<Item>([], [], reports);
    const view = mount(() => held(rows, paging));
    // c0–c3 are tall; the rows on screen (and so the pitch) are 20px.
    view.setRowHeight((key) =>
      ["c0", "c1", "c2", "c3"].includes(key) ? 50 : 20,
    );
    await waitFor(() => expect(view.drawnRows()).toHaveLength(10));
    // c5 at the top of the screen: 4 × 50 + 20 above it.
    view.scrollTo(220);
    await view.settle();
    expect(view.layoutOf("c5").top).toBe(0);
    expect(reports.at(-1)).toEqual({ kind: "rows", first: "c5", last: "c9" });
    view.clearScrollWrites();

    // c0–c3 released past the budget: one placeholder as tall as they were
    // (4 × 50), not 4 rows at the 20px pitch.
    rows = items(4, 10);
    paging = consumerPaging([{ key: "page-a", rows: 4 }], [], reports);
    view.rerender();
    expect(view.placeholders()).toEqual([{ key: "page-a", height: "200px" }]);
    expect(view.scrollTop()).toBe(220);
    expect(view.layoutOf("c5").top).toBe(0);
    // Held by the layout itself — the scroller was never written.
    expect(view.scrollWrites()).toBe(0);

    // And back: the page's rows land in its place — taller than they were
    // (changed while away): the reader moves by exactly what they grew
    // (4 × 10 px), and the body writes nothing. Keeping the reader is the
    // scroll owner's (every product scroller is owned; this harness scroller
    // is a plain box): `e2e/live-pages-scroll.ts` runs it in a browser.
    view.setRowHeight((key) =>
      ["c0", "c1", "c2", "c3"].includes(key) ? 60 : 20,
    );
    rows = items(0, 10);
    paging = consumerPaging([], [], reports);
    view.rerender();
    expect(view.placeholders()).toEqual([]);
    expect(view.scrollWrites()).toBe(0);
    expect(view.scrollTop()).toBe(220);
    expect(view.layoutOf("c5").top).toBe(40);
  });

  it("several pages released at once share their rows' room row for row", async () => {
    const reports: DataViewVisibleRows[] = [];
    let rows = items(0, 10);
    let paging = consumerPaging<Item>([], [], reports);
    const view = mount(() => held(rows, paging));
    view.setRowHeight((key) => (key === "c0" ? 80 : 20));
    await waitFor(() => expect(view.drawnRows()).toHaveLength(10));
    view.scrollTo(140);
    await view.settle();
    rows = items(4, 10);
    paging = consumerPaging(
      [
        { key: "page-a", rows: 1 },
        { key: "page-b", rows: 3 },
      ],
      [],
      reports,
    );
    view.rerender();
    expect(view.placeholders()).toEqual([
      { key: "page-a", height: "80px" },
      { key: "page-b", height: "60px" },
    ]);
    expect(view.scrollTop()).toBe(140);
  });

  it("a read whose rows sit among others' (isPaged) draws no placeholder", async () => {
    const reports: DataViewVisibleRows[] = [];
    const paging = consumerPaging<Item>(
      [{ key: "page-a", rows: 2 }],
      [{ key: "page-z", rows: 2 }],
      reports,
      (r) => r.n >= 5,
    );
    const view = mount(() => held(items(0, 10), paging));
    await waitFor(() => expect(view.drawnRows()).toHaveLength(10));
    expect(view.placeholders()).toEqual([]);
  });

  it("under isPaged, the read's far pages leaving the rows above the viewport move the reader by their room, writing no scroll", async () => {
    const reports: DataViewVisibleRows[] = [];
    const isPaged = () => true;
    let rows = items(0, 10);
    let paging = consumerPaging<Item>([], [], reports, isPaged);
    const view = mount(() => held(rows, paging));
    await waitFor(() => expect(view.drawnRows()).toHaveLength(10));
    view.scrollTo(100);
    await view.settle();
    expect(view.layoutOf("c5").top).toBe(0);
    view.clearScrollWrites();

    // c0–c3 released past the budget: no placeholder is drawn, their rows
    // simply leave — 80px less above the reader. The body writes nothing:
    // the scroll owner keeps the reader's row by its key (in a browser:
    // `e2e/live-pages-scroll.ts`; this harness scroller is a plain box).
    rows = items(4, 10);
    paging = consumerPaging([{ key: "page-a", rows: 4 }], [], reports, isPaged);
    view.rerender();
    expect(view.placeholders()).toEqual([]);
    expect(view.scrollWrites()).toBe(0);
    expect(view.layoutOf("c5").top).toBe(-80);

    // And back: the page's rows land above, as tall as they left.
    rows = items(0, 10);
    paging = consumerPaging([], [], reports, isPaged);
    view.rerender();
    expect(view.scrollWrites()).toBe(0);
    expect(view.scrollTop()).toBe(100);
    expect(view.layoutOf("c5").top).toBe(0);
  });
});

// ── A live source scrolled deep ──────────────────────────────────────────

const TOTAL = 80;
let n = 0;
const items_ = () =>
  liveCollection(`test.data-view.page-placeholders-${n++}`, {
    fields: { n: floatField({ label: "N" }) },
    carry: { fields: { id: textField() } },
    id: "id",
    sortable: ["n"],
    default: { orderBy: [["n", "asc"]], limit: 2 },
    maxLimit: 6,
  });

const keyOf = (i: number) => JSON.stringify([String(i), `c${i}`]);
const rankOf = (key: string) => Number((JSON.parse(key) as string[])[0]);
/** The server: each window tuple answered as Postgres would, over rows 0 … TOTAL − 1. */
function windowOf(params: Record<string, string>) {
  const after = params.after === undefined ? -1 : rankOf(params.after);
  const until = params.until === undefined ? Infinity : rankOf(params.until);
  const out = [];
  for (let i = after + 1; i < TOTAL && i <= until; i++) {
    out.push({ id: `c${i}`, n: i, $key: keyOf(i) });
    if (out.length === Number(params.limit)) break;
  }
  return out;
}

describe("page placeholders — a live source scrolled deep", () => {
  it("the rows drawn stay bounded however deep the read goes; the rest stand as placeholders", async () => {
    const c = items_();
    const source = liveDataSource(c, { searchable: [], ...TEST_SURFACE });
    const view = mount(() => ({ source }));
    const { notifications, queryClient } = view;
    // Every subscribed tuple is answered a tick later, as a sub-ack would.
    const observe = notifications.observe.bind(notifications);
    vi.spyOn(notifications, "observe").mockImplementation(
      (key, params = {}, ...rest) => {
        observe(key, params, ...rest);
        if (key !== c.key) return;
        setTimeout(() =>
          act(() => {
            queryClient.setQueryData(
              queryKeyFor(key, params),
              windowOf(params as Record<string, string>),
            );
          }),
        );
      },
    );
    act(() => {
      queryClient.setQueryData(
        queryKeyFor(c.key, { limit: "2" }),
        windowOf({ limit: "2" }),
      );
    });
    await waitFor(() => expect(view.drawnRows()).toEqual(["c0", "c1"]));

    // Scroll to the bottom again and again: the sentinel pages the read in,
    // and the pages left behind are released.
    const bottom = () => Math.max(0, view.contentHeight() - VIEW);
    for (let i = 0; i < 400; i++) {
      view.scrollTo(bottom());
      await act(() => new Promise<void>((resolve) => setTimeout(resolve, 20)));
      if (
        view.drawnRows().includes(`c${TOTAL - 1}`) &&
        view.placeholders().length > 0
      ) {
        break;
      }
    }
    expect(view.drawnRows()).toContain(`c${TOTAL - 1}`);
    // Held still at the bottom: the viewport settles, the far pages go.
    view.scrollTo(bottom());
    await view.settle();
    await view.settle();
    view.scrollTo(bottom());
    await view.settle();

    const shown = view.drawnRows();
    // The live band (the pages on screen ± 2, each at most 2·step rows) and
    // the stale budget (8 steps of 2 rows) — never the whole read.
    expect(shown.length).toBeLessThanOrEqual(5 * 4 + 16);
    expect(shown.at(-1)).toBe(`c${TOTAL - 1}`);
    // Every row of the read accounted for: drawn, or inside a placeholder of
    // the pitch's height per row it stands for.
    const ph = view.placeholders();
    expect(ph.length).toBeGreaterThan(0);
    const standIn = ph.reduce((sum, p) => sum + parseFloat(p.height) / 20, 0);
    expect(shown.length + standIn).toBe(TOTAL);
    // The rows drawn are the order's tail, after the placeholders.
    const firstShown = Number(shown[0]!.slice(1));
    expect(shown).toEqual(
      Array.from(
        { length: TOTAL - firstShown },
        (_, i) => `c${firstShown + i}`,
      ),
    );
    expect(view.layoutOf(ph[0]!.key!).top).toBeLessThan(
      view.layoutOf(shown[0]!).top,
    );
  }, 60_000);
});

// ── Server sections: a section loading late ─────────────────────────────

let g = 0;
const grouped_ = () =>
  liveCollection(`test.data-view.section-loading-${g++}`, {
    fields: { g: textField({ label: "G" }), n: floatField({ label: "N" }) },
    carry: { fields: { id: textField() } },
    id: "id",
    sortable: ["n"],
    default: { orderBy: [["n", "asc"]], limit: 10 },
    maxLimit: 20,
  });

type GRow = { id: string; g: string; n: number };

/** Each section: its value and the ids of its rows (one row per id). */
const SECTIONS: Record<string, string[]> = {
  a: ["a0", "a1"],
  b: ["b0", "b1", "b2"],
  c: ["c0", "c1"],
};

/**
 * The declared sections as a grouped view draws them: each section's rows
 * (marked, 20 px each in the stack layout), then its band — the section's
 * paging footer and, while it loads, the room it holds.
 */
function SectionedList(props: DataViewRenderProps<unknown>): ReactElement {
  if (props.sectioning.kind !== "declared") {
    return <div data-testid="not-declared">{props.sectioning.kind}</div>;
  }
  return (
    <div>
      {props.sectioning.sections.map((section) => (
        <section key={section.key}>
          {(section.rows as GRow[]).map((r, i) => (
            <div key={props.rowKey(r, i)} data-row-key={props.rowKey(r, i)}>
              {r.id}
            </div>
          ))}
          <SectionBody
            section={{
              key: section.key,
              label: section.label,
              count: { kind: "exact", n: section.count },
              entries: [],
              paging: section.paging,
            }}
            foldLines={undefined}
          >
            {null}
          </SectionBody>
        </section>
      ))}
    </div>
  );
}

describe("page placeholders — a server section loading late", () => {
  it("holds its counted rows' room, so nothing below it moves when they land", async () => {
    const c = grouped_();
    const source = liveDataSource(c, { searchable: [], ...TEST_SURFACE });
    const overrides = fieldOverrides(c, { g: { groupable: true } });
    const view = mountPagedDataView<GRow>({
      view: { type: "list", component: SectionedList },
      bundle: () => ({ source, overrides }) as DataViewSourceBundle<GRow>,
      layout: "stack",
      state: {
        sort: [],
        filter: null,
        query: "",
        groupBy: { fieldId: "g", groupingId: "value" },
      },
    });
    // Every plugin tier is loaded: a field's operators and groupings resolve.
    act(() => markDeferredLoadComplete());
    const { notifications, queryClient } = view;
    const rowsOf = (value: string) =>
      SECTIONS[value]!.map((id, i) => ({
        id,
        g: value,
        n: i,
        $key: JSON.stringify([String(i), id]),
      }));
    // "b"'s first page waits until the test lets it land; the others answer
    // a tick after they are asked, as a sub-ack would.
    let landB: (() => void) | null = null;
    const observe = notifications.observe.bind(notifications);
    vi.spyOn(notifications, "observe").mockImplementation(
      (key, params = {}, ...rest) => {
        observe(key, params, ...rest);
        const answer = (data: unknown) => () =>
          act(() => {
            queryClient.setQueryData(queryKeyFor(key, params), data);
          });
        if (key !== c.key) return;
        const where = String((params as Record<string, string>).where);
        const value = ["a", "b", "c"].find((v) => where.includes(`"${v}"`))!;
        if (value === "b") landB = answer(rowsOf("b"));
        else setTimeout(answer(rowsOf(value)));
      },
    );

    // The grouping read (subscribed at mount) answers: three sections.
    act(() => {
      queryClient.setQueryData(
        queryKeyFor(
          `${c.key}:groups`,
          c.groups.groups.encode({
            groupBy: "g",
            limit: 100,
            orderBy: [["value", "asc"]],
          }),
        ),
        Object.entries(SECTIONS).map(([value, ids]) => ({
          value,
          count: ids.length,
        })),
      );
    });
    await waitFor(() =>
      expect(view.drawnRows()).toEqual(["a0", "a1", "c0", "c1"]),
    );
    await waitFor(() => expect(landB).not.toBeNull());
    // Before any row was measured "b" stood at the default pitch; once the
    // drawn rows settle it follows their measured pitch.
    await view.settle();
    // "b" is loading: one placeholder holds its 3 rows' room at the rows'
    // pitch, between "a"'s rows and "c"'s.
    expect(view.placeholders()).toEqual([
      { key: "dv-section-loading:b", height: "60px" },
    ]);
    const before = view.layoutOf("c0").top;
    expect(before).toBe(40 + 60);

    landB!();
    await waitFor(() =>
      expect(view.drawnRows()).toEqual([
        "a0",
        "a1",
        "b0",
        "b1",
        "b2",
        "c0",
        "c1",
      ]),
    );
    expect(view.placeholders()).toEqual([]);
    // Nothing below "b" moved.
    expect(view.layoutOf("c0").top).toBe(before);
  });
});

/** The declared sections as headers alone (every one collapsed), 20 px each. */
function HeadersOnly(props: DataViewRenderProps<unknown>): ReactElement {
  if (props.sectioning.kind !== "declared") {
    return <div>{props.sectioning.kind}</div>;
  }
  return (
    <div>
      {props.sectioning.sections.map((s) => (
        <div key={s.key} data-row-key={s.key}>
          {s.label}
        </div>
      ))}
    </div>
  );
}

describe("server sections — more groups than one page", () => {
  it("the next groups load when the list's end is reached, a page each time, and only then", async () => {
    const c = grouped_();
    const source = liveDataSource(c, { searchable: [], ...TEST_SURFACE });
    const overrides = fieldOverrides(c, { g: { groupable: true } });
    const view = mountPagedDataView<GRow>({
      view: { type: "list", component: HeadersOnly },
      bundle: () => ({ source, overrides }) as DataViewSourceBundle<GRow>,
      layout: "stack",
      state: {
        sort: [],
        filter: null,
        query: "",
        groupBy: { fieldId: "g", groupingId: "value" },
      },
    });
    act(() => markDeferredLoadComplete());
    const pageKey = (limit: number) =>
      queryKeyFor(
        `${c.key}:groups`,
        c.groups.groups.encode({
          groupBy: "g",
          limit,
          orderBy: [["value", "asc"]],
        }),
      );
    const names = Array.from(
      { length: 250 },
      (_, i) => `g${String(i).padStart(3, "0")}`,
    );
    const answer = (limit: number) =>
      act(() => {
        view.queryClient.setQueryData(
          pageKey(limit),
          names.slice(0, limit).map((value) => ({ value, count: 1 })),
        );
      });
    const asked = (limit: number) =>
      view.queryClient.getQueryCache().find({
        queryKey: pageKey(limit),
        exact: true,
      }) !== undefined;

    answer(100);
    await waitFor(() => expect(view.drawnRows()).toHaveLength(100));
    await view.settle();
    // The end is far below the screen: nothing more is asked for.
    expect(asked(200)).toBe(false);

    view.scrollTo(view.contentHeight());
    await waitFor(() => expect(asked(200)).toBe(true));
    // Growing, every header stays.
    expect(view.drawnRows()).toHaveLength(100);
    answer(200);
    await waitFor(() => expect(view.drawnRows()).toEqual(names.slice(0, 200)));
    await view.settle();
    expect(asked(300)).toBe(false);

    view.scrollTo(view.contentHeight());
    await waitFor(() => expect(asked(300)).toBe(true));
    answer(300);
    await waitFor(() => expect(view.drawnRows()).toEqual(names));
    view.scrollTo(view.contentHeight());
    await view.settle();
    // All 250 are here: nothing is asked past them.
    expect(asked(400)).toBe(false);
  });
});

const TEST_SURFACE = {
  surface: "test-paged-data-view" as DataViewId,
  unscoped: { reason: "a test surface" },
};
