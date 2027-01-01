import { and, eq } from "drizzle-orm";
import { db } from "@plugins/database/server";
import { HttpError } from "@plugins/infra/plugins/endpoints/server";
import {
  mailCache,
  MailThreadUnavailableError,
} from "@plugins/apps/plugins/mail/plugins/cache/server";
import { _mailMessageSorts } from "@plugins/apps/plugins/mail/plugins/sorting/server";
import {
  mailApp,
  mailThreadRoute,
} from "@plugins/apps/plugins/mail/plugins/shell/core";
import {
  createCalendarClient,
  getCalendarToken,
  type CalendarClient,
} from "@plugins/integrations/plugins/google-calendar/server";
import { GoogleCalendarApiError } from "@plugins/integrations/plugins/google-calendar/core";
import {
  addToCalendarPermission,
  calendarEntryOf,
  calendarInsertOf,
  gmailMessageLink,
} from "../../core";

/** A client whose token asks for `write` (an agent's checkout needs the user's write window for it). */
function calendarClient(write: string): CalendarClient {
  return createCalendarClient({
    accessToken: async (o) => {
      const t = await getCalendarToken(addToCalendarPermission, {
        refused: o?.refused,
        write,
      });
      if (!t.ok) throw new HttpError(t.needsConsent ? 403 : 502, t.message);
      return t.accessToken;
    },
  });
}

/** Google's refusal as the answer the page shows (its message names why, and the activation link when the Calendar API is off). */
async function asAnswer<T>(call: Promise<T>): Promise<T> {
  try {
    return await call;
  } catch (err) {
    if (err instanceof GoogleCalendarApiError)
      throw new HttpError(502, err.message);
    throw err;
  }
}

/**
 * The card's fact for `messageId` of `threadId` created as an event on the
 * user's primary calendar: the fact read from the message's sort (never the
 * page's), the email's `Message-ID` from the thread's content (its Gmail
 * link), and the thread's address at `origin` as the event's source.
 */
export async function addFactToCalendar(body: {
  threadId: string;
  messageId: string;
  origin: string;
}): Promise<{ eventId: string; htmlLink: string }> {
  const origin = new URL(body.origin);
  if (origin.protocol !== "http:" && origin.protocol !== "https:")
    throw new HttpError(400, `Not a web origin: ${body.origin}`);

  let read;
  try {
    read = await mailCache.threadContent(body.threadId);
  } catch (err) {
    if (err instanceof MailThreadUnavailableError)
      throw new HttpError(409, err.message);
    throw err;
  }
  const message = read.content.messages.find((m) => m.id === body.messageId);
  if (message === undefined)
    throw new HttpError(
      404,
      `Message ${body.messageId} is not in thread ${body.threadId}`,
    );

  const [sort] = await db
    .select({ state: _mailMessageSorts.state, fact: _mailMessageSorts.fact })
    .from(_mailMessageSorts)
    .where(
      and(
        eq(_mailMessageSorts.accountId, read.accountId),
        eq(_mailMessageSorts.messageId, body.messageId),
      ),
    );
  if (sort === undefined || sort.state !== "sorted" || sort.fact === null)
    throw new HttpError(409, `Message ${body.messageId} has no fact yet`);
  const entry = calendarEntryOf(sort.fact);
  if (entry === null)
    throw new HttpError(
      409,
      `A ${sort.fact.kind} is not something to add to a calendar`,
    );

  const threadUrl = new URL(
    mailThreadRoute.link(mailApp, { threadId: body.threadId }),
    origin,
  ).toString();
  const event = await asAnswer(
    calendarClient(
      `POST calendar events.insert "${entry.title.slice(0, 200)}"`,
    ).insertEvent(
      calendarInsertOf(entry, {
        gmailLink: gmailMessageLink(message.rfc822MessageId),
        threadUrl,
      }),
    ),
  );
  return { eventId: event.id, htmlLink: event.htmlLink };
}

/** Undo: the event created by {@link addFactToCalendar} deleted again. */
export async function removeFactFromCalendar(eventId: string): Promise<void> {
  await asAnswer(
    calendarClient(`DELETE calendar events ${eventId}`).deleteEvent(eventId),
  );
}
