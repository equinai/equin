import { getTokenFromCentral } from "@plugins/auth/server";
import type { OAuthPermission } from "@plugins/auth/core";
import type { CalendarScope } from "../../core";

/** A calendar-scoped Google token, or why there is none. */
export type CalendarTokenResult =
  | { ok: true; accessToken: string }
  | { ok: false; needsConsent: boolean; message: string };

/**
 * A calendar-scoped token on the shared Google connection, via auth/central
 * — for the caller's feature. `refused` is the
 * token Calendar just answered 401 to (refreshed if still the stored one);
 * `write` names the one write it is for (an agent's checkout needs the
 * user's write window for it: the scope has no read-only form).
 * AuthCentralOfflineError propagates.
 */
export async function getCalendarToken(
  permission: OAuthPermission<CalendarScope>,
  opts: { refused?: string; write?: string } = {},
): Promise<CalendarTokenResult> {
  const res = await getTokenFromCentral({
    permission,
    refused: opts.refused,
    write: opts.write,
  });
  if (res.ok) return { ok: true, accessToken: res.accessToken };
  if (res.needsConsent)
    return {
      ok: false,
      needsConsent: true,
      message: `Google Calendar access needs consent (${res.reason})${res.hint ? `: ${res.hint}` : ""}`,
    };
  return { ok: false, needsConsent: false, message: res.message };
}
