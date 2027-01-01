import { useScopeAccess, type ScopeAccess } from "@plugins/auth/web";
import type {
  ResourceResult,
  ResourceUnavailable,
} from "@plugins/network/plugins/live/plugins/live-state/web";
import type { OAuthPermission } from "@plugins/auth/core";
import type { CalendarScope } from "../../core";

/** Whether the Google connection carries the calendar scope: `granted`, `missing` (grant it), or no Google account (`disconnected`). */
export type CalendarAccess = ScopeAccess;

/** The calendar scope on the shared Google connection, for the caller's feature, as a read (loading and failure are states). */
export function useCalendarAccess(
  permission: OAuthPermission<CalendarScope>,
): ResourceResult<CalendarAccess> | ResourceUnavailable {
  return useScopeAccess(permission);
}
