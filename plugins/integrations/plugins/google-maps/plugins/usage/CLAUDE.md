# google-maps/usage

How many Places calls this month, per SKU — so a caller can stay inside
Google's free monthly allowance. Google's API does not report what is left of
it (Cloud Billing does, hours late, with credentials this app does not hold);
with one instance per user this app is the key's only caller, so it counts its
own calls.

- **`google-maps-places`** — the Places API as a billing external service
  ([`integrations/billing`](../../../billing/CLAUDE.md)), and its only
  client. Each billed SKU is a counted quota (its meter id
  `google-maps-places.<sku>`, counted in `billing_counts` per Pacific-time
  month): its limit is Google's free monthly allowance, `allow-overage`
  (`overage-budget` for the two below) — past it a call is billed, not
  refused, and the first billed call files `billing-overage`. A SKU callers step down from warns (`billing-quota`,
  the page's `warn` level) at its step-down line (its `warnAt`), so the
  warning means "callers stepped down" and agrees with the readout; one
  nothing steps down from warns at the default 80%.
  Google's IDs-only SKUs (`FREE_PLACES_SKUS`) are free and uncapped: they are
  the service's `freeCalls`, sent and never counted.
- **`sendPlacesRequest(request, sku)`** — the `send` every server-side
  `PlacesClient` carries (`google-maps`' `getPlacesClient`): it charges the
  SKU's meter before the request is sent (the count errs high — a margin —
  never low — a bill), or sends an IDs-only call as a free call. The Mapstr
  CLI import goes through the same client (it boots the backend in exec
  mode).
- **The overage budget** (`mapsBudgetConfig`, Settings → Config, default €5 a
  month; the user's decision dec-1797267485-a45vv7). Autocomplete and Place
  Details Pro have nothing cheaper to step down to, so past the allowance
  their calls are billed until their estimated cost, together, reaches it;
  then `sendPlacesRequest` throws `PlacesLimitReachedError` (nothing sent)
  until the Pacific month resets. 0 stops them at the allowance. Every caller
  with a user in front says so, with the day it resets: the Places search
  (`limit-reached` answer), saving a place (a toast), the page place block
  (the `limit-reached` refusal); the monthly refresh stops and fails its run.
  The prices are Google's own euro list prices (`overagePerThousand`,
  cloud.google.com/skus?currency=EUR, read 2026-12-30), never converted here.
  Google re-derives them from dollars each month, so the count is an estimate:
  re-read them with the allowances. The count is this database's: main and
  each worktree count (and cap) their own calls with the one key, a worktree
  starting from the counts it was forked with. The `overage` meter shows it on the
  billing page.
- **`MapsBudget`** — `{ withinBudget(sku), resetsAt }`, read live in the
  browser (`useMapsBudget`) or once on the server (`mapsBudgetNow`):
  within budget while the month's count is below the SKU's `stepDownAt`.
  Asked about a SKU with no step-down line, it throws.
- **`PLACES_SKU_BUDGETS`** — every billed SKU's label, what calls it,
  Google's free `allowance` and `stepDownAt`: the allowance minus a margin
  (calls made with the key outside the app) for the five SKUs a ladder or
  guard steps down from (Text Search Enterprise and Pro, Place Details
  Enterprise and Enterprise + Atmosphere, Place Photo), `null` for the rest
  (Autocomplete is the search's floor; saving a place and the monthly
  refresh never step down). Declared, not configured: the meter's warn line
  and the callers' step-down are this ONE value, so they cannot disagree
  (task-1797265786-8dry9f — until then the budgets were the
  `google-maps-usage` config, never changed from its defaults, while the
  meter warned at 80% of the allowance, below them). A `Record` over every
  billed SKU, so a SKU added to places-api is a type error here until it is
  declared (or declared free). The ladders' tests ask `withinBudget` for
  every SKU they name, so a ladder step with no line fails there.
- **`budgetRung(ladder, floor, withinBudget)`** — a downgrade ladder as data:
  the first `{ rung, sku }` step still within budget, else the free floor.
  Readers: the Places search (`places-core`'s `searchRung`: Text Search
  Enterprise → Pro → autocomplete names) and the place card's rich details
  (`place-details`' `detailsTier`: Enterprise + Atmosphere → Enterprise →
  photos only, each step's SKU derived from its mask). The place photo routes
  refuse once Place Photo is spent.

## The readout

Settings → Accounts → Google Maps → **Usage this month** (an `Auth.Integration`
row; its badge: within budget / near the free allowance / N stepped down /
N billed / N stopped by the overage budget): a DataView (`google-maps.usage`) of every billed SKU's calls
against its step-down line (else its allowance), live, with the month's
reset. Its states are the meter's lines: stepped down from `stepDownAt`, near
from 80% of the allowance for a SKU with none, billed past the allowance
(the overage — the billing page reads `limit` already at the allowance).

A daily quota cap on the Places API in the Google Cloud console is still the
hard stop if this count is ever wrong.

## On the billing page

Debug → Subscriptions & quotas lists each billed SKU's calls against Google's
free allowance (the service's counted quotas), warning at each step-down
line. Before 2026-12-14 the
counts lived in this plugin's `google_maps_usage` table, read by a billing
adapter against the budgets; a data migration moved them into
`billing_counts` (IDs-only rows dropped: those calls are no longer counted)
and the table was dropped (report-1797263305-3tk3im: the egress audit saw
Places called around its service's client).

<!-- AUTOGENERATED:BEGIN — do not edit; regenerated by `./equin build` -->

## Plugin reference

- Description: Reads this month's live Places counts against each SKU's declared step-down line (useMapsBudget). Contributes the Google Maps 'Usage this month' row of Settings → Accounts: every billed Places SKU's calls against its step-down line and Google's free allowance, live, with the month's reset. Registers the monthly overage budget setting (Settings → Config). Declares the Places API as the billing external service google-maps-places — one counted quota per billed SKU (its calls this Pacific-time month against Google's free allowance, allow-overage, warning at the SKU's declared step-down line) and Google's IDs-only SKUs as free calls — and owns its only client: sendPlacesRequest(request, sku), the send every server-side PlacesClient carries, charges the SKU's meter in billing_counts before the call is sent (or sends an IDs-only call as a free call). Autocomplete and Place Details Pro, with nothing cheaper to step down to, are billed past the allowance up to a monthly overage budget the user sets (google-maps-budget config, shared, at Google's euro list prices, counted on the overage meter), then refused unsent with a PlacesLimitReachedError. Serves this month's counts live (google-maps.usage, read from billing_counts), which a caller holds against each SKU's declared step-down line (PLACES_SKU_BUDGETS: Google's free allowance minus a margin — the same count its meter warns at) to step down to a cheaper call before it is billed; mapsBudgetNow is the same check read on the server (for a caller with no live value, an agent's tool).
- Web:
  - Contributes:
    - `ConfigV2.WebRegister` "google-maps-budget"
    - `Auth.Integration` "Usage this month"
  - Uses:
    - `auth.Auth`
    - `config_v2.ConfigV2`
    - `config_v2.useConfigResult`
    - `fields/date/format.useDateFormatter`
    - `network/live.useClockParam`
    - `network/live.useLive`
    - `network/live/live-state.combineResources`
    - `network/live/live-state.foldResource`
    - `network/live/live-state.mapResource`
    - `network/live/live-state.ResourceResult`
    - `primitives/css/badge.Badge`
    - `primitives/css/meter.Meter`
    - `primitives/css/spacing.Stack`
    - `primitives/css/text.Text`
    - `primitives/data-view.DataView`
    - `primitives/data-view.defineDataView`
    - `primitives/data-view.FieldDef`
  - Exports (values): `useMapsBudget`
- Server:
  - Contributes:
    - `resource.declare` "google-maps.usage"
    - `external-services` "google-maps-places"
    - `billing-adapters` "google-maps-places"
    - `ConfigV2.Register` "google-maps-budget"
  - Uses:
    - `config_v2.ConfigV2`
    - `config_v2.getConfig`
    - `config_v2.watchConfig`
    - `database.db`
    - `integrations/billing._billingCounts`
    - `integrations/billing.BillingAdapter`
    - `integrations/billing.defineBillingAdapter`
    - `integrations/billing.defineExternalService`
    - `integrations/billing.ExternalService`
    - `network/live.serveValue`
  - Exports (values):
    - `mapsBudgetFor`
    - `mapsBudgetNow`
    - `mapsBudgetReads`
    - `sendPlacesRequest`
  - Resources: `google-maps.usage` (push, whole: one entry per Places SKU called this month — the closed PLACES_SKUS set)
- Core:
  - Uses:
    - `config_v2.defineConfig`
    - `fields/float/config.floatField`
    - `integrations/billing.money`
    - `integrations/billing.Money`
    - `integrations/billing.overageCost`
    - `network/live.clockParam`
    - `network/live.liveValue`
    - `packages/list-bound.wholeRecord`
    - `packages/wall-clock.wallClockToInstant`
    - `packages/wall-clock.zoneWallClock`
  - Exports (types):
    - `BilledPlacesSku`
    - `BillingMonth`
    - `BudgetStep`
    - `FreePlacesSku`
    - `MapsBudget`
    - `MapsMonthUsage`
    - `PlacesSkuBudget`
  - Exports (values):
    - `billingMonth`
    - `billingMonthOf`
    - `budgetRung`
    - `DEFAULT_OVERAGE_BUDGET_EUR`
    - `FREE_PLACES_SKUS`
    - `isFreePlacesSku`
    - `MAPS_BILLING_MONTH`
    - `mapsBudgetConfig`
    - `mapsMonthUsage`
    - `MapsMonthUsageSchema`
    - `monthCalls`
    - `overageBudgetOf`
    - `overageStopped`
    - `PLACES_SKU_BUDGETS`
    - `withinBudget`
- Cross-plugin:
  - Imported by:
    - `apps/places/ask`
    - `apps/places/place-details`
    - `apps/places/places-core`
    - `apps/places/places-map`
    - `integrations/google-maps`

<!-- AUTOGENERATED:END -->
