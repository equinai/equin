import { useCallback, useMemo, useState } from "react";
import { act, renderHook } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { VariantValue } from "@plugins/fields/plugins/variant/core";
import type { DataViewId } from "../../core";
import { fakeViewGetter } from "@plugins/primitives/plugins/data-view/plugins/view-core/web/testing";
import { useDataViewModel } from "../internal/use-data-view-model";

// A surface whose fields depend on the record it is opened on (one deck's
// cards) passes `schemaKey`: the view's field-bound keys are kept per key, so
// a Properties list written on deck A never hides deck B's fields. view-core's
// engine is faked with a raw `view` per id, merge-written like the real one.
vi.mock(
  "@plugins/primitives/plugins/data-view/plugins/view-core/web",
  async (importOriginal) => ({
    ...(await importOriginal<object>()),
    useViewModel: () => useFakeCore(),
  }),
);
// The model's toaster (a draft-discard Undo) is not under test: a stable no-op,
// so it needs no transport above the hook.
const noToast = () => {};
vi.mock("@plugins/shell/plugins/notifications/web", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  useToast: () => noToast,
}));

let initialViews: Record<string, VariantValue> = {};
/** The fake core's rows as last written. */
let latestViews: Record<string, VariantValue> = {};

const NO_VARIANTS = new Map<string, never>();
const NOT_DIRTY = fakeViewGetter(() => false);

const ACTIONS = {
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
};

function useFakeCore() {
  const [views, setViews] = useState(initialViews);
  const viewFor = useCallback(
    (id: string): VariantValue | undefined => views[id],
    [views],
  );
  const updateView = useCallback(
    (
      id: string,
      write: VariantValue | ((prev: VariantValue) => VariantValue),
      opts?: { merge?: boolean },
    ) =>
      setViews((prev) => {
        const next =
          typeof write === "function"
            ? write(prev[id]!)
            : opts?.merge
              ? { ...prev[id]!, ...write }
              : write;
        // view-core drops `undefined` keys (`mergeView` / `cleanView`).
        latestViews = {
          ...prev,
          [id]: Object.fromEntries(
            Object.entries(next).filter(([, v]) => v !== undefined),
          ) as VariantValue,
        };
        return latestViews;
      }),
    [],
  );
  return useMemo(
    () => ({
      ready: true,
      failure: null,
      instances: [],
      activeId: "a",
      setActiveView: () => {},
      viewFor,
      savedViewFor: viewFor,
      presetViewFor: viewFor,
      dirtyFor: NOT_DIRTY,
      drafts: null,
      updateView,
      actions: ACTIONS,
    }),
    [viewFor, updateView],
  );
}

const STORAGE_KEY = "test.schema-key" as DataViewId;

function renderModel(schemaKey: string | undefined) {
  return renderHook(
    ({ key }: { key: string | undefined }) => {
      const model = useDataViewModel(
        STORAGE_KEY,
        [],
        undefined,
        undefined,
        undefined,
        undefined,
        undefined,
        key,
      );
      if (!model.ready) throw new Error("fake core is always ready");
      return model;
    },
    { initialProps: { key: schemaKey } },
  );
}

beforeEach(() => {
  initialViews = {
    a: { type: "list", sort: [{ fieldId: "due", direction: "asc" }] },
  };
});

describe("useDataViewModel — schemaKey", () => {
  it("keeps one schema's Properties off another's", () => {
    const { result, rerender } = renderModel("deck-a");
    act(() =>
      result.current.setProperties("a", [
        { id: "front" },
        { id: "back", hidden: true },
      ]),
    );
    expect(result.current.stateFor("a").properties).toEqual([
      { id: "front" },
      { id: "back", hidden: true },
    ]);

    rerender({ key: "deck-b" });
    // Never edited on deck B: the view's own keys, no Properties list.
    expect(result.current.stateFor("a").properties).toBeNull();
    expect(result.current.stateFor("a").sort).toEqual([
      { fieldId: "due", direction: "asc" },
    ]);
    act(() => result.current.setSortRules("a", []));
    expect(result.current.stateFor("a").sort).toEqual([]);

    rerender({ key: "deck-a" });
    expect(result.current.stateFor("a").properties).toEqual([
      { id: "front" },
      { id: "back", hidden: true },
    ]);
    // Deck A never touched its sort: the view's own still reaches it.
    expect(result.current.stateFor("a").sort).toEqual([
      { fieldId: "due", direction: "asc" },
    ]);

    rerender({ key: undefined });
    // The row's own keys were never written.
    expect(result.current.stateFor("a").properties).toBeNull();
    expect(result.current.stateFor("a").sort).toEqual([
      { fieldId: "due", direction: "asc" },
    ]);
  });

  it("composes two writes in one tick", () => {
    const { result } = renderModel("deck-a");
    act(() => {
      result.current.setProperties("a", [{ id: "front" }]);
      result.current.setGroupBy("a", { fieldId: "tag", groupingId: "value" });
    });
    expect(result.current.stateFor("a").properties).toEqual([{ id: "front" }]);
    expect(result.current.stateFor("a").groupBy).toEqual({
      fieldId: "tag",
      groupingId: "value",
    });
  });

  it("holds nothing once a schema is edited back to the view's own", () => {
    const { result } = renderModel("deck-a");
    act(() => result.current.setSortRules("a", []));
    act(() =>
      result.current.setSortRules("a", [{ fieldId: "due", direction: "asc" }]),
    );
    expect(result.current.stateFor("a").sort).toEqual([
      { fieldId: "due", direction: "asc" },
    ]);
    // No `schemas` left on the row: a drafted view would be clean again.
    expect(latestViews.a).toEqual(initialViews.a);
  });

  it("writes the row's own keys without a schemaKey, as before", () => {
    const { result } = renderModel(undefined);
    act(() => result.current.setProperties("a", [{ id: "x" }]));
    expect(result.current.stateFor("a").properties).toEqual([{ id: "x" }]);
  });
});

describe("useDataViewModel — the groups' order (`groupBy.sort`)", () => {
  const by = { fieldId: "tag", groupingId: "value" };
  const read = (sort: unknown) => {
    initialViews = { a: { type: "list", groupBy: { ...by, sort } } };
    const { result, unmount } = renderModel(undefined);
    const { groupBy } = result.current.stateFor("a");
    unmount();
    return groupBy;
  };

  it("is saved with the view and read back", () => {
    const { result } = renderModel(undefined);
    const rule = {
      ...by,
      sort: { by: "total", fieldId: "plays", direction: "desc" },
    } as const;
    act(() => result.current.setGroupBy("a", rule));
    expect(latestViews.a).toMatchObject({ groupBy: rule });
    expect(result.current.stateFor("a").groupBy).toEqual(rule);
  });

  it("an ill-formed one is no order: the grouping stands", () => {
    expect(read({ by: "count", direction: "asc" })).toEqual({
      ...by,
      sort: { by: "count", direction: "asc" },
    });
    for (const bad of [
      undefined,
      "count",
      { by: "count" },
      { by: "size", direction: "asc" },
      { by: "total", direction: "asc" },
    ]) {
      expect(read(bad)).toEqual(by);
    }
  });
});
