import { describe, expect, test } from "bun:test";
import {
  createDateFormatter,
  DEFAULT_DATE_FORMAT_PREFS,
} from "@plugins/fields/plugins/date/plugins/format/core/testing";
import type { FieldDef, FieldGrouping, GroupSort } from "../../core";
import { GROUPS_PAGE, groupsAsk, serverSections } from "./live-sections";

const FIELD: FieldDef<unknown> = { id: "f", label: "F", type: "enum" };

function grouping(own: "declared" | "manual" | "value"): FieldGrouping {
  return {
    id: "value",
    label: "Value",
    ownOrder: () => own,
    plan: () => (v) => ({
      key: String(v),
      label: `L${9 - Number(String(v).slice(1))}`,
      order: Number(String(v).slice(1)),
    }),
  };
}
const optionsOf = (n: number) =>
  Array.from({ length: n }, (_, i) => ({ value: `v${i}`, label: `V${i}` }));

function ask(
  own: "declared" | "manual" | "value",
  field: FieldDef<unknown> = FIELD,
  more: {
    direction?: "asc" | "desc";
    facet?: boolean;
    sort?: GroupSort;
    totalColumn?: string;
  } = {},
) {
  return groupsAsk({
    grouping: grouping(own),
    field,
    direction: more.direction ?? "asc",
    facet: more.facet ?? false,
    sort: more.sort,
    totalColumn: more.totalColumn ?? null,
  });
}

describe("groupsAsk — how a view's groups are read a page at a time", () => {
  const tree = { ...FIELD, options: optionsOf(250) };

  test("values in their own order are paged by the server in that order", () => {
    expect(ask("value", FIELD, { direction: "desc" })).toEqual({
      ordering: { orderBy: [["value", "desc"]] },
      first: GROUPS_PAGE,
      arrange: null,
    });
  });

  test("so are they by a number, which the server orders too", () => {
    expect(
      ask("value", FIELD, { sort: { by: "count", direction: "asc" } }),
    ).toEqual({
      ordering: { orderBy: [["count", "asc"]] },
      first: GROUPS_PAGE,
      arrange: null,
    });
    const sort: GroupSort = { by: "total", fieldId: "n", direction: "desc" };
    expect(ask("value", FIELD, { sort, totalColumn: "n" })).toEqual({
      ordering: { sum: "n", orderBy: [["sum", "desc"]] },
      first: GROUPS_PAGE,
      arrange: null,
    });
    expect(() => ask("value", FIELD, { sort })).toThrow(/no column/);
  });

  test("an order only the page knows asks for every value it names, and None", () => {
    expect(ask("manual", tree)).toEqual({
      ordering: {},
      first: 300,
      arrange: { by: "field", direction: "asc" },
    });
    // An answer as long as its limit could have more: room for both empties.
    for (const [named, first] of [
      [3, 100],
      [97, 100],
      [98, 200],
    ] as const) {
      const field = { ...FIELD, options: optionsOf(named) };
      expect(ask("declared", field).first).toBe(first);
    }
  });

  test("by a number it still asks for them all, equal ones put in the own order here", () => {
    const sort: GroupSort = { by: "count", direction: "desc" };
    expect(ask("manual", tree, { sort })).toEqual({
      ordering: { orderBy: [["count", "desc"]] },
      first: 300,
      arrange: sort,
    });
  });

  test("alphabetical is by the words: here when options give them, else the values'", () => {
    const sort: GroupSort = { by: "label", direction: "desc" };
    for (const own of ["manual", "value"] as const) {
      expect(ask(own, tree, { sort })).toEqual({
        ordering: {},
        first: 300,
        arrange: sort,
      });
    }
    expect(ask("declared", FIELD, { sort })).toEqual({
      ordering: { orderBy: [["value", "desc"]] },
      first: GROUPS_PAGE,
      arrange: null,
    });
  });

  test("with nothing named, the sections are in the order of the values", () => {
    expect(ask("declared")).toEqual({
      ordering: { orderBy: [["value", "asc"]] },
      first: GROUPS_PAGE,
      arrange: null,
    });
  });

  test("a facet's options are the column's own values: paged in value order", () => {
    const facet = {
      id: "f",
      label: "F",
      type: "enum",
      optionsResult: { status: "ready", options: optionsOf(100) },
    } satisfies FieldDef<unknown>;
    expect(ask("declared", facet, { facet: true })).toEqual({
      ordering: { orderBy: [["value", "asc"]] },
      first: GROUPS_PAGE,
      arrange: null,
    });
    // An ordinal column keeps its declared order.
    const ordinal = { ...facet, valueOrder: ["b", "a"] };
    expect(ask("declared", ordinal, { facet: true }).arrange).not.toBeNull();
  });
});

describe("serverSections — the order an answer is drawn in", () => {
  const groups = [
    { value: "v3", count: 5, sum: 1 },
    { value: null, count: 4, sum: 9 },
    { value: "v1", count: 2, sum: 1 },
    { value: "v2", count: 2, sum: 7 },
  ];
  const drawn = (arrange: GroupSort | null, whole = true) =>
    serverSections(groups, {
      field: FIELD,
      grouping: grouping("manual"),
      column: { name: "f", domain: "text" } as never,
      now: 0,
      format: createDateFormatter(DEFAULT_DATE_FORMAT_PREFS),
      direction: "asc",
      arrange,
      whole,
    }).map((s) => s.value);

  test("as it came, or arranged here: equal ones in the own order, None last", () => {
    expect(drawn(null)).toEqual(["v3", "v1", "v2", null]);
    expect(drawn({ by: "field", direction: "asc" })).toEqual([
      "v1",
      "v2",
      "v3",
      null,
    ]);
    expect(drawn({ by: "count", direction: "desc" })).toEqual([
      "v3",
      "v1",
      "v2",
      null,
    ]);
    expect(drawn({ by: "total", fieldId: "n", direction: "asc" })).toEqual([
      "v1",
      "v3",
      "v2",
      null,
    ]);
    // By the words: v3 is "L6", v1 is "L8".
    expect(drawn({ by: "label", direction: "asc" })).toEqual([
      "v3",
      "v2",
      "v1",
      null,
    ]);
  });

  test("None waits until every group is there", () => {
    expect(drawn(null, false)).toEqual(["v3", "v1", "v2"]);
  });
});
