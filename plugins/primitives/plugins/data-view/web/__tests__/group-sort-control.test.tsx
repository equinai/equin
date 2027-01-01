import { useState, type ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import {
  PluginProvider,
  type LoadedPlugin,
} from "@plugins/framework/plugins/web-sdk/core";
import type { FieldDef, GroupByRule } from "../../core";
import {
  DataViewControlsProvider,
  type DataViewControlsContextValue,
} from "../components/controls/controls-context";
import { GroupByControl } from "../components/settings/group-by-control";
import { groupSortChoices, resolveGroupSort } from "../internal/group-sort";
import { IDENTITY_GROUPING } from "../internal/identity-grouping";

/**
 * The "Sort groups" section of the Group by setting: it lists the orders the
 * host resolved, writes the pick into the view's `groupBy`, and the own order
 * stores nothing — so a view that chose nothing keeps following it.
 */

afterEach(cleanup);

const plugin = {
  id: "data-view-group-sort-control-test",
  description: "group sort control fixture",
  contributions: [],
} as unknown as LoadedPlugin;

const GENRE = {
  id: "genre",
  label: "Genre",
  type: "text",
  groupable: true,
  value: () => "rock",
  optionOrder: "manual",
} as unknown as FieldDef<unknown>;
const ARTIST = {
  ...GENRE,
  id: "artist",
  label: "Artist",
  optionOrder: undefined,
} as unknown as FieldDef<unknown>;

/** What the control writes. */
const write = vi.fn<(rule: GroupByRule | null) => void>();
beforeEach(() => write.mockClear());

function Harness({ initial }: { initial?: GroupByRule }): ReactNode {
  const [groupBy, setGroupBy] = useState<GroupByRule | undefined>(initial);
  const field = [GENRE, ARTIST].find((f) => f.id === groupBy?.fieldId);
  const choices =
    field === undefined
      ? null
      : groupSortChoices({
          field,
          grouping: IDENTITY_GROUPING,
          fields: [GENRE, ARTIST],
          support: { labels: true, counts: true, totals: () => true },
          ownDirection: "asc",
          kindOf: () => "label",
          directionLabelsOf: () => ({ asc: "A → Z", desc: "Z → A" }),
        });
  const value = {
    storageKey: "test.group-sort",
    fields: [GENRE, ARTIST],
    activeState: { groupBy },
    activeViewId: "all",
    viewModel: {
      setGroupBy: (_id: string, rule: GroupByRule | null) => {
        write(rule);
        setGroupBy(rule ?? undefined);
      },
    },
    activeSupportsGroupBy: true,
    groupableField: () => true,
    offersGrouping: () => true,
    groupSort:
      choices === null ? null : resolveGroupSort(groupBy?.sort, choices),
  } as unknown as DataViewControlsContextValue;
  return (
    <PluginProvider plugins={[plugin]}>
      <DataViewControlsProvider {...value}>
        <GroupByControl />
      </DataViewControlsProvider>
    </PluginProvider>
  );
}

const BY_GENRE: GroupByRule = { fieldId: "genre", groupingId: "value" };
const row = (name: string) => screen.getByRole("radio", { name });
const checked = (name: string) => row(name).getAttribute("aria-checked");

describe("Sort groups", () => {
  it("is not there while the view is ungrouped", () => {
    render(<Harness />);
    expect(screen.queryByText("Sort groups")).toBeNull();
  });

  it("starts on the user's own order, with no direction to choose", () => {
    render(<Harness initial={BY_GENRE} />);
    expect(screen.getByText("Sort groups")).toBeTruthy();
    expect(checked("Manual")).toBe("true");
    expect(screen.queryByText("Direction")).toBeNull();
  });

  it("a pick is written with its first direction, and the own order clears it", () => {
    render(<Harness initial={BY_GENRE} />);
    fireEvent.click(row("Number of items"));
    expect(write).toHaveBeenLastCalledWith({
      ...BY_GENRE,
      sort: { by: "count", direction: "desc" },
    });
    expect(checked("Number of items")).toBe("true");
    expect(screen.getByText("Direction")).toBeTruthy();
    fireEvent.click(row("Manual"));
    expect(write).toHaveBeenLastCalledWith(BY_GENRE);
  });

  it("another field starts on its own order", () => {
    render(
      <Harness
        initial={{ ...BY_GENRE, sort: { by: "count", direction: "desc" } }}
      />,
    );
    fireEvent.click(row("Artist"));
    expect(write).toHaveBeenLastCalledWith({
      fieldId: "artist",
      groupingId: "value",
    });
    // Its own order IS the alphabet: one row, not two.
    expect(screen.getAllByRole("radio", { name: "Alphabetical" })).toHaveLength(
      1,
    );
    expect(checked("Alphabetical")).toBe("true");
  });
});
