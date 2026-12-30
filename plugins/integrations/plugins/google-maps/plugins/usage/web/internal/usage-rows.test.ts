import { expect, test } from "bun:test";
import { money } from "@plugins/integrations/plugins/billing/core";
import { usageRows } from "./usage-rows";

const usage = {
  month: "2026-10",
  resetsAt: "2026-11-01T07:00:00.000Z",
  calls: {
    "text-search-enterprise": 950,
    "text-search-pro": 4000,
    "place-photo": 1001,
    "place-details-pro": 4000,
  },
  overageMicros: 0,
};

test("each billed SKU's state against its declared lines; the free IDs-only SKUs have no row", () => {
  const rows = usageRows(usage, money(5, "EUR"));
  const bySku = new Map(rows.map((r) => [r.sku, r]));
  // At its step-down line (950 of 1,000): callers step down, the meter warns.
  expect(bySku.get("text-search-enterprise")?.state).toBe("stepped-down");
  // 80% of the allowance, under the step-down line: nothing to say.
  expect(bySku.get("text-search-pro")?.state).toBe("ok");
  expect(bySku.get("place-photo")?.state).toBe("billed");
  // Nothing steps down from Place Details Pro: it warns at 80% of 5,000.
  expect(bySku.get("place-details-pro")).toMatchObject({
    state: "near",
    stepDownAt: null,
  });
  expect(bySku.get("autocomplete")).toMatchObject({ calls: 0, state: "ok" });
  const skus: readonly string[] = rows.map((r) => r.sku);
  expect(skus).not.toContain("place-details-ids");
  expect(skus).not.toContain("text-search-ids");
  expect(bySku.get("autocomplete")?.label).toBe("Places Autocomplete");
});

test("a SKU at its allowance reads stopped once the shared budget has no room for one more call", () => {
  const stateOf = (calls: number, overageMicros: number, eur: number) =>
    usageRows(
      { ...usage, calls: { "place-details-pro": calls }, overageMicros },
      money(eur, "EUR"),
    ).find((r) => r.sku === "place-details-pro")?.state;
  expect(stateOf(5000, 0, 5)).toBe("near");
  expect(stateOf(5001, 15_480, 5)).toBe("billed");
  // €4.99 spent: a €0.0155 call no longer fits in €5.
  expect(stateOf(5322, 4_990_000, 5)).toBe("stopped");
  // A budget of 0 stops at the allowance, not before.
  expect(stateOf(4999, 0, 0)).toBe("near");
  expect(stateOf(5000, 0, 0)).toBe("stopped");
});
