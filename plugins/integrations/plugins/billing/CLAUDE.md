# billing

What the third-party services equin calls cost, in one generic model.
Design: [`research/2026-12-10-integrations-billing-meters.md`](../../../../research/2026-12-10-integrations-billing-meters.md).
Phase 1a: the model, the catalogue, the metered client, counted quotas and
their reports, with Resend as the first service. Phase 1b: manual meters, the
manual-entry and custom-item endpoints, and the Debug page
([`debug/billing`](../../../debug/plugins/billing/CLAUDE.md)). Phase 1c:
adapter meters (Maps' per-SKU quotas, Claude Code's spend), services with no
client, the provider plugins' manual meters (`integrations/google-billing`,
`integrations/anthropic-billing`), "not held" and unconfirmed manual values.
Phase 2: live meters and their readers, the refresh jobs, the host check, the
report-only egress audit, and a required `externalService` on every auth
provider. Then (task-1796995178-xarryw): cost and limits asked apart, rate
meters on a shared sliding window, and `billing-refused` for every provider
refusal — recorded by the client, or by the egress audit for a call made
around every client (task-1796996644-umlt1i). Then (report-1797263305-3tk3im):
Places onto its service's client — per-SKU counted quotas in
`billing_counts`, IDs-only calls as declared `freeCalls`. Phase 3
(task-1796948357-bkoda6): the egress audit refuses an undeclared host and a
paid host reached around its client. Then (task-1797819360-akxy2z): the
`egress-raw` census of raw calls to free declared hosts. Still to do:
`drawsFrom`, moving every raw caller of a free declared host onto its client
and refusing those too, Cloud spend from BigQuery, Maps JS load counting.

## The model (`core`)

