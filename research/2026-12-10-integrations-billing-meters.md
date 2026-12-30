# Billing meters: one place for every subscription, credit, free quota and spend

Asked by the user (task-1796768565-nlgpez), after claiming the Google AI Pro Cloud credit:
"a centralized page in which I see all my subscriptions, accounts… Google Maps free queries…",
then "plan to add a debug page to track this, and a centralized mechanism to collect all of those.
How to guarantee having them in a centralized place? What would be the API / abstractions?"
UI direction: prototype `proto-1796770699-4jcytg`.

User decisions (2026-12-10):
- **Currency:** per-currency totals, never converted (`€31.10 + $428.50`).
- **Undeclared third-party hosts:** report first; block once the census is clean.
- **Quotas:** report first, then block: warn before the limit, refuse at it (per-meter policy, below).

User decision (2026-12-30): **no value is ever typed by hand.** "I never want to enter values by hand. Remove these four manual meters, and only track what can be read automatically." Manual meters, custom items and everything around them were built, then removed; the parts below that described them are marked, and the last addendum says what went.

## Context

Today every meter is bespoke and most money is invisible:

- Google Maps counts its own calls per SKU (`integrations/google-maps/plugins/usage`: `google_maps_usage`, `placesMeter.record`, `mapsMonthUsage`, `budgetRung`), shown as one Auth.Integration row.
- Claude spend is priced from transcripts (`infra/claude-cli/plugins/usage-ledger` → `claude_spend_hours_v`, `conversations.usage.account-spend`). Nobody reads the plan or weekly limit.
- Resend, GitHub, Runware, Cloudflare, Hooktheory: no metering. Third-party clients call raw `fetch(`. Nothing lists the external services equin talks to.
- Plans and credits (AI Pro €21.99, Developer Program credit €9.11/month, Claude Max, Console credits) exist only in provider consoles.

Goal: one generic model every integration declares into, a guarantee that a paid service cannot exist without a declaration, and a Debug page that reads only the generic collection.

## The model

**Provider → billing account → meters.** Services *draw from* meters. Plans and credits belong to accounts (the €9.11 credit is on billing account "equin", not on Maps).

Meter kinds (`core`, a discriminated union on `kind`):

| kind | reading | example |
|---|---|---|
| `plan` | `price: Money, period, renewsAt, extra?: QuotaReading` | none declared today |
| `balance` | `left: Money, total: Money, expiresAt?` | Runware balance |
| `quota` | `used, limit, unit, resetsAt, forecastAtReset?` | Maps SKU free caps, GitHub Actions minutes, Resend 3,000/month + 100/day |
| `spend` | `amount: Money, budget?: Money, breakdown?` | Cloud spend, Claude Code API-priced spend, Runware images |

- **Money** `{ micros: number, currency: "EUR" | "USD" }`: integer micros (Claude prices are sub-cent), never converted. Formatting reuses `plugins/stats/plugins/cost/plugins/format`.
- **Period** `month(zone) | day(zone) | cycle(anchor, every, zone) | none`. Month and day map onto `clockParam` (`plugins/network/plugins/live/core/internal/clock.ts`; Maps keeps `MAPS_BILLING_MONTH`). Anchored cycles (Max renews on the 21st, the weekly limit resets Thursday) add a `clockParam.cycle` form.
- **Source**, declared per meter:
  - `counted`: equin counts its own calls. The service client increments the count (below), or an adapter reads an existing ledger.
  - `live`: a reader `(ctx) => Promise<ReadResult>` with a `cadence` and its reason.
  - ~~`manual`: the user types it.~~ Removed 2026-12-30.
- **Failure is a type.** `ReadResult = { ok: true, reading } | { ok: false, reason: "no-credential" | "refused" | "unparseable", detail }`. A failed read is the meter's state ("Live · failed 2 h ago: 401"), never a zero. A declared meter whose reader is not started on this host reads `not-running-here`.

## The API

### `defineExternalService` (the guarantee, rung 1)

