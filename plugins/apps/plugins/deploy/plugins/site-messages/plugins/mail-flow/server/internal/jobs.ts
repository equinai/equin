import { z } from "zod";
import { db } from "@plugins/database/server";
import { defineJob } from "@plugins/infra/plugins/jobs/server";
import { recordReport } from "@plugins/reports/plugins/engine/server";
import { mailCache } from "@plugins/apps/plugins/mail/plugins/cache/server";
import { CONTACT_EMAIL } from "@plugins/apps/plugins/website/plugins/shell/core";
import { checkMailRouting, routingProblem } from "./routing";
import {
  SITE_MAIL_MISSING_KIND,
  siteMailMissingSummary,
  SITE_MAIL_ROUTING_KIND,
  siteMailRoutingSummary,
  type SiteMailMissingPayload,
} from "./report-kinds";
import { arrivalOf, routingOf, saveRouting, sendOf } from "./store";
import { siteMailFlowSends } from "./tables";

/**
 * Check the contact address's domain — MX, SPF, the Email Routing rule — and
 * keep the facts the Email row's MX and routing steps read. A broken route
 * files a `site-mail-routing` report.
 *
 * Scheduled hourly on main only: DNS and Cloudflare have no change signal
 * this computer can hear, so a scheduled check is the documented exception to
 * no-polling. Also enqueued with every new mail check the site sends, at a
 * mail check's deadline, and by "Check now". Skipped while this computer has
 * no deployment at all (nothing sends mail to watch).
 */
export const siteMailRoutingCheckJob = defineJob({
  name: "site-mail-flow.check-routing",
  description:
    "Checks that mail to the site's address has somewhere to go: the domain's MX points at Cloudflare Email Routing and a rule forwards the address.",
  hold: "seconds",
  // `asked`: a mail check, a deadline or Check now wants the facts now. The
  // hourly tick (no input) runs only once a site's send was learned here, so
  // a computer whose deployments send no mail never checks or reports.
  input: z.object({ asked: z.boolean().optional() }),
  event: z.never(),
  dedup: "singleton",
  maxAttempts: 3,
  schedule: { cron: "23 * * * *" },
  async run({ input }) {
    if (input.asked !== true) {
      const [learned] = await db
        .select({ id: siteMailFlowSends.id })
        .from(siteMailFlowSends)
        .limit(1);
      if (learned === undefined) return;
    }
    const routing = await checkMailRouting(CONTACT_EMAIL);
    await saveRouting(db, routing);
    const problem = routingProblem(routing, CONTACT_EMAIL);
    if (problem !== null) {
      await recordReport({
        kind: SITE_MAIL_ROUTING_KIND,
        source: "server-mail-flow",
        message: siteMailRoutingSummary(problem),
        data: problem,
      });
    }
  },
});

/**
 * At a mail check's deadline (its send + 15 min): no arrival recorded while
 * the Mail account is connected files `site-mail-canary-missing`, and checks
 * the routing again (its facts are the diagnosis). A check that never left
 * Resend, or a Mail app that cannot look, files nothing: the row says
 * unknown, never missing. It looks first (a sync step): a deadline that passed
 * while this computer slept runs as it wakes, before Mail has caught up.
 */
export const siteMailCanaryDeadlineJob = defineJob({
  name: "site-mail-flow.canary-deadline",
  description:
    "Fifteen minutes after the site's mail check was sent, reports it if it never reached the Mail account.",
  hold: "seconds",
  input: z.object({ deploymentId: z.string(), sendId: z.string() }),
  event: z.never(),
  dedup: { key: (i) => `${i.deploymentId}/${i.sendId}` },
  maxAttempts: 3,
  async run({ input }) {
    const send = await sendOf(db, input.deploymentId, input.sendId);
    if (send === null || send.sentAt === null) return;
    if ((await arrivalOf(db, input.sendId)) !== null) return;
    // Never left Resend, or still retried by it: the Resend step says so.
    if (send.delivery !== null && send.delivery !== "delivered") return;
    await mailCache.sync();
    if ((await arrivalOf(db, input.sendId)) !== null) return;
    const status = await mailCache.status();
    if (status.kind !== "account" || status.connection !== "connected") return;
    // That step failed (reported by Mail itself): it could not look.
    if (status.syncFailure !== null) return;
    // The rule forwards the address to another mailbox than the one the Mail
    // app reads: nothing to look for here (the Gmail step says so).
    const routing = await routingOf(db, CONTACT_EMAIL);
    const to =
      routing?.cloudflare.kind === "read" &&
      routing.cloudflare.route.kind === "forward"
        ? routing.cloudflare.route.to
        : null;
    if (
      to !== null &&
      !to.some((a) => a.toLowerCase() === status.address.toLowerCase())
    )
      return;
    const data: SiteMailMissingPayload = {
      deploymentId: input.deploymentId,
      sendId: input.sendId,
      contact: CONTACT_EMAIL,
      account: status.address,
      sentAt: send.sentAt.toISOString(),
      delivery: send.delivery,
    };
    await recordReport({
      kind: SITE_MAIL_MISSING_KIND,
      source: "server-mail-flow",
      message: siteMailMissingSummary(data),
      data,
    });
    await siteMailRoutingCheckJob.enqueue({ asked: true });
  },
});

/**
 * File a mail check away once seen in the Inbox: archived and read, so the
 * check every 4 h stays out of the way. A check in Spam is left there — it
 * is the evidence the row points at.
 */
export const siteMailTidyCanaryJob = defineJob({
  name: "site-mail-flow.tidy-canary",
  description:
    "Archives the site's mail check once the Mail app has seen it arrive.",
  hold: "seconds",
  input: z.object({ threadId: z.string() }),
  event: z.never(),
  dedup: { key: (i) => i.threadId },
  maxAttempts: 3,
  async run({ input }) {
    await mailCache.apply([input.threadId], { kind: "read", unread: false });
    await mailCache.apply([input.threadId], { kind: "archive" });
  },
});