- **Meters** have a kind (`plan`, `balance`, `quota`, `spend`), a source
  (`counted`, `live`, `manual`) and a `label` (what the page calls them).
  Declarable so far:
  - counted quotas the metered client counts, `quota({ label, unit, limit,
    period, onLimit, warnAt? })` (`by: "client"`) with `onLimit` required.
    `warnAt: { units, why }` (below the limit) is the line the quota's owner
    acts at — Places' step-down — so the warning sits where the action does
    and its report says what it means; without it a quota warns at ⌈80%⌉
    (`quotaWarnLine`, the one reading of it);
  - adapter meters, counted in the owner's own ledger and read by its
    adapter (`by: "adapter"`): `adaptedSpend({ label, period, ledger,
    billed })`, where
    `billed: false` is spend a plan already pays for (left out of
    pay-as-you-go). An adapter quota (`by: "adapter"`, the count and limit
    from the owner's ledger) is in the model, its constructor internal: no
    owner declares one since Maps moved onto its client;
  - manual meters, `manual({ kind, label, why, confirmEveryDays? })`;
  - rate meters, `rate({ label, unit, limit, windowSeconds, per })` (kind
    `quota`, `by: "window"`): a provider's short-window limit (Gmail's 6,000
    units per user per minute). The service's own pacer admits calls under
    it over the shared sliding window (`createRateWindow`, core) and tells
    the meter each window's units (`service.rate("<meter>").observe(n)`) —
    after each admitted charge, and, when a call has to wait for a full
    window, the units it asked of it (its own included), so a minute that
    made calls wait reads past the limit; what is kept is each UTC day's
    busiest window, in `billing_counts` (its count is that peak —
    `greatest`, never a sum — written when the day has a peak the table
    lacks, one write in flight, a failed write retried at the next
    observation). Its level is `warn` once calls waited (the peak reached
    the limit) — for the rest of the UTC day, acknowledgeable on the health
    row — and never `limit`: the window slides, nothing is spent;
  - live meters, `live({ kind, label, everyMinutes, cadence })` — a reader
    asks the provider (below). A live balance also declares `lowBelow` (the
    floor it warns at) and a live spend its `period` (what it adds up over):
    a live value moves with no one watching, so each kind carries its edge.
  A plan reading says how often it bills (`per: month | year`) and may carry
  a usage limit (`extra`, Claude Max's weekly limit). A quota whose limit is
  0 is switched off: it has no edge.
- A balance's `total` may be `null`: a balance topped up at will whose
  provider tells only what is left (Runware). A live balance's edge is then
  its declared floor: `warn` at or below `lowBelow`, `limit` at nothing left
  (with a total, the worse of that and its spent share). A manual balance
  with no total has no edge — it only changes when the user types it.
- **Money** is integer micros in one currency (`EUR` / `USD`), never converted.
- **Period** is `month(zone)`, `day(zone)` or none; `periodKey(period, now)`
  names the period a count is stored under, `periodResetsAt` when it ends.
- **Readings** are one zod union per kind; a read that fails is a
  `ReadResult` failure, never a zero.
- **`pressure` / `meterLevel(decl, reading)` / `quotaCrossings`** are pure
  and shared: the server's reports and the page's tones read the same
  thresholds (warn at 80% used — a client quota's declared `warnAt`
  instead — or a live balance at its floor).
  `meterLevel` takes the declaration — the floor is the meter's. A quota's
  `forecastAtReset` never sets its level: bursty use put a straight line past
  the cap at 38% used, so it is the page's pace line only.

## The guarantee (`server`)

`defineExternalService({ id, provider, account, hosts, consoleUrl, cost,
limits })` returns the service's only client. Both answers are required, no
default, and asked apart — "costs nothing" and "nothing limits it" are
different facts, so `free` can never stand in for `unlimited`:

- `cost`: `{ meters }` — money (`plan`, `balance`, `spend` meters) — or
  `{ uncounted: "<what it costs and where the bill shows>" }` (billed, and
  no meter counts it yet: Places past its free caps) or `{ free: "<why>" }`.
- `limits`: `{ meters }` — caps (`quota` meters: client-counted, rate,
  adapter or live quotas) — or `{ uncounted: "<the limit, and why no meter
  keeps it>" }` (the provider limits it; its callers do not go through the
  client, or equin's use never comes near) or `{ none: "<why>" }`.
- A meter on the wrong side (a quota as a cost, a plan as a limit) is a type
  error and a throw; so is one key on both sides, an empty set, an empty why.
- The entry carries both answers (meter keys, or the why) and `meters`, every
  meter by key — what every reader of the catalogue iterates.
- Every client (free ones too) files `billing-refused` when its provider
  refuses a call for rate or quota (below); `refused(request, { status,
  detail })` records one answered inside a 200 (a batch part).
- A service whose limits have client-counted quotas charges them on every
  call; every other service's `fetch(request)` takes no charge.
- Such a service's `fetch(request, { charge })` takes a non-empty `charge`
  typed against its counted meters: a counted call with no meter has no
  spelling (Resend costs nothing, and still charges its quotas).
- A call the provider neither bills nor caps has a declared spelling of
  its own: the service lists `freeCalls: { "<kind>": "<why it costs
  nothing>" }` (only on a service whose client counts its calls; a kind may
  not be a meter key), and such a call is `fetch(request, { free: "<kind>"
  })` — typed against the declared kinds, sent, never counted. Today:
  Places' IDs-only SKUs (`google-maps/usage`).
- It counts BEFORE sending (counts err high, never low): one transaction,
  one atomic upsert per charged meter and period (`billing_counts`). A
  `block` quota's upsert adds nothing when the sum would pass its limit, and
  the call answers `{ ok: false, refused: "quota", meter, resetsAt }` — nothing
  sent, no charge counted. `allow-overage` always counts. Charges are
  counted in meter-id order, so two call sites charging the same meters in
  different orders cannot deadlock.
- A paid service whose meters are all read some other way (live, adapter)
  has a client with no charge: `fetch(request): Promise<Response>` — the
  provider bills the call and the meter reads it back.
- `hosts` are host names, or `*.domain` for any subdomain (a provider's
  per-object hosts). Hosts no build can name — the user's own, typed at run
  time (their deployed sites' domains) — are `hosts: { runtime: "<which, in
  words>", allows(host) }`: the catalogue carries the words
  (`runtimeHosts`, `hosts` empty) and the client asks `allows` before every
  call, so it still refuses any other host. Today: `deployed-sites`
  (`apps/deploy/box-link/link`, the public-path probe).
- Every client sends inside its service's egress scope, so the egress audit
  tells a call through it from one around it.
- A call sent that never reached the host (the name did not resolve,
  nothing answered, no route: the machine offline) throws
  `ServiceUnreachable` — an `UnreachableError` (`packages/unreachable`)
  with `service`, `host`, `code` and `at`, fetch's own error its `cause` —
  so a caller tells "could not get there" from a bug or the provider's
  answer. Every other fetch failure (a reset, a deadline, a bug) is thrown
  as fetch threw it. A call the client refused before sending is
  `CallNotSentError`.
- `watchServiceCalls(listener)` tells a listener how every call through
  every client in the process ended: `reached` (any answer, an error status
  included) or `unreachable` (the `ServiceUnreachable` it threw); any other
  failure says nothing about the way there and is not told. The listener
  runs synchronously inside the call and must only note it (it starts its
  own work, never awaits). Today: `infra/health/internet`'s outage monitor.
- A request to a host the service does not declare throws; so does a call
  from a service no plugin lists in the catalogue, and a call in a process
  that installed no list entries (the check never skips).
- Service and meter ids are `[a-z0-9-]+` (they are spelled into
  `<service>.<meter>@<period>`); a period's zone is checked when declared.
- The owning plugin lists `ExternalService(handle)` in its server
  contributions: a data list, read whole on every host.
- A headless suite sending through a real client (a stubbed global `fetch`
  behind it) installs the catalogue that client checks with
  `installServiceCatalogue([service])` (`server/testing`), undone after.

## Services with no client

`declareExternalService({ id, provider, account, transport, consoleUrl,
cost, limits })` declares a service equin pays for but never calls over HTTP:
`transport: "subprocess"` (the Claude CLI) or `"none"` (a plan, a credit). It
has no `fetch` and no hosts, and refuses a client-counted or rate meter (a
type error and a throw): nothing calls through it to count them. Every entry carries its `transport` (`http` for
`defineExternalService`).

Both live in `core` (re-exported by the server barrel), with the entry
builder they share (`serviceEntryOf`): an entry is plain data, so a
host-only declaration with no server half builds one too.

`declareDownloadService({ id, provider, account, hosts, consoleUrl, cost,
limits })` (core) declares a service equin downloads pinned files from with
its dependency installer's curl (`transport: "download"`, `infra/deps`'
`download({ service, files })`): no client, no meters (cost and limits in
words), exact `hosts` — where its downloads start — each a literal type
every download URL under it is typed against. Branded: only this function
makes one. Neither the egress audit nor `billing:no-undeclared-host` counts
its hosts as callable: only the installer's curl reaches them, so a backend
`fetch` to one is undeclared. Listed like any other service.

`declareBrowserService({ id, provider, account, hosts, consoleUrl, cost,
limits })` (core) declares a service only a page's code loads from
(`transport: "browser"`): the Maps JavaScript API (`google-maps-js`,
map/google), Google Fonts (`google-fonts`,
ui/tokens/font-family/google-fonts), unpkg (`unpkg`, prototypes/canvas). No
client, no meters (cost and limits in words), exact `hosts`, branded. Like a
download service's, its hosts are not callable from the backend (egress
audit, `billing:no-undeclared-host`). The page's plugin names it — or an
http service's `externalServiceSpec`, `PageService` — in
`framework/browser-server`'s `ExternalHosts.Declare({ service, reason })`,
and a browser host's allowed hosts are read from those entries and this
catalogue at build time (a service not listed fails the build). Listed like
any other service.

`externalServiceSpec({ id, provider, account, hosts, consoleUrl, cost,
limits, freeCalls? })` (core) is an http service's spec as plain data,
checked as the client would check it, frozen and branded (only this
function makes one; a spread copy keeps a type brand, so
`isExternalServiceSpec(spec)` tells the real ones at run time), for a service whose hosts a runtime that cannot import its client must
name too. The owner keeps it where both halves import it (its `shared/`),
the server builds the client from it (`defineExternalService(spec)`: the
same id and hosts by construction), and the other half types URLs against
it — `ServiceUrl<HostsOf<typeof spec>>` (`https://<host>/<path>`, the type
download URLs use too) plus `hostMatches(hosts, host)` at run time. Used by
the oauth2 auth providers: the descriptor's `oauth.service` is the spec of
the service its flow calls, its `authorizeUrl` / `tokenUrl` are typed against
its hosts and its `externalService` must be its id (tsc, and asserted by
`defineAuthProvider`, which also refuses a copied spec, a port and http;
central's registry refuses a descriptor `defineAuthProvider` did not make;
auth/plugins/google, auth/plugins/notion). The signed-in identity is data
too (`oauth.identity`: a URL on the same hosts, headers and a parser —
central makes the call), so no descriptor holds a callback that fetches.

`catalogueEntries(text)` / `LIST_ENTRIES_FILE` (core) read the catalogue
from the build's list entries, for checks that run with no server
(`billing:no-undeclared-host`, `download:services-listed`).

## Adapters

`BillingAdapter(defineBillingAdapter(service, { reads, watch?, read }))`, from
the plugin owning the ledger: `read` answers EVERY adapter meter of the
service (typed against its adapter meter ids) as an `AdaptedState` — a quota's
`{ periodKey, used, limit, at }` or a spend's `{ periodKey, amount, at }` —
each checked against its meter's kind. `reads` (tables or views) join
`billing.meters`' declared reads, so every write to the ledger recomputes it;
`watch` notifies it on a change no table carries (a config its limits come
from). An adapter meter no adapter reads makes `loadMeters` throw. Today:
`conversations/usage` (`claude-code.api-spend`, this UTC month over every
account, not billed) and image generation's requests. Adapters do not file
quota reports: their owners step down themselves. (Maps' per-SKU quotas were
an adapter over their own ledger until 2026-12-14; they are client-counted
quotas of `google-maps-places` now.)

## Live meters

`BillingReader(defineBillingReader(service, "<meter>", read))`, from the
plugin holding the credential (server or machine barrel): `read({ now,
signal })` answers a `ReaderResult` — a reading of the meter's kind (another
kind throws), or `no-credential` / `refused` / `unparseable` with a `detail`
that tells the user what to do. Never a zero for a failure. A reader that
throws an `UnreachableError` (a service client's `ServiceUnreachable`, or
one the reader classified itself and told the internet monitor about with
`noteUnreachable` — `gh` for GitHub) is stored as the `unreachable` failure
with its `dial` (the stored `ReadResult` is the reader's union plus that
arm): a reader never writes it itself. It files no report; the meter reads
`read-failed` carrying `dial`, and the Billing health row is caused by the
internet when every meter needing a look is one. Such a meter is due again
at the next hourly beat (`dueMeters`), not a cadence later.

