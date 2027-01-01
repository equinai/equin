import { describe, expect, test } from "bun:test";
import type { DataViewSection } from "../../core";
import { tallyOfSections, tallyWords } from "./section-tally";

const SONGS = { one: "song", other: "songs" };

function section(
  key: string | null,
  count: DataViewSection<unknown>["count"],
  nesting?: DataViewSection<unknown>["nesting"],
): DataViewSection<unknown> {
  return { key, count, entries: [], ...(nesting ? { nesting } : {}) };
}

describe("tallyOfSections", () => {
  test("ungrouped: the rows, no groups", () => {
    const tally = tallyOfSections(
      [section(null, { kind: "exact", n: 3515 })],
      false,
    );
    expect(tally).toEqual({ rows: { kind: "exact", n: 3515 }, groups: null });
    expect(tallyWords(tally, SONGS)).toBe("3,515 songs");
  });

  test("grouped: top-level sections only — a nested one is in its root's count", () => {
    const tally = tallyOfSections(
      [
        section("a", { kind: "exact", n: 10 }, { depth: 0, parentKey: null }),
        section("a/b", { kind: "exact", n: 4 }, { depth: 1, parentKey: "a" }),
        section("c", { kind: "exact", n: 1 }, { depth: 0, parentKey: null }),
      ],
      true,
    );
    expect(tally).toEqual({
      rows: { kind: "exact", n: 11 },
      groups: { kind: "exact", n: 2 },
    });
    expect(tallyWords(tally, SONGS)).toBe("11 songs · 2 groups");
  });

  test("a lower bound makes both counts lower bounds", () => {
    const tally = tallyOfSections(
      [
        section("a", { kind: "atLeast", n: 30 }),
        section("b", { kind: "exact", n: 1 }),
      ],
      true,
    );
    expect(tallyWords(tally, SONGS)).toBe("31+ songs · 2+ groups");
  });

  test("groups the server has not listed yet: the groups are a lower bound, the rows the total when known", () => {
    const sections = [
      section("a", { kind: "exact", n: 30 }),
      section("b", { kind: "exact", n: 1 }),
    ];
    expect(
      tallyWords(
        tallyOfSections(sections, true, null, { rowsTotal: 3490 }),
        SONGS,
      ),
    ).toBe("3,490 songs · 2+ groups");
    expect(
      tallyWords(
        tallyOfSections(sections, true, null, { rowsTotal: null }),
        SONGS,
      ),
    ).toBe("31+ songs · 2+ groups");
  });

  test("one row is singular; grouped with no rows says zero groups", () => {
    expect(
      tallyWords(
        tallyOfSections([section(null, { kind: "exact", n: 1 })], false),
        SONGS,
      ),
    ).toBe("1 song");
    expect(tallyWords(tallyOfSections([], true), SONGS)).toBe(
      "0 songs · 0 groups",
    );
  });
});
