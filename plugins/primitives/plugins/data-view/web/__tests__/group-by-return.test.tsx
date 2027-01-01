import { useCallback, useMemo, useState } from "react";
import { act, renderHook } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { VariantValue } from "@plugins/fields/plugins/variant/core";
import type { DataViewId } from "../../core";
import { fakeViewGetter } from "@plugins/primitives/plugins/data-view/plugins/view-core/web/testing";
import { useDataViewModel } from "../internal/use-data-view-model";

// A grouping a view has can always be left and picked again: the model names
// every field a source's views group by, as declared (the committed row),
// saved or drawn — so leaving it, which rewrites the saved row, does not take
// it off the Group by panel.
vi.mock(
  "@plugins/primitives/plugins/data-view/plugins/view-core/web",
  async (importOriginal) => ({
    ...(await importOriginal<object>()),
    useViewModel: () => useFakeCore(),
  }),
);
const noToast = () => {};
vi.mock("@plugins/shell/plugins/notifications/web", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  useToast: () => noToast,
}));

const BY_ARTIST: VariantValue = {
  type: "list",
  groupBy: { fieldId: "artist", groupingId: "value" },
};
/** The committed rows (`presetViewFor`), or `null`: not known yet. */
let committed: Record<string, VariantValue> | null = null;

const NO_VARIANTS = new Map<string, never>();
const ACTIONS = { variantsFor: fakeViewGetter(() => NO_VARIANTS) };
const INSTANCES = [
  { instance: { id: "list", source: "songs" } },
  { instance: { id: "mine", source: "songs" } },
  { instance: { id: "other", source: "queue" } },
];

function useFakeCore() {
  const [views, setViews] = useState<Record<string, VariantValue>>({
    list: BY_ARTIST,
    mine: { type: "list", groupBy: "genre" },
    other: { type: "list", groupBy: "section" },
  });
  const viewFor = useCallback((id: string) => views[id], [views]);
  const updateView = useCallback(
    (id: string, patch: VariantValue) =>
      setViews((prev) => ({ ...prev, [id]: { ...prev[id]!, ...patch } })),
    [],
  );
  const known = committed;
  const presetViewFor = useMemo(
    () => (known === null ? null : (id: string) => known[id]),
    [known],
  );
  return useMemo(
    () => ({
      ready: true,
      failure: null,
      instances: INSTANCES,
      activeId: "list",
      setActiveView: () => {},
      viewFor,
      savedViewFor: viewFor,
      presetViewFor,
      dirtyFor: fakeViewGetter(() => false),
      drafts: null,
      updateView,
      actions: ACTIONS,
    }),
    [viewFor, presetViewFor, updateView],
  );
}

function renderModel() {
  return renderHook(() => {
    const model = useDataViewModel(
      "test.group-by-return" as DataViewId,
      [],
      undefined,
    );
    if (!model.ready) throw new Error("fake core is always ready");
    return model;
  });
}

beforeEach(() => {
  localStorage.clear();
  sessionStorage.clear();
  committed = { list: BY_ARTIST };
});

const songs = (model: ReturnType<typeof renderModel>["result"]["current"]) => [
  ...(model.viewGroupFields.get("songs") ?? []),
];

describe("viewGroupFields", () => {
  it("never offers one source's grouping to another's views", () => {
    const { result } = renderModel();
    expect([...result.current.viewGroupFields.get("queue")!]).toEqual([
      "section",
    ]);
    expect(songs(result.current)).not.toContain("section");
  });

  it("keeps a declared grouping once the view left it", () => {
    const { result } = renderModel();
    expect(songs(result.current)).toEqual(["artist", "genre"]);
    act(() => result.current.setGroupBy("list", null));
    expect(result.current.stateFor("list").groupBy).toBeUndefined();
    expect(songs(result.current)).toContain("artist");
  });

  it("names the grouping in effect before the declared views are known", () => {
    committed = null;
    const { result } = renderModel();
    expect(songs(result.current)).toContain("artist");
  });
});