- `billing.refresh` (hourly cron, singleton): queues one `billing.read-meter`
  per live meter that is due (never read, or read `everyMinutes` ago, with 5
  minutes of slack for the beat). No change signal upstream: providers have
  no usage webhooks. A due meter with no reader on this host fails the job,
  naming it.
- `billing.read-meter` (dedup per meter): reads within a 60 s bound (a
  third party's), stores the result in `billing_readings` (per UTC day, the
  newest read and the newest read that gave a reading — a failure never
  erases the day's good reading — for a year), and files
  `billing-read-failed` (fingerprint meter × reason; `no-credential` only
  for a meter that read before — a lost credential; one never set up is a
  state, not a failure) or `billing-level` (warn / limit, fingerprint meter ×
  edge × level, where the edge is the reset, renewal or expiry it is tied to,
  or a spend's declared period at the read's clock — next month's crossing is
  a new report). A balance that never expires files on the crossing only
  (its previous reading was at a lower level), its edge the UTC day it
  crossed: a top-up then a new dip is a new report. A read queued before the
  user marked its meter unused does nothing. A balance reading in another
  currency than its floor throws in the reader, before it is stored.
- `POST /api/billing/refresh` (Refresh now): queues one read; 400 for a meter
  that is not live, 409 when it is marked not used or its reader is not
  running on this host.
- `POST /api/billing/live-held` (`{ meter, held }`): "I don't use this" on a
  live meter writes the same `{ kind: "not-held" }` entry a manual meter's "I
  don't have this" does (`billing_manual_entries`); `held: true` deletes the
  live meter's entries (it has no other) and queues a read in the same
  transaction. Not held: never read (`dueMeters` skips it), status `off`.
- State: `not-read-yet` (status `pending`), a reading, `not-set-up` — the
  newest read had no credential and none ever read (no key, `gh` signed
  out): status `not-set-up`, not attention, its `detail` the setup step —
  `not-held`, or `read-failed` (refused / unparseable, or a credential lost
  after reading) with the last reading kept as old (status `failed`,
  attention). A read that
  throws (a 5xx, a timeout, central offline — transient, the job retries)
  stores nothing, so a reading older than `LIVE_STALE_CADENCES` (2) of its
  `everyMinutes` reads unconfirmed, never as current.
- `billing.refresh` is a schedule, so it runs on main only (the jobs
  default); a worktree reads a live meter only when asked (Refresh now).
- Readers today: Runware's balance (media/image-gen runware), the Anthropic
  Admin API's cost report (integrations/anthropic-billing), GitHub's billing
  usage through `gh` (integrations/github-billing).

## The egress guards

- **Which one is the guarantee.** The egress audit (below) is: it judges
  every call at run time, whatever spelled the URL, and refuses what is not
  accounted for. The static check is a convenience that names a literal host
  before it ships; it stays permissive on purpose (consoleUrl hosts count,
  exemptions cover whole files) and is not tightened. Central's own process
  is outside the audit: there the check is the only guard.
- **Check `billing:no-undeclared-host`** (rung 3, the convenience): every
  `http(s)://` host a `server/`, `machine/` or `central/` module names
  (comments masked, tests and generated files skipped) is a declared host of
  a catalogue service, or a service's `consoleUrl` host. A link shown to the
  user is exempted by the plugin naming it (`exempt/index.ts`). It reads the
  catalogue from the build's list entries. Compensates for: global fetch is
  reachable from every module.
- **Check `billing:no-content-fetch-to-service`** (rung 3): a plugin that calls
  `safeFetch` or `browserFetch` names no host of a declared service in its
  `server/`, `machine/`, `core/` or `shared/` code, so it cannot pass a
  service's URL off as content (below). A file naming one for another reason
  (its client's own request, an OAuth scope) is exempted by its plugin.
  Compensates for: safeFetch takes any URL, and who chose it is not in the value.
- **Check `billing:auth-provider-service`**: every auth descriptor's
  `externalService` id names a catalogue service (central cannot import the
  server catalogue, so the id is a string). An oauth2 provider's URLs are
  held to its service's hosts by the types instead (`oauth.service`, an
  `externalServiceSpec`, above).
- **Egress audit** (`machine/`, the guarantee; reported only from
  2026-12-11 to 2026-12-21, user decision 2026-12-10, and refuses since its
  census was clean): at boot it wraps the backend's `fetch` and judges each call
  (`judgeEgress`; a fetch over a Unix socket, Bun's `unix` option, is never
  judged — its host is a label): local hosts, single-label names (a hosts-file or container
  name, never public DNS) and IP literals (safeFetch's pinned dials of
  user-given URLs) are internal; a call inside a runtime-hosts client's scope
  is through its client (the client asked `allows`); a call to a host no
  service declares is **refused** (`EgressRefusedError` thrown from `fetch`,
  nothing sent) and files `egress-undeclared-host`; a call to the host of a
  service with something to count (a cost that is not `free`, or a limit
  equin counts — by its client, its pacer or an owner's ledger) outside its
  client's scope is **refused** the same way and files `egress-bypass`. The
  report once per host × caller module per process (fingerprint host ×
  caller), the refusal every time. The error has no network `code`, so no
  caller reads it as the machine being offline. A raw call to a free
  declared host is let through, files `egress-raw` (report only, once per
  host × caller per process, fingerprint host × caller: the census, since
  2026-12-21) and has its provider refusal recorded (`billing-refused`,
  above). Moving those callers onto their clients, then refusing them too
  once the census is clean, is task-1797819360-akxy2z — the same
  report-first order as phase 3.
  Not covered: `node:http(s)` used directly, subprocesses, central's own
  process (auth key checks), a `fetch` a module captured before the audit
  installed itself (`onReadyBlocking`) or called from an earlier boot hook,
  and every IP-literal host — public ones included, so safeFetch's dials of
  user-given URLs are invisible to it. Except: a dial pinned to an IP whose
  `Host` header names a declared service's host is judged by that host
  (`logicalHost`), so a declared service reached through safeFetch is judged
  like any raw call — except as content, next. A redirect `fetch` follows is
  not judged again: only the first URL is (safeFetch follows its own, each
  hop judged).
- **Content** (`{ kind: "content" }`, task-1798650556-407r8g). safeFetch is for
  URLs that content chose, and content sits on declared hosts too: mails load
  images from github.com, `*.googleusercontent.com` and Discord. safeFetch
  marks each request it sends (`contentFetchOf(init)`, a mark only it can
  make), and the audit answers by the host's service:
  - *free*: sent, nothing filed (not even a rate refusal: it is about whoever
    hosts that content), and never to be refused.
  - *paid or metered*, a browser-only service included (Google Maps):
    **refused**, with one `egress-bypass` per service and caller. It is thrown as
    `SsrfError`, which every safeFetch caller already answers as a blocked URL
    (a broken-image box in a mail). Known cost: an image or page on a host a
    paid service declares does not load (Runware's own mail, `*.runware.ai`; a
    Google static map in a mail). A page `browserFetch` renders still loads a
    browser-only service for itself (a venue's map, on the venue's key).
  - *undeclared*: judged by its IP, internal, as before.

  A report about such a call names safeFetch's (or browserFetch's) caller: the
  mark carries the stack taken on entry, before the DNS lookup drops it.
  (A function that only returns `safeFetch(…)` is a tail call, which Bun drops
  from the stack: its own caller is named.) A service's own URL never goes
  through safeFetch: it sends no credential header, and the check above names
  a literal host. Not covered: the main page `browserFetch` renders, which
  Chromium loads itself (its cross-host subresources go through safeFetch).

## Manual meters and custom items

- A manual meter's reading is the newest entry the user typed
  (`billing_manual_entries`, append-only), through
  `POST /api/billing/manual-entries` — refused for a meter that is not
  manual, or a reading of another kind. Nothing typed yet reads
  `never-entered` (status `missing`), never a zero — and not attention:
  typing a value is optional (the user may never enter a plan's price). The user may type
  `{ kind: "not-held" }` instead — they have none of it (a fork with no AI
  Pro plan) — which reads `not-held` (status `off`): out of every total, never
  attention.
- **Unconfirmed.** A typed value lapses at `unconfirmedAt(decl, reading,
  enteredAt)`: the first of its plan's `renewsAt`, the reset of a limit it
  carries (a plan's `extra.resetsAt`, a quota's `resetsAt`), its credit's
  `expiresAt` and `confirmEveryDays` after it was typed. Past that,
  `meterState` carries `unconfirmedSince` (status `unconfirmed`, attention,
  whatever level the stale value read) — computed at the reader's clock. The
  write that types it enqueues `billing.unconfirmed` at that instant, in the
  same transaction (no sweep); the job files `billing-unconfirmed` unless a
  newer value was typed since. A date already passed is refused at the
  write: every date typed is the next one.
  Known gaps: the job is scheduled only when a value is typed, so changing a
  declared meter's `confirmEveryDays` does not reschedule existing entries
  (the page still shows the lapse); and typing a new value does not close an
  open `billing-unconfirmed` report (the reports engine has no close API).
- **Custom items** are manual meters no plugin declares, added on the page:
  `billing_custom_meters`, id `custom.<slug>`, service `custom` (reserved: no
  declared service may take it). `POST /api/billing/custom-items` adds one with
  its first entry; `DELETE /api/billing/custom-items/:id` forgets it and its
  entries.
- `meterStatus(state)` is the page's and the health row's one verdict:
  `limit`, `warn`, `unconfirmed`, `failed`, `missing`, `ok`, `not-set-up`,
  `pending` or `off`.

## Reports

- `billing-refused` (warning): a provider refused a call for rate or quota —
  a 429, or a 403 whose body names a rate or quota limit (Google's
  `rateLimitExceeded` / `userRateLimitExceeded` / `quotaExceeded`, GitHub's
  "API rate limit exceeded"; read from a clone, so the caller still reads the
  response) — whatever the service declares: the safety net for the next
  limit nobody declared. One per service × UTC day (fingerprint), its count
  the day's refusals; it says what the service declares it calls under.
  Filed for every call, whatever path sent it, and once: a call through a
  client by its client (on every host); any other call by the egress audit's
  fetch wrapper (desktop), for the host's free service (a call to an
  undeclared or bypassed host is refused unsent; rows from before 2026-12-21
  may name a host instead of a service) — naming the module that
  called `fetch` (`caller`; `client` for a client's call — the day's row
  keeps the newest caller only). A 403 / 429's body is read before the
  caller gets the response, as the client does. Not seen: a
  refusal inside a 200 a raw caller reads (only a client's `refused()` takes
  those), and what the audit does not cover (below).

Filed where the fact is born: the increment that crosses a line
(`before < line ≤ after`). Counts only grow within a period, so each line
files once per meter and period; the fingerprint (meter × period × line)
keeps any repeat on one row.

- `billing-quota` (warning): the warn line (`quotaWarnLine`: a declared
  `warnAt`, its `why` in the headline, else ⌈80%⌉ of the limit) or the
  limit. A refused call files the limit line too, on the same fingerprint —
  so a multi-unit charge refused before the count reached the limit is
  reported, and later refusals count on that row.
- `billing-overage` (error): the first unit past an `allow-overage` limit.
- `billing-unconfirmed` (warning): a typed value lapsed with nothing new
  typed, filed by the job scheduled at the lapse; one row per entry.

Known gap: the count commits before its report is emitted (a held,
asynchronous sink). A process dying between the two loses that crossing's
report for the period; the next crossing line, or a refusal, still files.

## Live reads

- `billing.meters` — every declared meter and custom item with its newest
  count, entry or live read, or its adapter's state (an external `all`
  collection over the catalogue, the four tables and every adapter's ledger, re-read on
  every write through its declared `reads` — a thunk over the adapters).
  Live reads are read for declared live meters only (two `DISTINCT ON` reads,
  one row per meter), so rows of a removed or renamed meter are never
  scanned. Which period is current is the
  reader's clock: `meterState(row, now)` turns a row into a reading (zero once
  the stored count belongs to an earlier period).
