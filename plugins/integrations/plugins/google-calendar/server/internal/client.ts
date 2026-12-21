import { z } from "zod";
import { googleApisService } from "@plugins/auth/plugins/google/server";
import { readGoogleApiError } from "@plugins/integrations/plugins/google-api/core";
import {
  googleCalendarEventBody,
  GoogleCalendarApiError,
  type GoogleCalendarInsert,
} from "../../core";

/** Root of Calendar API v3's events on the user's primary calendar. */
const EVENTS_URL =
  "https://www.googleapis.com/calendar/v3/calendars/primary/events";

/** What `events.insert` answers that a caller uses (the Event resource has many more fields). */
const InsertedEventSchema = z.object({
  id: z.string().min(1),
  /** The event in Calendar on the web. */
  htmlLink: z.string().url(),
});
export type InsertedCalendarEvent = z.infer<typeof InsertedEventSchema>;

export type CalendarClientOptions = {
  /**
   * A valid calendar-scoped access token, asked for once per request. On a
   * 401 the request is sent once more with a token asked for with
   * `{ refused }` (the broker refreshes it if it still holds that one); a
   * second 401 throws.
   */
  accessToken: (o?: { refused?: string }) => Promise<string>;
  /** Tests answer through this. Default: the google-apis client (auth/google). */
  fetch?: (url: string, init: RequestInit) => Promise<Response>;
};

export type CalendarClient = ReturnType<typeof createCalendarClient>;

/**
 * The Calendar calls a one-click "Add to calendar" needs, on the user's
 * primary calendar: one HTTP request each, no retry — each is a click whose
 * failure is shown. A refusal is a GoogleCalendarApiError.
 */
export function createCalendarClient(opts: CalendarClientOptions) {
  const doFetch =
    opts.fetch ??
    ((url: string, init: RequestInit) =>
      googleApisService.fetch(new Request(url, init)));

  async function send(
    url: string,
    method: "POST" | "DELETE",
    body: unknown,
  ): Promise<{ status: number; text: string }> {
    const once = async (token: string) => {
      const res = await doFetch(url, {
        method,
        headers: {
          Authorization: `Bearer ${token}`,
          ...(body === undefined
            ? {}
            : { "Content-Type": "application/json; charset=UTF-8" }),
        },
        body: body === undefined ? undefined : JSON.stringify(body),
      });
      return { status: res.status, text: await res.text(), token };
    };
    const first = await once(await opts.accessToken());
    if (first.status !== 401) return first;
    // Google did nothing on a 401: send it again with a refreshed token.
    return once(await opts.accessToken({ refused: first.token }));
  }

  return {
    /** Creates the event on the primary calendar. */
    async insertEvent(e: GoogleCalendarInsert): Promise<InsertedCalendarEvent> {
      const { status, text } = await send(
        EVENTS_URL,
        "POST",
        googleCalendarEventBody(e),
      );
      if (status < 200 || status >= 300)
        throw new GoogleCalendarApiError(
          "events.insert",
          readGoogleApiError(status, text),
        );
      return InsertedEventSchema.parse(JSON.parse(text));
    },
    /** Deletes an event equin created. One already gone (410) is done. */
    async deleteEvent(eventId: string): Promise<void> {
      const { status, text } = await send(
        `${EVENTS_URL}/${encodeURIComponent(eventId)}`,
        "DELETE",
        undefined,
      );
      if ((status >= 200 && status < 300) || status === 410) return;
      throw new GoogleCalendarApiError(
        "events.delete",
        readGoogleApiError(status, text),
      );
    },
  };
}