```ts
// plugins/integrations/plugins/resend/core/service.ts
export const resend = defineExternalService({
  id: "resend",
  provider: "resend",
  account: "team",
  hosts: ["api.resend.com"],
  consoleUrl: "https://resend.com/settings/billing",
  billing: {
    meters: {
      "emails-month": quota({ unit: "emails", limit: 3000, period: month("UTC"), onLimit: "block" }),
      "emails-day":   quota({ unit: "emails", limit: 100,  period: day("UTC"),   onLimit: "block" }),
    },
  },
});
// billing is { meters } | { free: "<why it costs nothing>" } — required, no default.

// server: the ONLY client for that service
const res = await resend.fetch(req, { charge: [{ meter: "emails-month", units: 1 }, { meter: "emails-day", units: 1 }] });
if (!res.ok && res.refused === "quota") …   // typed refusal, never a thrown surprise
```

- `charge` is typed against the service's own counted meters. A `free` service's `fetch` has no `charge` parameter. **A paid call with no meter has no spelling.**
- The client counts before the request (as `placesMeter` does today), so counts err high, never low.
- **Report first, then block** is each quota's required `onLimit: "block" | "allow-overage"`. There is no default, so every meter answers it. At `warn` (80%, or a forecast past the limit) the meter files a report. At the limit, `"block"` refuses the call with a typed `{ ok: false, refused: "quota", meter, resetsAt }`. `"allow-overage"` lets it through and files a critical report (a paid overage the user chose to allow, e.g. Maps Dynamic loads at $7/1,000).
- Declarations are a **data list**: `defineServerContribution<ServiceDecl, ServiceInput>("external-services", { data: true, project })` (`plugins/framework/plugins/server-core/core/contributions.ts`). Every host reads the whole catalogue without starting contributors. `list-catalog-in-sync` catches drift.
- Behaviour cannot live in a data list, so live readers are a second contribution, `Billing.Reader(resend.meter("x").reader(fn))`. A reader can only be built from a declared meter handle, and its type follows the meter's source.
- **Auth providers** (`plugins/auth/core/internal/lib.ts`, `AuthProviderDescriptor`) gain a required `externalService` id (rung 2). Every connected account then has a billing answer.

### Plans and credits with no code (AI Pro, Claude Max, the Cloud credit)

No code path touches these and no API tells them, so they are not meters: nothing on the page asks for a value. The Cloud credit may come back once Cloud spend is read from the BigQuery export (task-1797819353-ot6f6j), as a meter read automatically.

(Until 2026-12-30 they were `manual` meters the user typed, with custom items beside them.)

## How we know a report is needed

The user asked: "how do we know we need to file a report in the first place?" Each trigger is evaluated where the fact is born, not by polling:

| Fact | Where it is detected | Report |
|---|---|---|
| A counted quota crosses warn / limit | inside `service.fetch`, at the increment that crosses (the count write returns old → new; a crossing is `old < t ≤ new`) | `billing-quota` (warn / limit), deduped per meter × period |
| A live reading crosses a threshold, or a balance runs low | after each `billing.read-meter` job writes a reading: same pure `tone(reading)` | same kind |
| A live read fails | the `ReadResult` failure | `billing-read-failed`, deduped per meter × reason |
| A call to an **undeclared host** | the egress audit (below), at the call | `egress-undeclared-host`, deduped per host × caller module |
| A paid host reached **outside** `service.fetch` | the egress audit: the client marks its own calls (AsyncLocalStorage), any other call to a declared paid host is a bypass | `egress-bypass` |

`pressure` / `tone` are pure functions in `core`, shared by server (reports) and web (the page), so the page and the reports can never disagree.

## Guards for the holes rung 1 cannot close

