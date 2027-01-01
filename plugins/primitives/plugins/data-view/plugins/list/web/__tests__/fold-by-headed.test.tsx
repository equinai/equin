/**
 * A headed fold's OPEN row stands for its value's own read, not for the head
 * row the list's read holds (Mail's Inbox bundles). Marking the head done is
 * drawn at once — the head leaves the list's read — while the next head
 * comes with the server's answer: for that moment the list's read has no row
 * of the value. The open row stays drawn at its anchor — and the same row,
 * so the member marked done folds away inside it — as long as the value's
 * own read still has members; it leaves once that read is empty.
 *
 * The value's read is a live read (`useMembersRead`); here its reader is
 * replaced by one reporting the read the test sets.
 */

import { afterEach, describe, expect, it, vi } from "vitest";
import { useEffect } from "react";
import { cleanup, fireEvent, render } from "@testing-library/react";
import type { LiveListResult } from "@plugins/network/plugins/live/web";
import {
  PluginProvider,
  type LoadedPlugin,
} from "@plugins/framework/plugins/web-sdk/core";
import type {
  DataViewFoldMembersSource,
  DrawnViewState,
} from "@plugins/primitives/plugins/data-view/core";
import type {
  DataViewRenderProps,
  FieldDef,
} from "@plugins/primitives/plugins/data-view/web";

type Row = { id: string; bundle: string | null; head: boolean | null };

// The value's read as the test sets it: the rows of `code`, newest first.
let membersOfCode: Row[] = [];
let membersRead: LiveListResult<unknown> = readOf([]);

function readOf(rows: Row[], canGrow = false): LiveListResult<unknown> {
  return {
    status: "ready",
    data: rows,
    canGrow,
    growing: false,
    loadMore: () => {},
    refetch: async () => {},
  } as unknown as LiveListResult<unknown>;
}

vi.mock("../components/entry-members", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("../components/entry-members")>();
  return {
    ...actual,
    MembersReader: ({
      readKey,
      onRead,
    }: {
      readKey: string;
      onRead: (read: { key: string; read: LiveListResult<unknown> }) => void;
    }) => {
      const read = membersRead;
      useEffect(() => onRead({ key: readKey, read }), [onRead, readKey, read]);
      return null;
    },
  };
});

const { ListView } = await import("../components/list-view");

const plugin = {
  id: "data-view-list-fold-by-headed-test",
  description: "list headed fold fixture",
  contributions: [],
} as unknown as LoadedPlugin;
const PLUGINS = [plugin];

const FIELDS: FieldDef<Row>[] = [
  { id: "id", label: "Id", type: "text", value: (r) => r.id, primary: true },
  { id: "bundle", label: "Bundle", type: "text", value: (r) => r.bundle },
  { id: "head", label: "Head", type: "bool", value: (r) => r.head },
];

const a: Row = { id: "a", bundle: "code", head: true };
const b: Row = { id: "b", bundle: null, head: null };
const c: Row = { id: "c", bundle: "code", head: false };
const e: Row = { id: "e", bundle: "code", head: false };
const d: Row = { id: "d", bundle: "news", head: true };

const STATE: DrawnViewState = {
  sort: [],
  query: "",
  filter: null,
  fold: { by: "bundle", head: "head" },
};

// Never read: the reader above stands in for the live read.
const MEMBERS_SOURCE = {
  collection: {},
  query: () => ({ where: {} }),
} as unknown as DataViewFoldMembersSource;

function renderList(rows: Row[]): (rows: Row[]) => void {
  const props = (rs: Row[]): DataViewRenderProps<Row> => ({
    revealSelection: true,
    placement: {},
    rows: rs,
    fields: FIELDS,
    rowKey: (r) => r.id,
    state: STATE,
    setSort: () => {},
    setSortDirection: () => {},
    updateViewOptions: () => {},
    hideField: () => {},
    sortHeader: { active: [], sortable: new Set<string>() },
    setFilter: () => {},
    keep: "headed-test",
    setExpanded: () => {},
    now: 0,
    groupOrder: "asc",
    rowsComplete: true,
    sectioning: { kind: "bucket" },
    options: undefined,
    foldBy: {
      headSummary: (row: Row) => ({
        count: row.bundle === "code" ? membersOfCode.length : 1,
        more: false,
      }),
      // What an action on the row is handed: the members it draws.
      renderActions: (group, drawnMembers) => {
        handed[group.valueKey] = drawnMembers.rows.map((r) => r.id);
        return null;
      },
    },
    foldMembers: MEMBERS_SOURCE,
    // The read's order (by id), as a live source gives it.
    readOrder: (x: Row, y: Row) => (x.id < y.id ? -1 : x.id > y.id ? 1 : 0),
  });
  const tree = (rs: Row[]) => (
    <PluginProvider plugins={PLUGINS}>
      <ListView {...(props(rs) as unknown as DataViewRenderProps<unknown>)} />
    </PluginProvider>
  );
  const { rerender } = render(tree(rows));
  return (rs) => rerender(tree(rs));
}

