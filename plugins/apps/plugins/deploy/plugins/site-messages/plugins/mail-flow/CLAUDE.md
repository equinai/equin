# site-messages/mail-flow

The site-side steps of the health report's **Email** row (`apps/mail/health`):
the site, Resend, the MX record, Cloudflare Email Routing and Gmail. Runs on
this computer; the box half is the intake's (`site_mail_sends`, the mail
check, Resend's webhook — `../intake/CLAUDE.md`). Design:
`research/2026-12-01-global-email-health-flow.md`.

## Facts

- **Sends** — the box's `site_mail_sends` read through the mirror's sink
  (`SiteMirrorSink`, kept for every deployment, pulled on the box link's
  doorbell) into `site_mail_flow_sends` (`sink.ts`). No visitor content.
  - A mail check that just left the box enqueues its deadline
    (`site-mail-flow.canary-deadline`, sent + 15 min) and a routing check;
    one Resend delivers after deferring it gets a new one (delivery + 15 min).
  - A send newly refused, bounced, complained, suppressed or failed files a
    `site-mail-delivery` report.
  - A fact over a day old when it arrives is stored, never reported.
- **Arrivals** — a Mail cache row deriver (`arrivals.ts`): at its first
  read, whatever made it (Gmail's push, a re-list after a sync gap), a thread whose subject is a mail
  check's (`canarySendIdOfSubject`), from the site's domain, is recorded in
  `site_mail_canary_arrivals` (Inbox or Spam) — its own table, as push often
  beats the mirror — and one in the Inbox is archived and read
  (`site-mail-flow.tidy-canary`). Spam is left as the evidence.
- **Deadline** — after a sync step of its own (a computer that slept past the
  deadline looks first), no arrival while the Mail account is connected files
  `site-mail-canary-missing` and re-checks routing. A check Resend never
  delivered (or still retries), or a Mail app that can't look, files
  nothing: the step says unknown.
- **Routing** — `site-mail-flow.check-routing` (`routing.ts`): the contact
  domain's MX and SPF (DNS over HTTPS, integrations/cloudflare's `resolveMxOverHttps` / `resolveTxtOverHttps`: `server/` runs on every host), and Cloudflare Email Routing's rule for
  the address (`integrations/cloudflare`'s `readEmailRouting`, the token of
  Settings → Accounts — it needs `Email Routing Rules · Read` and
  `Zone Settings · Read`; a refusal is shown in Cloudflare's words as
  unknown). Into `site_mail_routing`; mail going nowhere files
  `site-mail-routing`. Hourly on main (DNS and Cloudflare send no change
  signal — the documented no-polling exception), with every mail check, at
  each deadline, and on **Check again** (below).
  The hourly tick is skipped until a site's send was learned here (a
  computer whose deployments send no mail never checks or reports).
- `site-mail-flow.state` — the live value the steps read (`readFlowState`):
  `none` until a send is learned or the routing checked. One flow for every
  deployment: they all mail the one contact address (`CONTACT_EMAIL`), so
  their checks and sends are one path's evidence. Several addresses become
  the row set the prototype's `accounts` direction draws.
- **Check again** — `POST /api/site-mail-flow/check` (`server/internal/ask.ts`):
  checks the routing now and asks every deployment a send was learned from
  for a mail check now — the box's host-only
  `POST /api/host-only/site-messages/mail-check`, over SSH
  (`host-query`'s `hostOnlyWriteOverSsh`). The box bounds it (one being
  sent, 2 min since the newest, 24 a day — `../intake/CLAUDE.md`). An ask a
  box accepted is stored (`site_mail_check_asks`, one row per contact
  domain: this computer's `askedAt`, the deployment and the box's `boxAt`)
  and read back as the state's `ask`; a refusal or a failure is
  only answered, in words, beside the button. A box on a release from
  before the route answers `route-missing`: deploy it again.
- **Notification problems are history once a mail check is seen in the
  Inbox** after them: the site step counts only the newer ones (the
  messages stay in Deploy → the site → Messages), so a fix confirmed by a
  check clears it instead of waiting out the 7-day window.

## Steps (`core/internal/hops.ts`, pure)

