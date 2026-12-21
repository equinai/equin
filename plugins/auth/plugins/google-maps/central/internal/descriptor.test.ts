import { afterEach, expect, test } from "bun:test";
import { skuFor } from "@plugins/integrations/plugins/google-maps/plugins/places-api/core";
import { PROBE_FIELD_MASK, verifyMapsKey } from "./descriptor";

const realFetch = globalThis.fetch;
afterEach(() => {
  globalThis.fetch = realFetch;
});

test("the key probe is Google's free IDs-only Text Search", async () => {
  expect(skuFor("text-search", PROBE_FIELD_MASK)).toBe("text-search-ids");
  const seen: Request[] = [];
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    seen.push(new Request(input, init));
    return new Response(JSON.stringify({ places: [] }));
  }) as typeof fetch;
  await verifyMapsKey("k");
  expect(seen).toHaveLength(1);
  const [req] = seen;
  expect(req?.url).toBe("https://places.googleapis.com/v1/places:searchText");
  expect(req?.headers.get("X-Goog-FieldMask")).toBe("places.id");
  expect(req?.headers.get("X-Goog-Api-Key")).toBe("k");
});

test("a refused key surfaces Google's own words", async () => {
  globalThis.fetch = (async () =>
    new Response(
      JSON.stringify({
        error: { status: "PERMISSION_DENIED", message: "API not enabled" },
      }),
      { status: 403 },
    )) as unknown as typeof fetch;
  await expect(verifyMapsKey("k")).rejects.toThrow(
    "PERMISSION_DENIED: API not enabled",
  );
});
