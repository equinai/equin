import { expect, test } from "bun:test";
import type { PlacesSku } from "@plugins/integrations/plugins/google-maps/plugins/places-api/core";
import { withinBudget } from "@plugins/integrations/plugins/google-maps/plugins/usage/core";
import { searchRung } from "./search-rung";

const spent =
  (...skus: PlacesSku[]) =>
  (sku: PlacesSku) =>
    !skus.includes(sku);

test("rich while the Enterprise budget lasts, then basic, then names", () => {
  expect(searchRung(spent())).toBe("rich");
  expect(searchRung(spent("text-search-enterprise"))).toBe("basic");
  expect(searchRung(spent("text-search-enterprise", "text-search-pro"))).toBe(
    "names",
  );
});

test("every SKU the ladder asks about has a declared step-down line", () => {
  // withinBudget throws for a SKU with none — its meter would warn elsewhere.
  const usage = {
    month: "2026-10",
    resetsAt: "2026-11-01T07:00:00.000Z",
    calls: {},
    overageMicros: 0,
  };
  const asked: PlacesSku[] = [];
  searchRung((sku) => {
    asked.push(sku);
    withinBudget(usage, sku);
    return false;
  });
  expect(asked.length).toBeGreaterThan(0);
});
