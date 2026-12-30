/**
 * A Places call equin refused to send: its SKU's free allowance and the
 * monthly overage budget are both spent, until `resetsAt`. Not Google's
 * answer (never a `PlacesApiError`), and never "nothing found": a caller
 * with a user in front of it says so, with when it comes back.
 */
export class PlacesLimitReachedError extends Error {
  /** When the month, and the calls, start over (ISO). */
  readonly resetsAt: string;

  constructor(sku: string, resetsAt: string) {
    super(
      `Google Places' monthly limit is reached (${sku}): its free allowance and the overage budget (Settings → Config) are spent until ${resetsAt}`,
    );
    this.name = "PlacesLimitReachedError";
    this.resetsAt = resetsAt;
  }
}

/**
 * A Places API call that did not return 2xx. Carries Google's own error text
 * (`REQUEST_DENIED`, "API not enabled", "billing not enabled", …) so the reason
 * survives all the way to whoever has to fix it.
 *
 * A runtime value (a class), but it lives in `core` so any caller can narrow on
 * it in a `catch` — the same placement as gmail-api's `GmailApiError`.
 */
export class PlacesApiError extends Error {
  readonly status: number;
  /** Google's `error.status` enum, e.g. "PERMISSION_DENIED". */
  readonly reason?: string;

  constructor(status: number, message: string, reason?: string) {
    super(message);
    this.name = "PlacesApiError";
    this.status = status;
    this.reason = reason;
  }
}
