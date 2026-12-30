import { expect, test } from "bun:test";
import { PLACES_SKU_BUDGETS, withinBudget, type MapsMonthUsage } from "./usage";

const usage: MapsMonthUsage = {
  month: "2026-10",
  resetsAt: "2026-11-01T07:00:00.000Z",
  calls: { "text-search-enterprise": 950, "text-search-pro": 10 },
  overageMicros: 0,
};
test("a SKU is within budget until its count reaches its step-down line", () => {
  expect(withinBudget(usage, "text-search-enterprise")).toBe(false);
  expect(withinBudget(usage, "text-search-pro")).toBe(true);
});

test("IDs-only SKUs have no cap", () => {
  expect(withinBudget(usage, "text-search-ids")).toBe(true);
});

test("every step-down line sits below its free allowance", () => {
  for (const b of Object.values(PLACES_SKU_BUDGETS)) {
    if (b.stepDownAt === null) continue;
    expect(b.stepDownAt).toBeGreaterThan(0);
    expect(b.stepDownAt).toBeLessThan(b.allowance);
  }
});

test("a SKU nothing steps down from has no budget to ask about", () => {
  expect(() => withinBudget(usage, "place-details-pro")).toThrow(
    /no step-down line/,
  );
});

test("only the SKUs callers use with nothing cheaper to step down to are under the overage budget", () => {
  const budgeted = Object.entries(PLACES_SKU_BUDGETS).filter(
    ([, b]) => b.overagePerThousand !== null,
  );
  expect(budgeted.map(([sku]) => sku)).toEqual([
    "autocomplete",
    "place-details-pro",
  ]);
  for (const [, b] of budgeted) {
    expect(b.stepDownAt).toBeNull();
    expect(b.overagePerThousand!.currency).toBe("EUR");
  }
});