const drawn = (): string[] =>
  [...document.querySelectorAll("[data-row-key], [data-fold-row]")].map((el) =>
    el.hasAttribute("data-fold-row")
      ? `[${el.getAttribute("data-fold-row")}]`
      : el.getAttribute("data-row-key")!,
  );
const codeRow = () => document.querySelector('[data-fold-row="code"]');
/** Whether the `code` row is drawn as leaving (held inert while it folds
 *  out, `useRowFold`). */
const codeLeaving = () => codeRow()!.closest("[inert]") !== null;
const before = (x: string, y: string) =>
  drawn().indexOf(x) !== -1 && drawn().indexOf(x) < drawn().indexOf(y);

/** The rows each fold row last handed its actions. */
const handed: Record<string, string[]> = {};

/** Set the value's read of `code` (a new answer). */
function readCode(rows: Row[], canGrow = false): void {
  membersOfCode = rows;
  membersRead = readOf(rows, canGrow);
}

afterEach(() => {
  cleanup();
  readCode([]);
});

describe("data-view list: a headed fold's open row", () => {
  it("stays drawn, in its place, while its head is gone from the list's read", () => {
    readCode([a, c, e]);
    const rerender = renderList([a, b, d]);
    fireEvent.click(codeRow()!);
    expect(codeRow()!.getAttribute("aria-expanded")).toBe("true");
    expect(before("[code]", "b")).toBe(true);

    // a marked done: drawn at once — the list's read has no row of `code`,
    // the value's own read still has c and e.
    readCode([c, e]);
    rerender([b, d]);
    expect(codeRow()).not.toBeNull();
    expect(codeLeaving()).toBe(false);
    expect(codeRow()!.getAttribute("aria-expanded")).toBe("true");
    expect(before("[code]", "b")).toBe(true);
    // The row it stands for is the same one: a, done, folds away inside it
    // while c and e stay.
    const memberFold = (key: string) =>
      document
        .querySelector(`[data-row-key="${key}"]`)!
        .closest("[data-state]")!
        .getAttribute("data-state");
    expect(memberFold("a")).toBe("closed");
    expect(memberFold("c")).toBe("open");
    expect(memberFold("e")).toBe("open");

    // The server's answer: c is the head now, after b in the read.
    rerender([b, c, d]);
    expect(codeLeaving()).toBe(false);
    expect(codeRow()!.getAttribute("aria-expanded")).toBe("true");
    expect(before("[code]", "b")).toBe(true);
  });

  it("leaves once its value's own read is empty", () => {
    readCode([a]);
    const rerender = renderList([a, b, d]);
    fireEvent.click(codeRow()!);
    // Its last member marked done: nothing of `code` is left anywhere.
    readCode([]);
    rerender([b, d]);
    // It leaves: drawn only while it folds out.
    expect(codeLeaving()).toBe(true);
  });

  it("hands its actions the members it draws: none closed, its loaded ones open", () => {
    // More behind them ("Show more"): not drawn, so not handed.
    readCode([a, c, e], true);
    renderList([a, b, d]);
    expect(handed.code).toEqual([]);
    fireEvent.click(codeRow()!);
    expect(handed.code).toEqual(["a", "c", "e"]);
    fireEvent.click(codeRow()!);
    expect(handed.code).toEqual([]);
  });

  it("stays open once every loaded member left while more are behind them", () => {
    readCode([a, c], true);
    const rerender = renderList([a, b, d]);
    fireEvent.click(codeRow()!);
    // Done all on the drawn ones: the next page is on its way.
    readCode([], true);
    rerender([b, d]);
    expect(codeLeaving()).toBe(false);
    expect(codeRow()!.getAttribute("aria-expanded")).toBe("true");
    expect(handed.code).toEqual([]);
  });
});