`siteMailHops(state, mailReach, now, clock)` → each step's verdict, the
lead line and the next instant time alone changes them (a check's deadline,
a delay's 2 h alarm, the schedule going stale at 4 h 45) — the web hook arms
one timer to it. Gmail is judged on the newest *settled* check (seen, never
reached, or past its deadline undelayed), so a scheduled check in flight
never flips the row; it is never green while the Mail app can't look.

The ask (`state.ask`) carries its check, resolved on the server: the
accepting deployment's first check created at or after the box accepted
(`boxAt`, the box's clock — the box answers `started` with it, so no skew is
guessed across), whatever other deployments or the schedule sent. While it
is awaited the site, Resend and Gmail steps pend (and the MX and routing
steps while their facts predate the ask) — "Checking again…", never the
old verdict as if fresh; once it is here and unsettled, Gmail pends
("Checking again — sent …") and Resend until it says what became of it.
Bounded: 3 min after the ask (`ASK_SHOW_UP_MS`) a check that never reached
here, or reached here never sent (its run died), is said on the site step
and Gmail goes grey — the row never stays checking on a check that can no
longer settle. `checking` tells the button to wait.

Each step's `Callout` (`web/components/callouts.tsx`) names the fix —
Resend, Cloudflare DNS or Email Routing, a Gmail filter — beside **Check
again** (`web/components/check-again.tsx`), which the lead line carries too.

## Exhibits

`exhibits/` — the Email row in each prototype state (`email-row/ok`,
`spam`, `bounced`, `suppressed`, `missing`, `disconnected`, `delayed`) and
after Check again (`asked`, `rechecking`, `ask-missed`) on
fixture facts (`exhibits/internal/states.ts`), drawn from the live row's
own parts. `states.test.ts` pins each state's levels and focus.

Run `./equin test plugins/apps/plugins/deploy/plugins/site-messages/plugins/mail-flow`.

<!-- AUTOGENERATED:BEGIN — do not edit; regenerated by `./equin build` -->

## Plugin reference

- Description: The site-side steps of the health report's Email row, from site-mail-flow.state and the Mail account's status: the site (visitor notifications not delivered or waiting, the mail check gone stale), Resend (the newest send refused, bounced, suppressed, complained, failed or delayed — red after 2 h — or accepted with no delivery events set up), the MX record (Cloudflare's, elsewhere, none, SPF without Cloudflare's include), Cloudflare Email Routing (forwarded, dropped, nowhere; unknown while not connected or refused) and Gmail (the newest settled mail check in the Inbox with its round trip, in Spam, missing after 15 min — unknown, never green, while the Mail app cannot look or the check never left Resend), each step's callout naming the fix (Resend, Cloudflare DNS / Email Routing, a Gmail filter) beside Check again, and the lead line (the mail check every 4 h, its newest send and sighting, Check again). Check again re-checks the routing and asks the site's box for a mail check now; while that check runs the steps it answers pend ('Checking again…') instead of showing the old verdict, and one that never comes back within 3 min is said on the site step. One timer re-reads the steps at the next deadline. The Email row's site-side facts, on this computer: the box's site_mail_sends read through the mirror's sink into site_mail_flow_sends (per deployment, no visitor content) — a mail check that just left the box gets its 15-min deadline job and a routing check, a send newly refused, bounced, complained, suppressed or failed files a site-mail-delivery report (a fact over a day old is stored, never reported); the Mail cache's row deriver recording where each mail check landed (Inbox or Spam, site_mail_canary_arrivals) at its first read, and filing one in the Inbox away (archived, read); the deadline job filing site-mail-canary-missing when none arrived while the Mail account is connected (unknown otherwise, never reported); site-mail-flow.check-routing (hourly on main — no change signal for DNS or Cloudflare — plus every mail check and every deadline) keeping the contact domain's MX, SPF and Cloudflare Email Routing rule in site_mail_routing and filing site-mail-routing when mail goes nowhere; POST /api/site-mail-flow/check (Check again) checking the routing and asking every sending deployment's box over SSH for a mail check now (bounded on the box), recording an accepted ask in site_mail_check_asks so the row waits for its facts; and the site-mail-flow.state live value the steps read.
- Web:
  - Contributes:
    - `EmailFlow.Lead` "site-mail-check"
    - `EmailFlow.Hop` "gmail"
    - `EmailFlow.Hop` "mx"
    - `EmailFlow.Hop` "resend"
    - `EmailFlow.Hop` "routing"
    - `EmailFlow.Hop` "site"
  - Uses:
    - `apps/mail/health.EmailFlow`
    - `fields/date/format.useDateFormatter`
    - `infra/endpoints.useEndpointMutation`
    - `network/live.useClockParam`
    - `network/live.useLive`
    - `network/live/live-state.foldResource`
    - `network/live/live-state.ResourceResult`
    - `network/live/live-state.ResourceUnavailable`
    - `primitives/css/badge.Badge`
    - `primitives/css/cluster.Cluster`
    - `primitives/css/spacing.Stack`
    - `primitives/css/text.Text`
    - `primitives/css/ui-kit.Button`
    - `primitives/link-gesture/new-tab.NewTabButton`
- Server:
  - Contributes:
    - `report-kind` "site-mail-canary-missing"
    - `report-kind` "site-mail-delivery"
    - `report-kind` "site-mail-routing"
    - `resource.declare` "site-mail-flow.state"
    - `mail.row-deriver` "Site mail checks"
    - `site-mirror-sink` "site_mail_sends"
  - Uses: 21 symbols — full list in [REFERENCE.md](./REFERENCE.md)
    - `integrations/cloudflare` ×6
    - `apps/mail/cache` ×3
    - `database/sql-column` ×2
    - `reports` ×2
    - `apps/deploy/host-query.hostOnlyWriteOverSsh`
    - `apps/deploy/site-mirror/pull.SiteMirrorSink`
    - `auth.getTokenFromCentral`
    - `database.db`
    - `infra/endpoints.implement`
    - `infra/jobs.defineJob`
    - `network/live.serveValue`
    - `reports/engine.recordReport`
  - DB schema: `plugins/apps/plugins/deploy/plugins/site-messages/plugins/mail-flow/server/internal/tables.ts`
  - Register:
    - `defineJob('site-mail-flow.check-routing')`
    - `defineJob('site-mail-flow.canary-deadline')`
    - `defineJob('site-mail-flow.tidy-canary')`
  - Resources: `site-mail-flow.state` (push)
  - Routes: `POST /api/site-mail-flow/check`
- Core:
  - Uses:
    - `apps/deploy/host-query.HOST_QUERY_FAILURE_ARMS`
    - `apps/deploy/site-messages/intake.MailCheckAskAnswerSchema`
    - `apps/deploy/site-messages/intake.MailDeliverySchema`
    - `apps/deploy/site-messages/intake.NotifyStateSchema`
    - `apps/deploy/site-messages/intake.SiteMailPurposeSchema`
    - `apps/website/shell.CONTACT_EMAIL`
    - `infra/endpoints.defineEndpoint`
    - `network/live.clockParam`
    - `network/live.liveValue`
  - Exports (types):
    - `Canary`
    - `CanaryArrival`
    - `CheckSiteMailAnswer`
    - `Clock`
    - `CloudflareRead`
    - `MailCheckAsk`
    - `MailReach`
    - `MailRouting`
    - `MailSend`
    - `MxRead`
    - `NotifySummary`
    - `SiteCheckAnswer`
    - `SiteHopId`
    - `SiteMailFlowState`
    - `SiteMailHops`
  - Exports (values):
    - `ASK_DEPLOYMENTS_MAX`
    - `ASK_SHOW_UP_MS`
    - `CANARY_DEADLINE_MS`
    - `CANARY_EVERY_MS`
    - `CANARY_STALE_MS`
    - `CanaryArrivalSchema`
    - `CanarySchema`
    - `CheckSiteMailAnswerSchema`
    - `checkSiteMailEndpoint`
    - `CloudflareReadSchema`
    - `DELAYED_ALARM_MS`
    - `MailCheckAskSchema`
    - `MailRoutingSchema`
    - `MailSendSchema`
    - `MX_HOSTS_MAX`
    - `MxReadSchema`
    - `NOTIFY_WINDOW_DAYS`
    - `NotifySummarySchema`
    - `SITE_MAIL_DOMAIN`
    - `SITE_MAIL_TODAY`
    - `SiteCheckAnswerSchema`
    - `siteMailFlowState`
    - `SiteMailFlowStateSchema`
    - `siteMailHops`

<!-- AUTOGENERATED:END -->
