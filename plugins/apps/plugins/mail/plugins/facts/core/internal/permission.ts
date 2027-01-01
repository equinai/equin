import { defineOAuthPermission } from "@plugins/auth/core";
import { CALENDAR_SCOPES } from "@plugins/integrations/plugins/google-calendar/core";

/** "Add to calendar" / "Add a reminder" creating the event at once; without it, Google's prefilled page. */
export const addToCalendarPermission = defineOAuthPermission({
  providerId: "google",
  scopes: CALENDAR_SCOPES,
  feature: "Add to calendar in one click from Mail",
  whenMissing: "attention",
});
