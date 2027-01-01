import { describe, expect, test } from "bun:test";
import type { FieldKind } from "@plugins/fields/core";
import type { FieldDef, FieldGrouping, GroupSort } from "../../core";
import type { LiveFieldPlan } from "./live-fields";
import {
  groupSortChoices,
  groupSortSupport,
  resolveGroupSort,
  type GroupSortSupport,
} from "./group-sort";

type F = FieldDef<unknown>;

const grouping = (
  own: ReturnType<FieldGrouping["ownOrder"]>,
): FieldGrouping => ({
  id: "value",
  label: "Value",
  ownOrder: () => own,
  plan: () => (value) => ({ key: String(value), label: "", order: 0 }),
});

const genre: F = {
  id: "genre",
  label: "Genre",
  type: "text",
  value: () => "rock",
};
const plays: F = {
  id: "plays",
  label: "Plays",
  type: "number",
  value: () => 1,
  total: true,
};
const rating: F = {
  id: "rating",
  label: "Rating",
  type: "number",
  value: () => 1,
};
const length: F = {
  id: "length",
  label: "Length",
  type: "duration",
  value: () => 1,
  total: true,
};
/** A duration that does not add up. */
const longest: F = {
  ...length,
  id: "max",
  label: "Max",
  total: undefined,
} as F;

const KINDS: Record<string, FieldKind> = {
  text: "label",
  number: "quantity",
  duration: "duration",
  enum: "ordinal",
  bool: "flag",
};
const ALL: GroupSortSupport = {
  labels: true,
  counts: true,
  totals: () => true,
};

const choicesOf = (
  field: F,
  own: ReturnType<FieldGrouping["ownOrder"]>,
  support: GroupSortSupport | null = ALL,
  ownDirection: "asc" | "desc" = "asc",
) =>
  groupSortChoices({
    field,
    grouping: grouping(own),
    fields: [field, plays, rating, length, longest],
    support,
    ownDirection,
    kindOf: (f) => KINDS[f.type ?? "text"]!,
    directionLabelsOf: () => ({ asc: "up", desc: "down" }),
  });
const labels = (...args: Parameters<typeof choicesOf>) =>
  choicesOf(...args)?.map((c) => c.label);

describe("groupSortChoices", () => {
  test("the user's own order: Manual first (one reading), then the rest", () => {
    const choices = choicesOf(genre, "manual")!;
    expect(choices.map((c) => c.label)).toEqual([
      "Manual",
      "Alphabetical",
      "Number of items",
      "Total plays",
      "Total length",
    ]);
    expect(choices[0]!.directions).toBeNull();
  });

  test("a plain text is alphabetical already: offered once", () => {
    expect(labels(genre, "value")).toEqual([
      "Alphabetical",
      "Number of items",
      "Total plays",
      "Total length",
    ]);
  });

  test("a text whose options rename its values stands in value order, not alphabetical", () => {
    expect(
      labels(
        { ...genre, options: [{ value: "x1", label: "Rock" }] } as F,
        "value",
      )?.slice(0, 2),
    ).toEqual(["Genre order", "Alphabetical"]);
  });

  test("a declared order reads from end to end", () => {
    const status = {
      id: "status",
      label: "Status",
      type: "enum",
      value: () => "new",
      options: [
        { value: "new", label: "New" },
        { value: "done", label: "Done" },
      ],
    } as F;
    const own = choicesOf(status, "declared")![0]!;
    expect(own.label).toBe("Status order");
    expect(own.directions).toEqual({ asc: "New → Done", desc: "Done → New" });
  });

  test("numbers and yes / no are not offered alphabetically", () => {
    expect(labels(rating, "value")).not.toContain("Alphabetical");
    expect(
      labels({ ...genre, id: "read", type: "bool" } as F, "value"),
    ).not.toContain("Alphabetical");
  });

  test("a date's groups are chronological: nothing to choose", () => {
    expect(choicesOf(genre, "time")).toBeNull();
    expect(choicesOf(genre, "manual", null)).toBeNull();
  });

  test("only what the rows can answer is offered", () => {
    expect(
      labels(genre, "manual", {
        labels: true,
        counts: false,
        totals: () => false,
      }),
    ).toEqual(["Manual", "Alphabetical"]);
    expect(
      labels(genre, "manual", {
        labels: true,
        counts: true,
        totals: (f) => f.id === "plays",
      }),
    ).toEqual(["Manual", "Alphabetical", "Number of items", "Total plays"]);
  });
});

