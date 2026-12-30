import { describe, expect, it } from "bun:test";
import { drawnRowsOf, narrowDrawnRows, type DrawnRows } from "./drawn-rows";
import type { DataViewRowEntry } from "./types";

const entry = (row: string): DataViewRowEntry<string> => ({ row, key: row });

describe("drawnRowsOf", () => {
  it("holds the rows drawn on their own: no fold row, none of its members, no attached row", () => {
    const fold: DataViewRowEntry<string> = {
      ...entry("m1"),
      children: [entry("m1"), entry("m2")],
      foldGroup: {
        fieldId: "f",
        valueKey: "v",
        label: "V",
        count: 300,
        more: true,
        rows: ["m1", "m2"],
        head: "m1",
      },
    };
    const parent = { ...entry("a"), children: [entry("a1")] };
    expect(drawnRowsOf([parent, fold, entry("b")]).rows).toEqual(["a", "b"]);
  });

  it("narrows to a part of what is drawn", () => {
    const some = narrowDrawnRows(
      drawnRowsOf([entry("a"), entry("b")]),
      (r) => r === "b",
    );
    expect(some.rows).toEqual(["b"]);
  });

  it("a plain list of rows is no DrawnRows", () => {
    // @ts-expect-error — only DataView makes one, from the entries it draws.
    const forged: DrawnRows<string> = { rows: ["a"] };
    expect(forged.rows).toEqual(["a"]);
  });
});
