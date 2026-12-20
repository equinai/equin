import { describe, expect, test } from "bun:test";
import type { DataViewSection } from "@plugins/primitives/plugins/data-view/core";
import { stepOffPlan, stepOrder, stepPlan, stepTarget } from "./use-step-keys";

const section = (
  key: string | null,
  rows: string[],
  parentKey: string | null = null,
): DataViewSection<unknown> =>
  ({
    key,
    entries: rows.map((r) => ({ key: r, row: { id: r } })),
    nesting: parentKey === null ? undefined : { depth: 1, parentKey },
  }) as unknown as DataViewSection<unknown>;

describe("stepOrder", () => {
  test("the rows as drawn, section after section", () => {
    const order = stepOrder(
      [section("a", ["1", "2"]), section("b", ["3"])],
      undefined,
      () => false,
    );
    expect(order.map((r) => r.key)).toEqual(["1", "2", "3"]);
  });
  test("a collapsed section's rows are skipped", () => {
    const order = stepOrder(
      [section("a", ["1", "2"]), section("b", ["3"]), section("c", ["4"])],
      new Set(["b"]),
      () => false,
    );
    expect(order.map((r) => r.key)).toEqual(["1", "2", "4"]);
  });
  test("a section under a collapsed one is not drawn either", () => {
    const order = stepOrder(
      [section("a", ["1"]), section("a/b", ["2"], "a"), section("c", ["3"])],
      new Set(["a"]),
      () => false,
    );
    expect(order.map((r) => r.key)).toEqual(["3"]);
  });
});

describe("stepOrder over fold rows", () => {
  // A section holding a row, a fold row of two members, and a row.
  const folded = (): DataViewSection<unknown> =>
    ({
      key: "d",
      entries: [
        { key: "1", row: { id: "1" } },
        {
          key: "\u0000fold:bundle:p",
          row: { id: "b1" },
          foldGroup: { fieldId: "bundle", valueKey: "p" },
          children: [
            { key: "b1", row: { id: "b1" } },
            { key: "b2", row: { id: "b2" } },
          ],
        },
        { key: "2", row: { id: "2" } },
      ],
    }) as unknown as DataViewSection<unknown>;
  test("a closed fold row is skipped, members and all", () => {
    const order = stepOrder([folded()], undefined, () => false);
    expect(order.map((r) => r.key)).toEqual(["1", "2"]);
  });
  test("an open fold row's members are stepped through in place", () => {
    const order = stepOrder([folded()], undefined, () => true);
    expect(order.map((r) => r.key)).toEqual(["1", "b1", "b2", "2"]);
    // Done on a bundle's thread opens the bundle's next one, then the row after it.
    expect(stepTarget(order, "b1", 1)?.key).toBe("b2");
    expect(stepTarget(order, "b2", 1)?.key).toBe("2");
    expect(stepTarget(order, "b1", -1)?.key).toBe("1");
  });
  test("moving off a bundle's thread stays in the bundle while it has another", () => {
    const order = stepOrder([folded()], undefined, () => true);
    const off = (key: string) => {
      const plan = stepOffPlan(order, key);
      return plan?.kind === "row" ? plan.target.key : plan;
    };
    expect(off("b1")).toBe("b2");
    // The bundle's last thread: its previous one, not the row after the bundle.
    expect(off("b2")).toBe("b1");
    // Outside a bundle: down, else up.
    expect(off("1")).toBe("b1");
    expect(off("2")).toBe("b2");
    // A bundle's only thread left: the row after the bundle.
    const alone = stepOrder([folded()], undefined, () => true).filter(
      (r) => r.key !== "b2",
    );
    expect(stepOffPlan(alone, "b1")).toEqual({
      kind: "row",
      target: alone[2]!,
    });
    expect(stepOffPlan(order, "gone")).toBeNull();
  });
});

describe("stepTarget", () => {
  const order = [{ key: "1" }, { key: "2" }, { key: "3" }];
  test("j and k move one row", () => {
    expect(stepTarget(order, "2", 1)?.key).toBe("3");
    expect(stepTarget(order, "2", -1)?.key).toBe("1");
  });
  test("no wrap at either end", () => {
    expect(stepTarget(order, "3", 1)).toBeNull();
    expect(stepTarget(order, "1", -1)).toBeNull();
  });
  test("nothing selected: j takes the first row, k nothing", () => {
    expect(stepTarget(order, undefined, 1)?.key).toBe("1");
    expect(stepTarget(order, undefined, -1)).toBeNull();
    expect(stepTarget(order, "gone", 1)?.key).toBe("1");
  });
});

describe("stepPlan", () => {
  const paging = (canGrow: boolean, growing = false) =>
    ({ canGrow, growing, loadMore: () => {} }) as never;
  const entry = (key: string, section: string | null, p?: unknown) => ({
    key,
    row: { id: key },
    section,
    ...(p === undefined ? {} : { paging: p as never }),
  });
  test("j on a section's last loaded row grows its read rather than skip to the next section", () => {
    const more = paging(true);
    const order = [
      entry("1", "a", more),
      entry("2", "a", more),
      entry("3", "b"),
    ];
    expect(stepPlan(order, "1", 1)).toEqual({ kind: "row", target: order[1]! });
    expect(stepPlan(order, "2", 1)).toEqual({ kind: "grow", paging: more });
  });
  test("j on the last row of the list grows it when its read has more", () => {
    const more = paging(true);
    const order = [entry("1", "a", more)];
    expect(stepPlan(order, "1", 1)).toEqual({ kind: "grow", paging: more });
  });
  test("a read with nothing more, or k, steps as drawn", () => {
    const done = paging(false);
    const order = [entry("1", "a", done), entry("2", "b", paging(true))];
    expect(stepPlan(order, "1", 1)).toEqual({ kind: "row", target: order[1]! });
    expect(stepPlan(order, "2", -1)).toEqual({
      kind: "row",
      target: order[0]!,
    });
    expect(stepPlan([entry("1", null)], "1", 1)).toBeNull();
  });
});

describe("stepOrder — rows placed in several sections (a multi-valued group-by)", () => {
  const placed = (key: string, rows: string[]): DataViewSection<unknown> =>
    ({
      key,
      entries: rows.map((r) => ({
        key: `${r}\u0000${key}`,
        row: { id: r },
        placement: { rowKey: r, sectionKey: key },
      })),
    }) as unknown as DataViewSection<unknown>;
  const order = stepOrder(
    [placed("nouns", ["a", "b"]), placed("verbs", ["a", "c"])],
    undefined,
    () => false,
  );
  test("a placed row is stepped to once, at its first placement", () => {
    expect(order.map((r) => r.record)).toEqual(["a", "b", "c"]);
  });
  test("a step reads the selection by its record, so it never loops back", () => {
    expect(stepTarget(order, "a", 1)?.record).toBe("b");
    expect(stepTarget(order, "b", 1)?.record).toBe("c");
    expect(stepTarget(order, "c", 1)).toBeNull();
  });
});
