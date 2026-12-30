import { useScopeAccess, type ScopeAccess } from "@plugins/auth/web";
import type {
  ResourceResult,
  ResourceUnavailable,
} from "@plugins/network/plugins/live/plugins/live-state/web";
import { CALENDAR_SCOPES } from "../../core";

/** Whether the Google connection carries the calendar scope: `granted`, `missing` (grant it), or no Google account (`disconnected`). */
export type CalendarAccess = ScopeAccess;

/** The calendar scope on the shared Google connection, as a read (loading and failure are states). */
export function useCalendarAccess():
  ResourceResult<CalendarAccess> | ResourceUnavailable {
  return useScopeAccess("google", CALENDAR_SCOPES);
}
