// Events on the user's own Google calendars that equin itself created: insert
// one, and delete it again (Undo). The narrowest scope that can write an
// event — it cannot read or change events equin did not create.
// `include_granted_scopes` (the Google provider) keeps the scopes granted
// before it (Gmail, Drive, Pub/Sub).
export const CALENDAR_SCOPES = [
  "https://www.googleapis.com/auth/calendar.events.owned",
] as const;

export type CalendarScope = (typeof CALENDAR_SCOPES)[number];
