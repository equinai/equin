import { z } from "zod";
import { canonicalJson } from "@plugins/network/plugins/live/plugins/canonical-params/core";
import {
  messageId,
  threadIdKind,
  threadVersion,
  type MailboxId,
  type ThreadSummary,
} from "@plugins/apps/plugins/mail/plugins/provider/core";

// A ThreadSummary as the cache stores it in jsonb: dates as ISO text (jsonb
// has no instant), every other field as the contract has it. A load-order
// leaf (tables.ts reads it).

/**
 * The stored summary's schema version. A summary stored by an older one
 * lacks what the contract added since (2: each message's sender and list
 * headers, Mail v2 sorting's stage 0), so it counts as STALE — re-read from
 * the provider the next time it is listed or opened, the cache's ordinary
 * stale path (no backfill job). Its missing fields load as absent (`from`
 * null, no list headers) until then.
 */
export const SUMMARY_SCHEMA = 2;

const ParticipantSchema = z.object({
  name: z.string().nullable(),
  address: z.string(),
});

const ListHeadersSchema = z.object({
  unsubscribe: z.string().nullable(),
  unsubscribePost: z.string().nullable(),
  listId: z.string().nullable(),
  /** Absent on summaries stored before `List-Post` was kept. */
  listPost: z.string().nullable().default(null),
  autoSubmitted: z.string().nullable(),
  precedence: z.string().nullable(),
});

const NO_LIST = {
  unsubscribe: null,
  unsubscribePost: null,
  listId: null,
  listPost: null,
  autoSubmitted: null,
  precedence: null,
};

export const StoredSummarySchema = z.object({
  /** {@link SUMMARY_SCHEMA} when stored; absent on a summary stored before versions (1). */
  schema: z.number().int().default(1),
  id: z.string(),
  version: z.string(),
  subject: z.string(),
  snippet: z.string(),
  participants: z.array(ParticipantSchema),
  recipients: z.array(ParticipantSchema),
  lastMessageAt: z.iso.datetime(),
  messageCount: z.number().int(),
  mailboxes: z.array(z.string()),
  unread: z.boolean(),
  starred: z.boolean(),
  hasAttachments: z.boolean(),
  hasDraft: z.boolean(),
  messages: z.array(
    z.object({
      id: z.string(),
      date: z.iso.datetime(),
      mailboxes: z.array(z.string()),
      unread: z.boolean(),
      starred: z.boolean(),
      isDraft: z.boolean(),
      from: ParticipantSchema.nullable().default(null),
      list: ListHeadersSchema.default(NO_LIST),
    }),
  ),
});
export type StoredSummary = z.infer<typeof StoredSummarySchema>;

/** Whether a stored summary is current (stored by this schema), apart from its `stale` flag. */
export function storedSchemaCurrent(s: StoredSummary): boolean {
  return s.schema >= SUMMARY_SCHEMA;
}

export function storeSummary(s: ThreadSummary): StoredSummary {
  return {
    ...s,
    schema: SUMMARY_SCHEMA,
    lastMessageAt: s.lastMessageAt.toISOString(),
    messages: s.messages.map((m) => ({ ...m, date: m.date.toISOString() })),
  };
}

/**
 * Whether two summaries of a thread say the same: every stored field but the
 * provider's version, which can move with nothing a reader is shown. Compared
 * as stored, so one loaded from the cache equals the same one just read.
 */
export function sameSummary(a: ThreadSummary, b: ThreadSummary): boolean {
  const text = (s: ThreadSummary) =>
    canonicalJson({
      ...StoredSummarySchema.parse(storeSummary(s)),
      version: null,
    });
  return text(a) === text(b);
}

export function loadSummary(s: StoredSummary): ThreadSummary {
  const { schema: _schema, ...rest } = s;
  return {
    ...rest,
    id: threadIdKind.key(s.id),
    version: threadVersion(s.version),
    lastMessageAt: new Date(s.lastMessageAt),
    mailboxes: s.mailboxes as MailboxId[],
    messages: s.messages.map((m) => ({
      ...m,
      id: messageId(m.id),
      date: new Date(m.date),
      mailboxes: m.mailboxes as MailboxId[],
    })),
  };
}