describe("groupSortSupport", () => {
  const plan = (over: Partial<LiveFieldPlan<unknown>>) =>
    ({
      sortFields: [genre],
      columnOf: new Map([["genre", "genre"]]),
      groupColumns: new Map(),
      ...over,
    }) as unknown as LiveFieldPlan<unknown>;
  const support = (
    field: F,
    own: ReturnType<FieldGrouping["ownOrder"]>,
    over: Partial<Parameters<typeof groupSortSupport>[0]> = {},
  ) =>
    groupSortSupport({
      plan: null,
      field,
      grouping: { ...grouping(own), oneBucketPerValue: true },
      rowsWhole: true,
      foldsByField: false,
      ...over,
    });

  test("a loaded prefix, or a fold by a field, answers no number", () => {
    expect(support(genre, "value")).toMatchObject({ counts: true });
    for (const over of [{ rowsWhole: false }, { foldsByField: true }]) {
      const s = support(genre, "value", over)!;
      expect([s.labels, s.counts, s.totals(plays)]).toEqual([
        true,
        false,
        false,
      ]);
    }
  });

  test("a live source listing its groups totals its number columns alone", () => {
    const column = (name: string, domain: string) => [name, { name, domain }];
    const s = support(genre, "value", {
      plan: plan({
        groupColumns: new Map([
          column("genre", "text"),
          column("plays", "number"),
        ] as never),
      }),
    })!;
    expect(s.counts).toBe(true);
    expect([plays, length].map((f) => s.totals(f))).toEqual([true, false]);
  });

  test("groups standing in the read's order offer it only where it is theirs", () => {
    const prefix = { plan: plan({}) };
    expect(support(genre, "value", prefix)).toMatchObject({
      labels: false,
      counts: false,
    });
    expect(
      support({ ...genre, valueOrder: ["a", "b"] } as F, "declared", prefix),
    ).not.toBeNull();
    // An option list's order, or the user's: the server sorts by neither.
    expect(support(genre, "declared", prefix)).toBeNull();
    expect(support(genre, "manual", prefix)).toBeNull();
  });
});

describe("resolveGroupSort", () => {
  test("Manual turned by the view's own sort says so, and turns back", () => {
    const turned = choicesOf(genre, "manual", ALL, "desc")!;
    const asIs = resolveGroupSort(undefined, turned);
    expect(asIs.direction).toBe("desc");
    expect(asIs.active.directions?.desc).toBe("Reversed");
    const back = asIs.active.rule("asc");
    expect(back).toEqual({ by: "field", direction: "asc" });
    expect(resolveGroupSort(back, turned).direction).toBe("asc");
  });

  const manual = choicesOf(genre, "manual")!;

  test("nothing stored is the own order, and picking it stores nothing", () => {
    const view = resolveGroupSort(undefined, manual);
    expect(view.active.key).toBe("field");
    expect(view.active.rule("asc")).toBeUndefined();
  });

  test("each choice reads back the rule it stores", () => {
    for (const choice of manual.slice(1)) {
      for (const direction of ["asc", "desc"] as const) {
        const stored = choice.rule(direction);
        const view = resolveGroupSort(stored, manual);
        expect(view.active.key).toBe(choice.key);
        expect(view.direction).toBe(direction);
      }
    }
  });

  test("a stored order this view does not offer falls back to the own one", () => {
    const gone: GroupSort = { by: "total", fieldId: "gone", direction: "desc" };
    expect(resolveGroupSort(gone, manual).active.key).toBe("field");
  });

  test("alphabetical stored over an alphabetical own order is that order, turned", () => {
    const view = resolveGroupSort(
      { by: "label", direction: "desc" },
      choicesOf(genre, "value")!,
    );
    expect(view.active.key).toBe("field");
    expect(view.direction).toBe("desc");
    expect(view.active.rule("desc")).toEqual({
      by: "field",
      direction: "desc",
    });
  });
});
