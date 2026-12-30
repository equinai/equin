import { z } from "zod";
import { defineEndpoint } from "@plugins/infra/plugins/endpoints/core";

// The page's writes: read a live meter now, and whether the user uses it. No
// value is ever typed. Reads are `billing.meters` (live), never these.

/** Read a live meter now (Refresh now): queues its read, which writes its new state. */
export const RefreshMeterBodySchema = z.object({
  /** `<service>.<meter>` of a live meter. */
  meter: z.string().min(1),
});

export const refreshMeter = defineEndpoint({
  route: "POST /api/billing/refresh",
  body: RefreshMeterBodySchema,
});

/**
 * Say whether the user uses a live meter's service at all: `held: false`
 * ("I don't use this") records it as not held — out of every total, never
 * read, never attention; `held: true` takes that back, and it is read again.
 */
export const SetLiveMeterHeldBodySchema = z.object({
  /** `<service>.<meter>` of a live meter. */
  meter: z.string().min(1),
  held: z.boolean(),
});

export const setLiveMeterHeld = defineEndpoint({
  route: "POST /api/billing/live-held",
  body: SetLiveMeterHeldBodySchema,
});
