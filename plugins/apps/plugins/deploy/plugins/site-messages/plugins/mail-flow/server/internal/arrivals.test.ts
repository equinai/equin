import { expect, test } from "bun:test";
import {
  roleMailboxId,
  threadIdKind,
  type ThreadSummary,
} from "@plugins/apps/plugins/mail/plugins/provider/core";
import { createFakeMailProvider } from "@plugins/apps/plugins/mail/plugins/provider/server/testing";
import {
  canarySubject,
  siteMailSendIdKind,
} from "@plugins/apps/plugins/deploy/plugins/site-messages/plugins/intake/core";
import { CONTACT_EMAIL } from "@plugins/apps/plugins/website/plugins/shell/core";
import { seenCanaries } from "./arrivals";

const site = {
  name: null,
  address: `check@${CONTACT_EMAIL.slice(CONTACT_EMAIL.indexOf("@") + 1)}`,
};
const stranger = { name: null, address: "someone@example.com" };

test("a mail check counts however it was read, from the site's own address only, with where it landed", async () => {
  const sends = [1, 2, 3].map(() => siteMailSendIdKind.mint());
  const thread = (
    id: string,
    from: typeof site,
    subject: string,
    mailbox: "inbox" | "spam" = "inbox",
  ) => ({
    id,
    messages: [
      {
        date: "2026-12-24T00:00:05Z",
        from,
        subject,
        mailboxes: [roleMailboxId(mailbox)],
      },
    ],
  });
  const { provider } = createFakeMailProvider({
    threads: [
      thread("in", site, canarySubject(sends[0]!)),
      thread("spam", site, canarySubject(sends[1]!), "spam"),
      thread("forged", stranger, canarySubject(sends[2]!)),
      thread("other", site, "A visitor wrote"),
    ],
  });
  const read = await provider.getThreads(
    ["in", "spam", "forged", "other"].map((id) => threadIdKind.key(id)),
  );
  const summaries = read.flatMap((r): ThreadSummary[] =>
    r.kind === "found" ? [r.summary] : [],
  );
  expect(summaries.length).toBe(4);
  expect(seenCanaries(summaries)).toEqual([
    { sendId: sends[0]!, mailbox: "inbox", threadId: "in" },
    { sendId: sends[1]!, mailbox: "spam", threadId: "spam" },
  ]);
});