1. **Check `billing:no-undeclared-host`** (rung 3). It flags an `https://` literal in `server/`, `machine/`, `central/` whose host is not in the catalogue's `hosts`. Its message: `Compensates for: global fetch is reachable from every module and cannot be removed; a URL built at run time slips past (task-…)`. It is modelled on `plugins/infra/plugins/endpoints/check` and `plugins/infra/plugins/jobs/check` (grepCode + `ctx.exempt`).
2. **Runtime egress audit** (rung 4). It wraps `globalThis.fetch` at server/machine boot and reports the two egress kinds above. It is **report-only first**: its reports are the census of every host equin calls. When the census is clean, it throws on an undeclared host (user decision). Not covered: `node:http` used directly by SDKs. That is documented, and those SDKs are routed through `service.fetch` where they accept a custom fetch (octokit and googleapis do).
3. **Browser:** raw fetch is already banned (`plugins/infra/plugins/endpoints/lint/no-raw-web-fetch.ts`). The paid browser load is Maps JS, through its single loader (`plugins/map/plugins/google`). That loader charges `dynamic-maps` via a batched write endpoint. It is marked `counted (approx)` until it is reconciled against the BigQuery export.
4. **Claude CLI** is a subprocess, not HTTP. Its service is declared with `transport: "subprocess"`. Its meters are adapters over the existing ledger, which already sees every session.

## Storage and jobs

