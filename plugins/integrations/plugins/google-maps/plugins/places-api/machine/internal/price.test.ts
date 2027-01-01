import { expect, test } from "bun:test";
import type { PlacesClient, PlacesSku } from "../../core";
import { placePriceLevel } from "./price";

function answering(body: unknown) {
  const sent: { mask: string | null; sku: PlacesSku }[] = [];
  const client: PlacesClient = {
    apiKey: "KEY",
    send: (request, sku) => {
      sent.push({ mask: request.headers.get("X-Goog-FieldMask"), sku });
      return Promise.resolve(new Response(JSON.stringify(body)));
    },
  };
  return { client, sent };
}

test("asks for the price alone, billed Enterprise and not Atmosphere", async () => {
  const { client, sent } = answering({
    id: "g1",
    priceLevel: "PRICE_LEVEL_EXPENSIVE",
  });
  expect(await placePriceLevel(client, "g1")).toBe(3);
  expect(sent).toEqual([
    { mask: "id,priceLevel", sku: "place-details-enterprise" },
  ]);
});

test("a place Google gives no price is null", async () => {
  expect(await placePriceLevel(answering({ id: "g1" }).client, "g1")).toBe(
    null,
  );
});
