import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, render } from "@testing-library/react";
import { DataTable } from "../internal/data-table";
import type {
  ColumnDef,
  DataTableGroup,
  DataTablePresentation,
} from "../internal/types";

// A group header in the margin of its first row (`headerPlacement: "margin"`):
// it takes no line, opens the same margin ahead of every row, and does not pin.

type Row = { id: string };
const columns: ColumnDef<Row>[] = [
  { id: "id", header: "Id", value: (r) => r.id },
];
const GROUPS: DataTableGroup<Row>[] = [
  {
    key: "g",
    header: () => "Marked",
    headerPlacement: "margin",
    collapsed: false,
    rows: [{ id: "r1" }, { id: "r2" }],
  },
  {
    key: "h",
    header: () => "Banded",
    collapsed: false,
    rows: [{ id: "r3" }],
  },
];

function renderTable(
  groups: DataTableGroup<Row>[],
  presentation: DataTablePresentation = "soft",
) {
  return render(
    <DataTable
      data={[]}
      columns={columns}
      groups={groups}
      rowKey={(r) => r.id}
      presentation={presentation}
      header={false}
    />,
  );
}

const line = (key: string) =>
  [...document.querySelectorAll<HTMLElement>("[data-row-fold]")].find(
    (el) => el.dataset.rowFold === key,
  )!;
const row = (key: string) =>
  document.querySelector<HTMLElement>(`[data-row-key="${key}"]`)!;

afterEach(cleanup);

describe("DataTable group headers in the margin", () => {
  it("draws the header beside the first row, on no line of its own", () => {
    renderTable(GROUPS);
    const marked = line("\u0000group:g");
    expect(marked.textContent).toBe("Marked");
    // Nothing in flow: its one child is placed.
    const placed = marked.firstElementChild as HTMLElement;
    expect(placed.className).toContain("absolute");
    expect(marked.className).not.toContain("sticky");
    expect(line("\u0000group:h").className).toContain("sticky");
  });

  it("opens the margin ahead of every row, banded groups' too", () => {
    renderTable(GROUPS);
    for (const key of ["r1", "r2", "r3"])
      expect(row(key).style.paddingInlineStart).toBe(
        "var(--soft-group-margin)",
      );
    cleanup();
    renderTable([GROUPS[1]!]);
    expect(row("r3").style.paddingInlineStart).toBe("");
  });

  it("refuses a presentation whose rows have no margin", () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    expect(() => renderTable(GROUPS, "grid")).toThrow('presentation="soft"');
  });
});
