import type { ServerPluginDefinition } from "@plugins/framework/plugins/server-core/core";
import { db } from "@plugins/database/server";
import { implement } from "@plugins/infra/plugins/endpoints/server";
import { SiteMirrorSink } from "@plugins/apps/plugins/deploy/plugins/site-mirror/plugins/pull/server";
import { MailRowDerivers } from "@plugins/apps/plugins/mail/plugins/cache/server";
import { SITE_MAIL_SENDS_MIRROR_SET_ID } from "@plugins/apps/plugins/deploy/plugins/site-messages/plugins/intake/core";
import { checkSiteMailEndpoint } from "../core";
import { askMailChecks } from "./internal/ask";
import { canaryArrivalDeriver } from "./internal/arrivals";
import {
  siteMailCanaryDeadlineJob,
  siteMailRoutingCheckJob,
  siteMailTidyCanaryJob,
} from "./internal/jobs";
import {
  siteMailDeliveryKind,
  siteMailMissingKind,
  siteMailRoutingKind,
} from "./internal/report-kinds";
import { siteMailFlowStateServed } from "./internal/served";
import { SENDS_PACE, sendsSink } from "./internal/sink";

export default {
  description:
    "The Email row's site-side facts, on this computer: the box's site_mail_sends read through the mirror's sink into site_mail_flow_sends (per deployment, no visitor content) — a mail check that just left the box gets its 15-min deadline job and a routing check, a send newly refused, bounced, complained, suppressed or failed files a site-mail-delivery report (a fact over a day old is stored, never reported); the Mail cache's row deriver recording where each mail check landed (Inbox or Spam, site_mail_canary_arrivals) at its first read, and filing one in the Inbox away (archived, read); the deadline job filing site-mail-canary-missing when none arrived while the Mail account is connected (unknown otherwise, never reported); site-mail-flow.check-routing (hourly on main — no change signal for DNS or Cloudflare — plus every mail check and every deadline) keeping the contact domain's MX, SPF and Cloudflare Email Routing rule in site_mail_routing and filing site-mail-routing when mail goes nowhere; POST /api/site-mail-flow/check (Check again) checking the routing and asking every sending deployment's box over SSH for a mail check now (bounded on the box), recording an accepted ask in site_mail_check_asks so the row waits for its facts; and the site-mail-flow.state live value the steps read.",
  httpRoutes: {
    [checkSiteMailEndpoint.route]: implement(
      checkSiteMailEndpoint,
      async () => {
        await siteMailRoutingCheckJob.enqueue({ asked: true });
        return askMailChecks(db);
      },
    ),
  },
  contributions: [
    siteMailDeliveryKind,
    siteMailMissingKind,
    siteMailRoutingKind,
    ...siteMailFlowStateServed.declare,
    MailRowDerivers.Deriver(canaryArrivalDeriver),
    SiteMirrorSink({
      setId: SITE_MAIL_SENDS_MIRROR_SET_ID,
      sink: (site) => sendsSink(site),
      pace: SENDS_PACE,
      reason:
        "A site's sends are facts this computer acts on as they arrive (a mail check's deadline, a bounce's report), kept for every deployment whether or not a tab is open — not a copy a tab reads.",
    }),
  ],
  register: [
    siteMailRoutingCheckJob,
    siteMailCanaryDeadlineJob,
    siteMailTidyCanaryJob,
  ],
} satisfies ServerPluginDefinition;
