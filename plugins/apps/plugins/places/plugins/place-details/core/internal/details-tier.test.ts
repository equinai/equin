import { expect, test } from "bun:test";
import type { PlacesSku } from "@plugins/integrations/plugins/google-maps/plugins/places-api/core";
import { withinBudget } from "@plugins/integrations/plugins/google-maps/plugins/usage/core";
import { detailsTier } from "./details-tier";

const spent =
  (...skus: PlacesSku[]) =>
  (sku: PlacesSku) =>
    !skus.includes(sku);

test("full while its budget lasts, then without the summary, then photos", () => {
  expect(detailsTier(spent())).toBe("full");
  expect(detailsTier(spent("place-details-enterprise-atmosphere"))).toBe(
    "no-summary",
  );
  expect(
    detailsTier(
      spent("place-details-enterprise-atmosphere", "place-details-enterprise"),
    ),
  ).toBe("photos");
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
  detailsTier((sku) => {
    asked.push(sku);
    withinBudget(usage, sku);
    return false;
  });
  expect(asked.length).toBeGreaterThan(0);
});
