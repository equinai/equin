import { expect, test } from "bun:test";
import {
  PlacesApiError,
  PlacesLimitReachedError,
} from "@plugins/integrations/plugins/google-maps/plugins/places-api/core";
import { withinLimit } from "./within-limit";

const RESETS = "2027-01-01T08:00:00.000Z";

test("a call refused at the monthly limit is an answer with when it comes back, never an empty one", async () => {
  expect(
    await withinLimit(
      Promise.reject(new PlacesLimitReachedError("autocomplete", RESETS)),
    ),
  ).toEqual({ ok: false, kind: "limit-reached", resumesAt: RESETS });
});

test("nothing found stays a success, and Google's own refusal is still thrown", async () => {
  expect(await withinLimit(Promise.resolve([]))).toEqual({
    ok: true,
    value: [],
  });
  await expect(
    withinLimit(Promise.reject(new PlacesApiError(429, "slow down"))),
  ).rejects.toThrow("slow down");
});
