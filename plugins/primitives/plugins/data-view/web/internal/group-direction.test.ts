import { describe, expect, it } from "bun:test";
import { groupDirection } from "./group-direction";

describe("groupDirection", () => {
  const byDate = { orderBy: [["date", "desc"]] as const, column: "date" };
  const grouped = { fieldId: "date" };

  it("follows the view's own sort on the grouped field", () => {
    expect(
      groupDirection([{ fieldId: "date", direction: "asc" }], grouped, byDate),
    ).toBe("asc");
  });

  it("with no sort, reads the collection's default order on its column", () => {
    expect(groupDirection([], grouped, byDate)).toBe("desc");
  });

  it("is ascending otherwise", () => {
    expect(groupDirection([], grouped, undefined)).toBe("asc");
    expect(
      groupDirection(
        [{ fieldId: "other", direction: "desc" }],
        grouped,
        byDate,
      ),
    ).toBe("asc");
  });

  it("the view's own section order, picked, wins over both", () => {
    expect(
      groupDirection(
        [{ fieldId: "date", direction: "desc" }],
        { fieldId: "date", sort: { by: "field", direction: "asc" } },
        byDate,
      ),
    ).toBe("asc");
    // Any other order never re-reads the field's direction.
    expect(
      groupDirection(
        [],
        { fieldId: "date", sort: { by: "count", direction: "asc" } },
        byDate,
      ),
    ).toBe("desc");
  });
});
