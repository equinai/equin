import { db } from "@plugins/database/server";
import { defineMailRowDeriver } from "@plugins/apps/plugins/mail/plugins/cache/server";
import {
  roleMailboxId,
  type ThreadSummary,
} from "@plugins/apps/plugins/mail/plugins/provider/core";
import { canarySendIdOfSubject } from "@plugins/apps/plugins/deploy/plugins/site-messages/plugins/intake/core";
import { CONTACT_EMAIL } from "@plugins/apps/plugins/website/plugins/shell/core";
import { siteMailTidyCanaryJob } from "./jobs";
import { recordArrival } from "./store";

const SPAM = roleMailboxId("spam");
const INBOX = roleMailboxId("inbox");

/** The site's own domain: a mail check is sent from an address on it. */
const SITE_DOMAIN = `@${CONTACT_EMAIL.slice(CONTACT_EMAIL.indexOf("@") + 1).toLowerCase()}`;

/** One mail check seen arriving: which send, where it landed, its thread. */
export interface SeenCanary {
  sendId: string;
  mailbox: "inbox" | "spam";
  threadId: string;
}

/**
 * The mail checks among the summaries just read: a thread whose subject is a
 * mail check's, holding a message from an address on the site's domain.
 * Whatever read it — the change sync as it arrives, or a re-list after a gap
 * in the sync: it is in the mailbox either way. Where it landed is its
 * mailboxes: Spam, else the Inbox. Any other mailbox (a filter's label that
 * skipped the Inbox) still counts as the Inbox — it arrived, unfiled as spam.
 */
export function seenCanaries(
  summaries: readonly ThreadSummary[],
): SeenCanary[] {
  const seen: SeenCanary[] = [];
  for (const s of summaries) {
    const sendId = canarySendIdOfSubject(s.subject);
    if (sendId === null) continue;
    const check = s.messages.find(
      (m) =>
        m.from !== null && m.from.address.toLowerCase().endsWith(SITE_DOMAIN),
    );
    if (check === undefined) continue;
    seen.push({
      sendId,
      mailbox: check.mailboxes.includes(SPAM) ? "spam" : "inbox",
      threadId: s.id,
    });
  }
  return seen;
}

/**
 * The Mail cache's row deriver that sees the site's mail checks arrive: the
 * first read of each (almost always the sync step that learns it: Gmail's
 * push, the fallback tick) records where it landed, and files one in the
 * Inbox away
 * (`site-mail-flow.tidy-canary`). Answers no derived column.
 */
export const canaryArrivalDeriver = defineMailRowDeriver({
  id: "site-mail-flow.canary-arrivals",
  label: "Site mail checks",
  reads: {
    tables: [],
    reason: "answers no column: it only records mail checks as they arrive",
  },
  async summarized(_accountId, summaries) {
    for (const c of seenCanaries(summaries)) {
      const fresh = await recordArrival(db, { ...c, seenAt: new Date() });
      const inInbox = summaries.some(
        (s) => s.id === c.threadId && s.mailboxes.includes(INBOX),
      );
      if (fresh && c.mailbox === "inbox" && inInbox) {
        await siteMailTidyCanaryJob.enqueue({ threadId: c.threadId });
      }
    }
  },
  rows: async () => new Map(),
});