- `billing_counts` (meter, period key, dimension, units): counted meters. Each increment is one atomic upsert returning old/new.
- `billing_readings` (meter, period key, observed at, reading JSON validated by the kind's zod schema): the latest reading plus one snapshot per day, for the sparkline and forecast.
- `billing_not_held`: the live meters the user marked "I don't use this".
- `billing.refresh`: one `defineJob` on an hourly cron, documented as "no change signal upstream; providers have no usage webhooks". It enqueues one `billing.read-meter` per live meter that is due by its `cadence`. This gives per-meter isolation and failure state, plus **Refresh now** (enqueue one). Pattern: `plugins/shell/plugins/notifications/server/internal/ttl-cleanup.ts`.
- Live read: `liveCollection("billing.meters")` (declaration ⋈ latest state, bounded by the catalogue) and `liveValue("billing.meter-history", { meter })`, served with `serveCollection` / `serveValue`.

**Existing meters.** Maps starts as an adapter: a counted reader over `mapsMonthUsage`, with the `google-maps-usage` config budgets as limits. Its `budgetRung` step-down stays. Later, `placesMeter` becomes `places.fetch({ charge })` and `google_maps_usage` folds into `billing_counts`. Claude stays an adapter over `conversations.usage.account-spend`: its trigger-derived ledger is richer than a count.

## The debug page

Debug → **Subscriptions & quotas** (`DebugApp.Sidebar` + `Pane.Register`, as in `plugins/debug/plugins/reports/web/index.ts`). It is a pure consumer of `billing.meters` and never names a provider. It follows the prototype:

- **Summary strip:** subscriptions per month (per currency), credits left, near-a-limit count (opens the worst one), pay-as-you-go this month.
- **Meters DataView** with a `DataViewSwitcher` of sources: *Needs attention* (default), *All* (grouped by provider), *Credits*, *Free tiers*, *Spend*. A row shows name, kind, meter bar (`primitives/css/meter`), resets/renews/expires, and source dot (live · counted).
- **Detail pane:** the big number, a cumulative-vs-cap chart with the pace to the reset, breakdown. Actions: **Open provider billing**, and for a live meter **Refresh now** and **I don't use this**.
- **HealthReport row** "Billing": the worst tone across meters, so trouble surfaces without opening Debug.

## Plugin layout

- `plugins/integrations/plugins/billing`: `core` (kinds, Money, Period, `tone`, `defineExternalService`, handles), `server` (`service.fetch`, tables, collection, jobs, reports, endpoints, egress audit), `check` (host check). The `integrations` description widens to "…and what they cost".
- `plugins/debug/plugins/billing`: `web` only, the page.
- Declarations live with their owners: `integrations/google-maps/plugins/usage`, `infra/claude-cli/plugins/usage-ledger`, `integrations/resend`, `auth/plugins/google`. New: `integrations/github-billing`, `integrations/anthropic-admin` (Admin key via `defineSecretNamespace`), `integrations/runware` (when image generation lands, `research/` image-generation design), `integrations/google-cloud-billing` (BigQuery export).

## Phases

1. **Useful slice:** core model, data-list catalogue, `billing_*` tables, collection, Debug page. Contents: Resend as the first `service.fetch` (counted, `onLimit: "block"`); Maps quotas and Claude Code spend through adapters; manual plans and credits (removed 2026-12-30); quota-crossing reports; the HealthReport row.
2. **Guarantee:** the host check and the egress audit (report-only); `externalService` required on auth providers; the refresh job with live readers for GitHub and the Anthropic Admin API; Runware.
3. **Close it:** egress audit throws on undeclared hosts once its reports are clean; BigQuery Cloud-spend reader and Maps reconciliation; Maps JS load counting; Maps moved onto `billing_counts`; `clockParam.cycle`; forecasts.

## Verification

- Unit (`./equin test`): `tone`/`pressure` thresholds; a count crossing warn files one report; a second crossing in the same period files none; `onLimit: "block"` refuses with the typed result and does not send; a `free` service's `fetch` rejects `charge` (type test); a failed live read stores its failure state, never zero.
- Check: a fixture plugin with `fetch("https://api.example.com")` fails `billing:no-undeclared-host`; declaring the host passes.
- E2E on the worktree build: the Debug page lists Resend, Maps and Claude meters with the right source dots. Sending a test email moves Resend's count live. Screenshots via `e2e-harness/e2e/screenshot.ts`, then `register_before_after`.
- Egress audit in report-only mode for a week on main: the reports list every outbound host, and each becomes a declaration or a `free` service.

## Open questions (not blocking phase 1)

- **Claude weekly limit:** inferred from `rate_limit` events (nothing reads it today)?
- **Later home:** should the page also appear under Settings → Accounts for non-developers once it is stable?

## Addendum 2026-12-11: limits asked apart from cost (task-1796995178-xarryw)

The user asked why Gmail's per-user rate was never caught. Cause: `billing` asked only "does it cost money?" (`{ meters } | { free }`), so Gmail truthfully answered `free` and its limits were never asked for. What landed (all three picked by the user):

1. **`cost` and `limits`, both required.** `cost: { meters } | { uncounted: why } | { free: why }` (money: plan, balance, spend) and `limits: { meters } | { uncounted: why } | { none: why }` (caps: quotas). The kind split is a type error and a throw. `uncounted` is a deviation from the asked shape: many services have a published limit that no meter can count yet (their callers use raw `fetch`, or equin's use never comes near). Writing that limit as `none` would be false. So the limit is said in words, and the refusal safety net covers it. The cost side got `uncounted` too, after review: Places bills past its free caps and no meter counts that spend yet, so `free` would have been the very conflation this removed. Every declaration was migrated with its real answer.
2. **Rate meters.** `rate({ label, unit, limit, windowSeconds, per })` is a `quota` with `by: "window"`. The pacer admits calls on billing's shared `createRateWindow` and tells the meter each window's units, plus the demand of a call that a full minute held. A minute that made calls wait therefore reads past the limit and warns. The meter keeps each UTC day's busiest window in `billing_counts`, using `greatest`. Gmail is now its own service (`gmail`, integrations/gmail/api) with `user-rate` (6,000/min) and `project-rate` (1,200,000/min). Google states no daily REST limit (quota page, 2026-12-11), so none is declared.
3. **`billing-refused`.** Every client reports a 429, or a 403 naming a rate or quota limit, once per service × UTC day. `refused()` covers refusals inside a 200 (Gmail batch parts).

## Addendum 2026-12-11: refusals recorded whatever path sent the call (task-1796996644-umlt1i)

`billing-refused` was filed only by a service's own client, while 17 declared services are still called with raw `fetch` (google-apis, notion, cloudflare, discord, openverse, npm / PyPI / crates.io / GitHub-release updaters, hooktheory, youtube, db-ip, litellm-prices, tweakcn, ultimate-guitar, the events sources, Places). A 429 from any of them was recorded nowhere.

**Decision: the egress audit's fetch wrapper records the refusal of every call made around a client; the client keeps recording its own.** The wrapper is the one place every backend `fetch` already passes, and it already knows host → service and whether the call came through a client (the client scope). So each refusal is filed exactly once: a call through a client by the client (which works on every host, and keeps `refused()` for refusals inside a 200), any other call by the audit — for the host's declared service, or for the host itself when no service declares it (fingerprint host × UTC day), naming the calling module. Moving the 17 callers onto their clients now was rejected as the fix: it is a large churn that only closes today's list (the next raw caller reopens the gap), while recording at the wrapper holds for any caller.

**What phase 3 must still do** (task-1796948357-bkoda6), in order:
1. Move every raw caller of a declared host onto its service's client (pass `service.fetch` where the code takes a fetch; googleapis / octokit accept one). The audit does not yet list raw callers of a *free* host (its `free` verdict files nothing), so phase 3 starts with that census: an `egress-raw` verdict reported like `egress-bypass`, or a grep of the declared hosts.
2. Once that census is clean, make the wrapper throw on a raw call to a declared host and on an undeclared host — then the client's and the audit's refusal paths are the same path.
3. safeFetch dials an IP literal with a `Host` header (SSRF pinning). The audit judges such a dial by its `Host` when a declared service owns that host (openverse, ultimate-guitar, litellm-prices go through safeFetch), and leaves user-given URLs to undeclared hosts out of the census. That gap was found by the review.
4. Still not covered by either path: `node:http(s)` used directly, subprocesses, central's own process, and hosts other than the desktop backend (the audit is installed by the machine half only); a raw caller's refusal inside a 200 (a batch part).

## Addendum 2026-12-14: Places on its service's client (report-1797263305-3tk3im)

The egress audit reported `places.googleapis.com` called around its client (`places-api/machine/internal/request.ts`): Places counted its calls on its own meter (`placesMeter` → `google_maps_usage`) and sent them with raw `fetch`, so "a paid call without a meter has no spelling" did not hold for it. The Maps part of phase 3 is done here:

- **Meters.** `google-maps-places` declares one client-counted quota per billed SKU (`google-maps-places.<sku>`, Pacific-time month), its limit Google's free monthly allowance (`FREE_ALLOWANCE`), `onLimit: "allow-overage"`: past it a call is billed, not refused (the user's budgets may sit above the allowance). So the page now shows calls against the free allowance, `billing-quota` warns at 80% of it and `billing-overage` files at the first billed call. The budgets the callers step down at stay the `google-maps-usage` config, read against the same counts; `budgetRung` is unchanged. The adapter is gone.
- **Free calls.** Google's IDs-only SKUs are free and uncapped, which no counted meter can say (a quota needs a limit). Rather than a fake limit or a charge-less path, billing gained a declared spelling: `freeCalls: { "<kind>": "<why>" }` on a counted service, and `fetch(req, { free: "<kind>" })` typed against those kinds — sent, never counted. The usage readout's free rows went with their counts.
- **The client.** `PlacesClient` is `{ apiKey, send(request, sku) }`; places-api sends every call (photos included) through `send`, and `getPlacesClient` gives `sendPlacesRequest`, which charges the SKU's meter or sends a free call. The Mapstr CLI import gets the same client (exec mode boots the catalogue).
- **Data.** A claimed data migration moves every billed row of `google_maps_usage` into `billing_counts` (adding on conflict, then deleting what it moved — so its re-run before the deferred contract moves only what the draining backend counted since, never twice), and the contract drops the table. IDs-only rows are dropped.

**Phase 3 no longer needs to:** move `placesMeter` onto `service.fetch`, fold `google_maps_usage` into `billing_counts`, or count Places calls on the shared counter. **Still phase 3 for Maps:** Maps JS (dynamic map) load counting from the browser, reconciling the Places counts against the BigQuery export, and pricing the overage (Places' `cost` stays `uncounted`).

## Addendum 2026-12-14: one line for the warning and the step-down; a free key probe (task-1797265786-8dry9f)

- **Warn line.** A client-counted quota may declare `warnAt: { units, why }` — the line its owner acts at. `quotaWarnLine` is the one reading of it (the page's level and the report's crossing); without it, ⌈80%⌉ as before. Places' SKUs a ladder or guard steps down from (Text Search Enterprise / Pro, Place Details Enterprise / + Atmosphere, Place Photo) declare it at their step-down line, and the step-down reads the same value: `PLACES_SKU_BUDGETS` (label, allowance, `stepDownAt`) replaces `FREE_ALLOWANCE` and the `google-maps-usage` config (never changed from its defaults). So for those, `billing-quota` means "callers stepped down" (95% of the allowance), not "80% of the free allowance" — which fired in a busy month while the readout said Within budget. SKUs nothing steps down from (Autocomplete, Place Details Pro / Essentials, Text Search + Atmosphere) have no step-down line and keep the 80% warning; `withinBudget` throws for them, so a caller that starts stepping down from one must declare its line. The readout's states are the meter's lines: near, stepped down, billed. Raising a budget above the allowance is no longer a setting: past the allowance is billed, and the overage report says so.
- **Key probe.** Central's Maps key check called Places Autocomplete (billed) with raw fetch. It now calls Text Search with mask `places.id` — the free IDs-only SKU, checked against `skuFor` at module load — so there is nothing to count. Central keeps its own fetch: it has no backend, no catalogue and no `billing_counts`.

## Addendum 2026-12-21: the audit refuses; which guard is the guarantee (task-1796948357-bkoda6)

**Census.** From 2026-12-11 to 2026-12-21 the report-only audit filed four `egress-undeclared-host` (equin.ai, agent-browser, lh3.googleusercontent.com, gleitz.github.io) and two `egress-bypass` (Places request.ts, photo.ts); each was fixed by a declaration or by moving the call onto its client (photo.ts's row is still open but its code sends through `client.send` since the Places addendum). Nothing new was filed after the asset-mirror declaration landed.

**The audit refuses.** `createAuditedFetch` now throws `EgressRefusedError` from `fetch` — nothing sent — for a call to a host no service declares and for a paid (or client-counted) service's host reached around its client. The census report is still filed (once per host × caller per process), so a refusal is never silent. The error carries no network `code`, so `unreachableCodeOf` reads it as a bug, never as the machine being offline. A raw call to a *free* declared host is still let through (its refusals recorded): moving those callers (google-apis, notion, cloudflare, discord, the dependency updaters, hooktheory, youtube, tweakcn, …) onto their clients and refusing them too is a follow-up, as is the rest of the original phase 3 list (below). Since an undeclared call is never sent now, `billing-refused` is filed only for declared services; the host-only arm of its subject is gone (old rows still render).

**The guarantee is the audit; the static check is the convenience.** Phase 2's review found `billing:no-undeclared-host` lets hosts through (a `consoleUrl` host counts as declared, exemptions cover whole files, asset-mirror remotes and run-time URLs are invisible to it). Rather than tighten both, the audit is THE guarantee — it sees every desktop-backend call whatever spelled the URL — and the check stays a permissive early warning that names a literal host before it ships; its comment and hint say so and say it is not tightened. Known gap: central's own process is outside the audit (no catalogue there), so for central the check is the only guard.

**Not done here, and why:**
- *`clockParam.cycle`.* No meter needs an anchored cycle yet: no counted or live meter runs on a cycle. Added when the first one does.
- *Forecasts at reset.* Already there: counted and live quotas carry `forecastAtReset` (`paceAtReset`), drawn as the page's pace line; it deliberately never sets the level (phase 2).
- *Cloud spend from BigQuery + Maps reconciliation.* Needs the user to turn on the Cloud Billing export to BigQuery for billing account "equin" and grant a BigQuery read scope; filed as its own task.
- *Maps JS load counting.* Needs a counted meter on a browser service (today a browser service declares none) and a batched write from the two page loaders; filed as its own task.
- *GitHub reader against real data.* `gh` still lacks the `user` scope (decision D2 of the supervisor task is open); filed to run once it is granted.

## Addendum 2026-12-21: the census of raw calls to free hosts (task-1797819360-akxy2z)

Step 1 of the 2026-12-11 list needed a census the audit did not take: its `free` verdict filed nothing. It now files `egress-raw` (warning, fingerprint host × caller, once per host × caller per process) for a raw call to a free declared host — the call is still sent and its refusals still recorded. Same order as phase 3: report first, refuse once the census is clean.

Grep census at the same date (services whose handle's `fetch` no code calls): hooktheory, youtube, cloudflare, cloudflare-dns, litellm-prices, notion, npm-registry, github-api, google-apis (partly: Drive backup, identity / revoke), crates-io, pypi, openverse, dmda, salsanueva, coworkmeet, ultimate-guitar, tweakcn, db-ip, discord. The asset-mirror services (gm-soundfont, splendid-grand-piano, emojibase-cdn, website-media-release) and connectivity-check, gmail, resend, deployed-sites already send through their clients. The moves are filed as child tasks of task-1797819360-akxy2z; the refusal (`free` joins `egressRefuses`) comes once `egress-raw` has filed nothing new for a while after they land.

## Addendum 2026-12-30: a URL from content is its own kind of call (task-1798650556-407r8g)

**The report.** report-1798650502-7a3p77 named safe-fetch calling lh3.googleusercontent.com. The caller was Mail's image proxy (`mail/reader` `machine/internal/image.ts`): the thread opened one second later holds the only such image among the threads opened then, and no BIMI logo was read at that time. A legitimate call. Main's cached mails load images from github.com (313 threads), `lh3` / `ci3.googleusercontent.com` (55 / 29) and Discord (`cdn.discordapp.com`, 8), so refusing raw calls to free hosts would have broken them.

**The verdict.** safeFetch marks each request (a WeakMap on the init it hands `fetch`: no other code can set it); the audit judges a marked call to a free declared host as `content`: sent, unreported, to stay allowed once `free` is refused. To a paid or metered host it stays refused, now as an `SsrfError` so its callers show a blocked URL instead of failing. Reports name safeFetch's caller, from the stack taken on entry.

**No way around a client.** safeFetch sends no header but `accept`, `user-agent` and `content-type` (type error, or a throw); `billing:no-content-fetch-to-service` refuses a declared service's literal host in a plugin that calls safeFetch or browserFetch. What still passes: a free service that needs no header (none, or a key in the query or body), its host built at run time or imported from another plugin; and the main page browserFetch renders, which Chromium loads itself.

**For the refusal (task-1797819809-tul4aq).** Add `free` to `egressRefuses`, not `content`.

## Addendum 2026-12-30: no manual meters (task-1798652233-i3qorc)

**The decision.** The four manual meters (Google AI Pro, Developer Program Cloud credit, Claude Max, Anthropic Console credits) could only be filled by typing, and the user never wants to. They are gone, and so is the mechanism, since nothing else used it: the `manual` source, `manual()`, custom items (hand-typed meters added on the page), their three endpoints and dialogs, the `billing.unconfirmed` job and its `billing-unconfirmed` report, `billing_manual_entries` and `billing_custom_meters` (both empty on main), and `integrations/google-billing`, which declared nothing else. `METER_SOURCES` is `counted | live`: a hand-typed meter has no spelling.

**What stayed.** "I don't use this" on a live meter is a mark, not a value. It shared the manual table and now has its own, `billing_not_held` (a data migration moves existing marks). A live reading two intervals old still asks for a look; its status is now `stale`, "Out of date", instead of "Needs confirming". The `plan` kind stays in the model with no meter declared, so the page draws no Subscriptions view, and its Subscriptions / month card only when a meter reads a plan: a "None" there would deny plans equin merely cannot read.
