import { describe, expect, test } from "bun:test";
import type { DataViewSection, FieldDef, GroupSort } from "../../core";
import { compareGroups, sortSections } from "./sort-sections";
import { NULL_GROUP_KEY } from "./use-data-view-sections";

type Row = { id: string; plays: number };

const FIELDS: FieldDef<Row>[] = [
  { id: "id", label: "Name", type: "text", value: (r) => r.id },
  { id: "plays", label: "Plays", type: "number", value: (r) => r.plays },
];

function section(
  key: string | null,
  plays: readonly number[],
  nesting?: { depth: number; parentKey: string | null },
): DataViewSection<Row> {
  return {
    key: key ?? NULL_GROUP_KEY,
    label: key ?? "None",
    count: { kind: "exact", n: plays.length },
    entries: plays.map((n, i) => {
      const row = { id: `${key}-${i}`, plays: n };
      return { key: row.id, row };
    }),
    ...(nesting === undefined ? {} : { nesting }),
  } as unknown as DataViewSection<Row>;
}

const sorted = (
  sections: DataViewSection<Row>[],
  sort: GroupSort | undefined,
  over: Partial<Parameters<typeof sortSections<Row>>[2]> = {},
) =>
  sortSections(sections, sort, {
    fields: FIELDS,
    placed: null,
    sectioning: { kind: "bucket" },
    rowsComplete: true,
    ...over,
  }).map((s) => s.label);

/** Own order: Rock, Ambient, Jazz, then the no-value group. */
const GROUPS = () => [
  section("Rock", [5, 5, 5]),
  section("Ambient", [40]),
  section("Jazz", [1, 1]),
  section(null, [100, 100, 100, 100]),
];

describe("sortSections", () => {
  test("no choice, or the own order: the sections as they came", () => {
    const own = ["Rock", "Ambient", "Jazz", "None"];
    expect(sorted(GROUPS(), undefined)).toEqual(own);
    // Its direction is read where the sections are partitioned.
    expect(sorted(GROUPS(), { by: "field", direction: "desc" })).toEqual(own);
  });

  test("alphabetical, both ways, the no-value group last in each", () => {
    expect(sorted(GROUPS(), { by: "label", direction: "asc" })).toEqual([
      "Ambient",
      "Jazz",
      "Rock",
      "None",
    ]);
    expect(sorted(GROUPS(), { by: "label", direction: "desc" })).toEqual([
      "Rock",
      "Jazz",
      "Ambient",
      "None",
    ]);
  });

  test("by number of items, and by a field's total", () => {
    expect(sorted(GROUPS(), { by: "count", direction: "desc" })).toEqual([
      "Rock",
      "Jazz",
      "Ambient",
      "None",
    ]);
    const total = { by: "total", fieldId: "plays" } as const;
    expect(sorted(GROUPS(), { ...total, direction: "desc" })).toEqual([
      "Ambient",
      "Rock",
      "Jazz",
      "None",
    ]);
    expect(sorted(GROUPS(), { ...total, direction: "asc" })).toEqual([
      "Jazz",
      "Rock",
      "Ambient",
      "None",
    ]);
  });

  test("a tie keeps the groups' own order, whichever the direction", () => {
    const tied = () => [
      section("Zulu", [1]),
      section("Alpha", [1]),
      section("Mike", [1]),
    ];
    for (const direction of ["asc", "desc"] as const) {
      expect(sorted(tied(), { by: "count", direction })).toEqual([
        "Zulu",
        "Alpha",
        "Mike",
      ]);
    }
  });

  test("nested: siblings move with their subtree, by the subtree's number", () => {
    const tree = [
      section("Pop", [1], { depth: 0, parentKey: null }),
      section("Rock", [], { depth: 0, parentKey: null }),
      section("Hard", [1], { depth: 1, parentKey: "Rock" }),
      section("Soft", [1, 1], { depth: 1, parentKey: "Rock" }),
    ];
    // Rock holds no row of its own: its three are its children's.
    expect(sorted(tree, { by: "count", direction: "desc" })).toEqual([
      "Rock",
      "Soft",
      "Hard",
      "Pop",
    ]);
  });

  test("a row under two sub-groups adds up once in their parent", () => {
    const row = { id: "both", plays: 10 };
    const entry = { key: row.id, row };
    const twice = [
      section("Pop", [15], { depth: 0, parentKey: null }),
      section("Rock", [], { depth: 0, parentKey: null }),
      {
        ...section("Hard", [], { depth: 1, parentKey: "Rock" }),
        entries: [entry],
      },
      {
        ...section("Soft", [], { depth: 1, parentKey: "Rock" }),
        entries: [entry],
      },
    ] as DataViewSection<Row>[];
    // 10, not 20: Pop's 15 leads.
    expect(
      sorted(twice, { by: "total", fieldId: "plays", direction: "desc" })[0],
    ).toBe("Pop");
  });

  test("sections another side ordered are left alone", () => {
    const own = ["Rock", "Ambient", "Jazz", "None"];
    const byCount = { by: "count", direction: "desc" } as const;
    expect(
      sorted(GROUPS(), byCount, { sectioning: { kind: "appearance" } }),
    ).toEqual(own);
    expect(
      sorted(GROUPS(), byCount, {
        sectioning: {
          kind: "declared",
          sections: [],
          complete: true,
          rowsTotal: null,
        },
      }),
    ).toEqual(own);
  });

  test("a loaded prefix orders by no number, but still alphabetically", () => {
    const partial = {
      rowsComplete: { growable: () => true, total: null, order: null },
    };
    expect(
      sorted(GROUPS(), { by: "count", direction: "desc" }, partial),
    ).toEqual(["Rock", "Ambient", "Jazz", "None"]);
    expect(
      sorted(GROUPS(), { by: "label", direction: "asc" }, partial)[0],
    ).toBe("Ambient");
  });

  test("a total of a field the view does not list throws", () => {
    expect(() =>
      sorted(GROUPS(), { by: "total", fieldId: "gone", direction: "asc" }),
    ).toThrow(/total of "gone"/);
  });
});

test("compareGroups ties on the own order", () => {
  const a = { label: "a", count: 1, total: 1 };
  const b = { label: "b", count: 2, total: 2 };
  expect(compareGroups({ by: "field", direction: "asc" })(a, b)).toBe(0);
});