- `billing.meter-history` (`{ meter }`) — one meter's counts per period,
  newest first.

<!-- AUTOGENERATED:BEGIN — do not edit; regenerated by `./equin build` -->

## Plugin reference

- Description: The external-service catalogue (ExternalService, a data list every paid or free integration declares into) and its only client: defineExternalService({ id, provider, account, hosts, consoleUrl, cost, limits }) with both answers required and asked apart — cost { meters } (plans, balances, spend) or { free: why }, limits { meters } (quotas, rate limits) or { none: why }, so a free service still declares what limits it — whose fetch(req, { charge }) counts each call on its counted meters before sending it (billing_counts, one atomic upsert per meter and period), refuses a call a blocking quota cannot take (typed, nothing sent) and files a billing-quota report at the increment that crosses a quota's warn line or limit (billing-overage past an allow-overage limit). A call the provider neither bills nor caps is fetch(req, { free: <kind> }), typed against the kinds the service declares as freeCalls (each with why): sent, never counted. Manual meters (manual({ kind, label, why }): plans, credits, spend no API tells) read the newest value the user typed (billing_manual_entries, append-only, written through POST /api/billing/manual-entries); custom items the user adds on the page are manual meters of the reserved custom service (billing_custom_meters, POST / DELETE /api/billing/custom-items). Live meters (live({ kind, label, everyMinutes, cadence }) — a balance also declares its lowBelow floor, a spend its period) are read by readers their plugins contribute (BillingReader(defineBillingReader(service, meter, read)), answering a reading or why there is none): the hourly billing.refresh job queues one billing.read-meter per due meter, POST /api/billing/refresh reads one now, each read is stored in billing_readings (newest plus one a day, a year) and files billing-read-failed (never for a missing credential: that meter reads not set up) or billing-level (a spend keyed per period); POST /api/billing/live-held marks a live meter not used (never read) or takes it back. A service whose meters are all live, adapter-read, typed or rate meters gets a client with no charge. Rate meters (rate({ label, unit, limit, windowSeconds, per })) are charged by the service's own pacer through service.rate(meter).observe(windowUnits) over the shared sliding window (core createRateWindow), keeping each UTC day's busiest window in billing_counts. billing-refused (one report per service and UTC day) is filed when a provider refuses a call for rate or quota (a 429, a 403 naming a rate or quota limit), declared limit or not: by the service's client, or by the egress audit (desktop backend) for a raw fetch to a free declared host (the audit refuses, unsent, a call to an undeclared host or to a paid host around its client, and files egress-raw for a raw call to a free declared host — the census before refusing those too; a safeFetch call for a URL from content is sent to a free service's host with nothing filed, and refused on a paid one's). The egress audit's verdicts and reports (egress-undeclared-host, egress-bypass, egress-raw) live here; its machine half wraps fetch. Serves billing.meters — every declared meter and custom item with its newest count, entry or live read — and billing.meter-history (one meter's counts per period).
- Server:
  - Contributes:
    - `report-kind` "billing-level"
    - `report-kind` "billing-overage"
    - `report-kind` "billing-quota"
    - `report-kind` "billing-read-failed"
    - `report-kind` "billing-refused"
    - `report-kind` "billing-unconfirmed"
    - `report-kind` "egress-bypass"
    - `report-kind` "egress-raw"
    - `report-kind` "egress-undeclared-host"
    - `resource.declare` "billing.meter-history"
    - `resource.declare` "billing.meters"
    - `resource.declare` "billing.meters:rows"
  - Uses:
    - `database.db`
    - `database.Db`
    - `database.writeAtomically`
    - `database/sql-column.parsedJson`
    - `ids.externalIdColumn`
    - `infra/endpoints.HttpError`
    - `infra/endpoints.implement`
    - `infra/jobs.defineJob`
    - `infra/jobs.EnqueueTx`
    - `network/live.serveCollection`
    - `network/live.serveValue`
    - `reports.ReportKind`
    - `reports.ReportRow`
  - DB schema: `plugins/integrations/plugins/billing/server/internal/tables.ts`
  - Exports (types):
    - `AdaptedMeterId`
    - `AdaptedStates`
    - `AnyExternalService`
    - `BillingAdapterEntry`
    - `BillingReaderEntry`
    - `Charge`
    - `Cost`
    - `CostMeters`
    - `CountedMeterId`
    - `DeclaredService`
    - `ExternalServiceClient`
    - `LimitMeters`
    - `Limits`
    - `LiveMeterId`
    - `MeteredEntry`
    - `MeteredFetchResult`
    - `MeteringDeps`
    - `RateMeter`
    - `RateMeterId`
    - `ReadContext`
    - `RuntimeHosts`
    - `ServiceCallOutcome`
    - `ServiceEntry`
    - `ServiceTransport`
  - Exports (values):
    - `_billingCounts`
    - `_billingCustomMeters`
    - `_billingManualEntries`
    - `_billingReadings`
    - `BILLING_LEVEL_REPORT_KIND`
    - `BILLING_OVERAGE_REPORT_KIND`
    - `BILLING_QUOTA_REPORT_KIND`
    - `BILLING_READ_FAILED_REPORT_KIND`
    - `BILLING_REFUSED_REPORT_KIND`
    - `BILLING_UNCONFIRMED_REPORT_KIND`
    - `BillingAdapter`
    - `BillingReader`
    - `CallNotSentError`
    - `declareExternalService`
    - `defineBillingAdapter`
    - `defineBillingReader`
    - `defineExternalService`
    - `EGRESS_BYPASS_REPORT_KIND`
    - `EGRESS_RAW_REPORT_KIND`
    - `EGRESS_UNDECLARED_REPORT_KIND`
    - `ExternalService`
    - `ServiceUnreachable`
    - `watchServiceCalls`
  - Register:
    - `defineJob('billing.unconfirmed')`
    - `defineJob('billing.refresh')`
    - `defineJob('billing.read-meter')`
  - Resources:
    - `billing.meter-history` (push, capped: METER_HISTORY_PERIODS)
    - `billing.meters` (keyed)
    - `billing.meters:rows` (keyed, point)
  - Routes:
    - `POST /api/billing/manual-entries`
    - `POST /api/billing/custom-items`
    - `DELETE /api/billing/custom-items/:id`
    - `POST /api/billing/refresh`
    - `POST /api/billing/live-held`
