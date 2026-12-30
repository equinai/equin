import { PlacesLimitReachedError } from "@plugins/integrations/plugins/google-maps/plugins/places-api/core";

/** `call`'s answer, or `limit-reached` when equin refused to send it (nothing asked, nothing billed). */
export async function withinLimit<T>(
  call: Promise<T>,
): Promise<
  | { ok: true; value: T }
  | { ok: false; kind: "limit-reached"; resumesAt: string }
> {
  try {
    return { ok: true, value: await call };
  } catch (err) {
    if (!(err instanceof PlacesLimitReachedError)) throw err;
    return { ok: false, kind: "limit-reached", resumesAt: err.resetsAt };
  }
}