- Core:
  - Uses:
    - `fields.nullable`
    - `fields/json/config.jsonField`
    - `fields/text/config.enumTextField`
    - `fields/text/config.textField`
    - `infra/endpoints.defineEndpoint`
    - `network/live.liveCollection`
    - `network/live.LiveRowsCollection`
    - `network/live.liveValue`
    - `packages/list-bound.cappedList`
    - `packages/unreachable.UnreachableFailureSchema`
    - `packages/wall-clock.wallClockToInstant`
    - `packages/wall-clock.zoneWallClock`
  - Exports (types):
    - `AdaptedMeterDecl`
    - `AdaptedQuotaDecl`
    - `AdaptedSpendDecl`
    - `AdaptedState`
    - `AnyExternalService`
    - `BalanceReading`
    - `BillingMeterHistory`
    - `BrowserService`
    - `CatalogueEntry`
    - `Cost`
    - `CostKind`
    - `CostMeterDecl`
    - `CostMeters`
    - `CountedQuotaDecl`
    - `CountState`
    - `Currency`
    - `DeclaredService`
    - `DownloadService`
    - `ExternalServiceSpec`
    - `FreeCallsOf`
    - `HostsOf`
    - `LimitKind`
    - `LimitMeterDecl`
    - `LimitMeters`
    - `Limits`
    - `LiveMeterDecl`
    - `LiveSpec`
    - `LiveState`
    - `ManualMeterDecl`
    - `ManualState`
    - `ManualValue`
    - `MeterDecl`
    - `MeteredEntry`
    - `MeterKind`
    - `MeterLevel`
    - `MeterRow`
    - `MetersOf`
    - `MeterSource`
    - `MeterState`
    - `MeterStatus`
    - `Money`
    - `NoClientLimitDecl`
    - `OnLimit`
    - `PageService`
    - `Period`
    - `PlanCycle`
    - `PlanReading`
    - `QuotaCrossing`
    - `QuotaReading`
    - `QuotaWarnAt`
    - `RateMeterDecl`
    - `RateWindow`
    - `ReaderResult`
    - `ReadFailure`
    - `Reading`
    - `ReadResult`
    - `RuntimeHosts`
    - `ServiceEntry`
    - `ServiceSpec`
    - `ServiceTransport`
    - `ServiceUrl`
    - `SpendReading`
  - Exports (values):
    - `AdaptedQuotaDeclSchema`
    - `adaptedSpend`
    - `AdaptedSpendDeclSchema`
    - `AdaptedStateSchema`
    - `addCustomItem`
    - `AddCustomItemBodySchema`
    - `BalanceReadingSchema`
    - `billingMeterHistory`
    - `BillingMeterHistorySchema`
    - `billingMeters`
    - `catalogueEntries`
    - `COST_KINDS`
    - `CountedQuotaDeclSchema`
    - `CountStateSchema`
    - `createRateWindow`
    - `CURRENCIES`
    - `CUSTOM_SERVICE`
    - `day`
    - `declareBrowserService`
    - `declareDownloadService`
    - `declareExternalService`
    - `deleteCustomItem`
    - `externalServiceSpec`
    - `formatMoney`
    - `hostMatches`
    - `isExternalServiceSpec`
    - `LIMIT_KINDS`
    - `LIST_ENTRIES_FILE`
    - `live`
    - `LIVE_MIN_EVERY_MINUTES`
    - `LiveMeterDeclSchema`
    - `LiveStateSchema`
    - `manual`
    - `ManualMeterDeclSchema`
    - `ManualStateSchema`
    - `ManualValueSchema`
    - `METER_HISTORY_PERIODS`
    - `METER_KINDS`
    - `METER_LEVELS`
    - `METER_SOURCES`
    - `METER_STATUSES`
    - `MeterDeclSchema`
    - `meterLevel`
    - `METERS_MAX`
    - `meterState`
    - `meterStatus`
    - `money`
    - `MoneySchema`
    - `month`
    - `NO_PERIOD`
    - `ON_LIMIT`
    - `paceAtReset`
    - `periodKey`
    - `periodResetsAt`
    - `PeriodSchema`
    - `periodStartsAt`
    - `PLAN_CYCLES`
    - `PlanReadingSchema`
    - `pressure`
    - `quota`
    - `QUOTA_CROSSINGS`
    - `quotaCrossings`
    - `QuotaReadingSchema`
    - `QuotaWarnAtSchema`
    - `quotaWarnLine`
    - `rate`
    - `RateMeterDeclSchema`
    - `READ_FAILURES`
    - `READER_FAILURES`
    - `ReaderResultSchema`
    - `ReadingSchema`
    - `ReadResultSchema`
    - `refreshMeter`
    - `RefreshMeterBodySchema`
    - `serviceEntryOf`
    - `setLiveMeterHeld`
    - `SetLiveMeterHeldBodySchema`
    - `setManualEntry`
    - `SetManualEntryBodySchema`
    - `SpendReadingSchema`
    - `totalsByCurrency`
    - `unconfirmedAt`
    - `WARN_FRACTION`
- Cross-plugin:
  - Imported by: 47 plugins — full list in [REFERENCE.md](./REFERENCE.md)
    - `apps` ×12
    - `integrations` ×10
    - `infra` ×9
    - `media` ×5
    - `auth` ×3
    - `ui` ×3
    - `conversations/usage`
    - `debug/billing`
    - `installer`
    - `map/google`
    - `primitives/file-viewer/office`
- Test helpers:
  - Server: `@plugins/integrations/plugins/billing/server/testing`
    - `installServiceCatalogue` — Install `services` as the process's external-service catalogue, for a suite that sends through a real client with no boot (a stubbed global `fetch` behind it): a client refuses to call outside the catalogue, and a headless test installs no list entries.

<!-- AUTOGENERATED:END -->
