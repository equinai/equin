# mail/cache

The Mail app's cache: mail loaded **on demand** behind the provider contract
(`mail/provider`), never a mirror of the mailbox. Design: §3–4 of
[`research/2026-11-26-apps-mail-on-demand-cache-provider.md`](../../../../../../research/2026-11-26-apps-mail-on-demand-cache-provider.md).
It never names a provider. It serves one account (v1), on one of the registered
`MailProviders.Provider`s — a composition may register several (the local
demo mailbox beside Gmail: promo-film did, 2026-11-27, and every
`mail.account-status` read failed while the cache demanded exactly one):

- **Which provider** (`resolveProvider`, engine): the one chosen in Settings →
  Config → Mail account (`mailAccountConfig`; options from the registered
  connect surfaces), else the one whose `connectedAccount()` is not
  `not-connected` (offline counts: its cached mail still answers). Several
  connected: the one whose account the cache already holds; none held →
  refused `provider-not-chosen` (a refusal of its own on `mail.threads`,
  `mail.mailboxes` and `mail.thread`; the list and the reader draw
  `MailProviderChoice` in place — a button per provider, writing the same
  setting). None connected → refused `not-connected` with each provider's
  sentence.
- **One account row.** A read resolving an account drops every other row
  (another provider's, its cache cascading) and notifies, so the status,
  the boot preload, an offline read and compose can only ever name one.
- **The status and the boot preload** read no connection: the one account
  row among the eligible providers (the chosen one, else all registered).
  None → `none`, never a failure, so a page with the health row never waits
  on Mail.
- **A choice applies at once**: `watchProviderChoice` notifies
  `mail.threads`, `mail.mailboxes`, `mail.account-status` and re-decides the
  tick when the setting moves.
- **Compose** asks `sender(writtenFrom)` with the draft's account: a draft
  written from an account Mail left is refused `MailNotConnectedError`,
  never sent through another.
- **Push**: every registered provider's push is listened to; a change syncs
  when it is the account's provider (or before the first read resolved one).
- **A provider's own tables** (the local mailbox lives in this host's
  Postgres, and its calls run inside the cache's loaders) are declared reads:
  each provider names them (`ServerMailProvider.reads`) and the cache's
  `mailCacheReads` takes them from the registry (see *Declared reads*).

## What it serves (`core`)

- **`mailThreads`** (`mail.threads`) — a live window collection: any DataView
  view's threads, newest first by `date`, filtered by a `MailQuery`, read as
  key-range pages cut on `(date, id)`.
  - The listed fields are the contract's query columns (`subject`,
    `from`, `to`, `date`, `mailboxes`, `unread`, `starred`, `hasAttachment`,
    `query`) plus the derived columns (`bundle`, `needsYou`, `sortState`:
    *Derived columns* below), so a view's filter is a `MailQuery` plus a
    local residual. Every one is answered by the
    provider (or re-checked per message by the cache) — never over the row's
    values: a row shows its thread, the filter asks about its messages.
  - **`date` is the thread's latest message matching the read's filter** —
    where the thread sits in the provider's date order (the query is per
    message). Read by id (`{ id }`, `{ ids }`), no filter applies: the latest
    message.
  - `query` is the search box (`searchable: ["query"]`): provider syntax,
    always null on a row.
  - **Refusals** (`MAIL_THREADS_REFUSALS`, read as the error arm's
    `kind: "refused"` + `code`): `not-connected` (render the provider's
    connect action), `offline-not-cached` (a covered window still answers
    offline), `filter-refused` (a rule the provider cannot run, named in the
    message). Never an empty list.
  - Sort is date only; no `count` (the provider gives estimates).
  - **A page is 25 threads** (`MAIL_THREADS_PAGE`): one screen. A cold page
    costs one provider summary per row (Gmail: 40 units each, 98% of a cold
    page). So each row read past what is on screen takes room from the next
    cold view's minute. A taller screen reads its next page at once; the rows
    below it are read only when they are scrolled to.
  - **A read by id answers from the cache only**: a thread never listed (or
    evicted) is absent. Fine for rows a window just showed; the reader opens
    any thread id through `mailCache.thread` (below).
- **`mailMailboxes`** (`mail.mailboxes`) — every mailbox, whole (`all`), with
  the provider's exact counts (`threadsTotal`, `threadsUnread`): the sidebar.
  Refused like `mail.threads` (`not-connected`, `offline-not-cached`).
- **`mailCorrespondents`** (`mail.correspondents`, `{ prefix }` lowercased
  by `correspondentPrefix`) — at most 8 people the cached summaries name
  (participants and recipients) whose address or a word of whose name
  starts with the prefix: the ones the account sent a message to first
  (ranked by thread count alone, newsletters led), then by threads, then by
  recency; the account itself and automated addresses left out. Postgres
  only (one scan of the account's summaries: 8 ms over 2.6k on main,
  2026-12-09), re-read on every thread change. Compose's recipient
  suggestions.
- **`mailboxViewFilter(id, mailboxes)`** / `mailboxViewIds` — a mailbox's
  view. Whether a parent label's view includes its sub-labels is decided once
  here (`PARENT_VIEW_INCLUDES_SUB_LABELS`, design D10, pending with the
  user). Gmail's `label:Parent` never includes them, so a yes is spelled as
  the sub-labels' ids in the `hasAny`.

## Which open windows a change re-reads (`touched`)

`mail.threads` is notified per thread (a sync step's changed threads, an
enrichment, a sort, a triage op). A window re-reads only when the change can
reach it: its last answer holds a changed thread (live's own check), or
`mailCache.touched` finds a changed thread now a member of the window's
query inside its range (after its cut, up to its `until`, no further than its
last row while full) — one `mail_query_members` read per notify. A query the
cache holds no row for, a filter it cannot compile, or a residual window with
a member in range reads as reached. Before, every thread change re-read every
open window (~10 with the Inbox scrolled): on main 2026-12-02 9 of 10
recomputes changed nothing (report-1796235840-dq2qk4), and each re-read also
triggered a sync step and a prefetch run (692 window loads, 169 sync steps,
611 prefetch runs in 5 min, 18:15–18:20 UTC).

## How a window is answered (`server/internal/engine.ts`)

- **Tables** (`server/internal/tables.ts`, all keyed by account, all left out
  of forks, backups and the change feed — the fork and backup exclusions are
  the `machine/` half's, so the server half stays portable): `mail_accounts` (provider, address,
  change cursor), `mail_mailboxes`, `mail_threads` (one `ThreadSummary` each,
  `stale`, `last_used_at`; a summary stored by an older `SUMMARY_SCHEMA`
  counts as stale — re-read on its next listing or open), `mail_queries` (one per compiled query: coverage
  `floor_at` / `exhausted`, `verified_cursor`, `locally_maintained`,
  `is_search`), `mail_query_members` (`query`, `thread`, `at`),
  `mail_thread_bodies` (a thread's content, its message ids, its weight,
  `fetched_at` / `opened_at`: below), `mail_thread_enrichments` (what an
  enricher derived from a thread's content: *Thread enrichment*).
- **Declared reads** (`mailCacheReads`, a thunk bound once contributions are
  collected): what `mail.threads`, `mail.mailboxes` and the reader's values
  read — the cache's tables plus each registered provider's
  (`ServerMailProvider.reads`), all `notified` (the cache notifies them; a
  provider's write reaches it through that provider's change signal, which
  the cache catches up on first). So the drift guard sees no undeclared read
  when the loaders call a provider whose mailbox is in this database.
- **Coverage.** A query's members are complete for every thread whose latest
  matching message is after `floor_at` (all once `exhausted`). A window inside
  it is answered from Postgres alone.
- **Fill.** Past coverage, the window stays loading while the cache reads the
  provider's message list (`listMessages`: newest first by the provider's
  clock, each hit naming its thread) from `floor_at + listOrderSlackMs` down:
  each hit is placed by its message's date in the thread's summary — fetched
  only when not cached, stale, or missing that message (so a page whose
  threads did not move costs one list call) — and the floor moves to where
  the last placed message is LISTED (`MailProviderDefinition.listedAt`, the
  provider's own clock: Gmail's receipt time, read from the message id) plus
  the slack. Never to its date: mail a list server delivered hours late sits
  in the list above mail dated after it, and a floor moved to its date hid
  that mail for good — the next fill lists from the floor down (main,
  2026-12-03: "KDE Plasma 6.8 Beta 2", dated Sep 24 13:20, received Sep 25
  01:21, left five Sep 24 13:26–17:10 threads out of the Inbox's members; 57
  of 2,631 cached messages arrived more than 10 min late, up to 14 h). The
  slack (Gmail: 3 min; a date runs at most 1 m 53 s ahead of its receipt,
  measured the same day) covers mail dated ahead of where it is listed. Each
  batch commits, so a fill cut short resumes at its cut.
- **Growth that adds no row is background work** (live's rule; the user's
  call, dec-1796231539-6yh20q): a fill for a growth read (`w.after`) runs
  its first step in the foreground; a step that placed no row the window
  shows makes the next steps **speculative** (only the minute's idle quota,
  behind every open, view switch and sync step), and one that places a row
  makes them foreground again. The list releases the page once its end
  leaves the screen, so the fill stops (`signal`), keeping what it
  committed. A first page stays foreground. Before, the Inbox folded into
  bundles listed page after page in the foreground — 6 cold pages in 2.4 s
  on main 2026-12-02 16:29 UTC, the next waiting 42 s, a person's open
  behind it (report-1795741309-f9e293).
- **`mail.coverage`** (`core`, `{ where }` as JSON): how far back the cache
  has checked a view's question — `checkedBack` (where the listing
  reached), `exhausted`, `threads` held, `bundled` (members a folded view
  draws inside a bundle row). Postgres only (`mailCache.coverage`),
  notified on every fill step and thread change. The thread list's end line
  reads it ("Checking older mail… back to 12 Nov · 140+ in bundles").
- **A member's position** (`memberPosition`): the later of its `at` and
  where its message is listed. Every coverage claim reads it, not `at`: a
  catch-up's or a triage op's re-check claims a thread positioned above the
  floor (a late-delivered one dated below it enters, hidden until the floor
  passes its date), a re-list replaces the members positioned above the
  floor it re-listed to, and the summary cap's cut raises the floor above
  its victims' positions and keeps a member positioned above it. Coverage
  stays complete by construction: a matching thread is either positioned
  above the floor and a member, or below it and listed by the next fill.
- **Freshness.** Summaries are current at the account's change cursor. A
  background **catch-up** (the sync step below: after each reader's read, and on
  the change signal) reads
  `changesSince`, lays each **relabel** (a thread whose messages only moved
  mailboxes or flags, with their facts as they now stand) over its cached
  summary with no provider call (`relabelCached`: rows locked in id order,
  the pending ops laid over after, only a current summary holding every
  named message and stored before the history was read — else re-read; an
  answer with `more` to come re-reads its relabels, its labels possibly
  older than a summary stored since), re-reads the other changed threads (bounded: past 200
  cached ones they are marked stale, past 50 new ones the local queries
  re-list) and
  re-checks every **locally maintained** query per message
  (`localMatchAt`: columns `mailboxes`, `unread`, `starred` only — `date` is
  provider-evaluated, Gmail's clock is not `internalDate`). A reset marks every
  summary stale and every query unverified. An unverified query answers from
  the cache and is **re-listed** in the background from the head to its floor,
  notifying when anything moved.
- **The account.** `connectedAccount()` names it on every read; a different
  address than the row's deletes the account's cache (another mailbox). When
  the connection cannot be checked (`unreachable`: offline, a token refresh
  failed) the account the cache holds is served — covered windows answer,
  uncovered ones are refused `offline-not-cached`.
- **Concurrency.** Two locks per query. The **coverage** lock
  (`mutex:mail-cache-query`) is held only for database work, never across a
  provider call: a window's answer from coverage, each batch a fill commits,
  a re-list's write, a catch-up's re-check, the summary cap's cut. The
  **fill** lock (`mutex:mail-cache-fill`) serialises fills across their
  provider calls, and only a read short of coverage takes it. So a read the
  coverage answers never waits on another read's fill: on main (2026-12-02
  16:30 UTC) a person's covered Inbox pages waited 15 s ×5 behind a fill's
  14 s Gmail quota wait when one lock did both. A fill commits a batch only
  if the coverage is still where it left it — floor, exhausted and verified
  cursor (else it restarts from the coverage as it stands: the summary cap
  may have cut it back, a sync step or re-list re-checked its members). A re-list
  reads the provider OUTSIDE
  both (its calls are background, paced behind every foreground one — under the
  lock a person's read of the same query waited 27 s on it) and writes only
  if the query's coverage and verified cursor are as it found them (else its
  next read re-lists it), leaving a thread with a triage op still pending as
  the op's re-check placed it; a fill or re-list writing a **locally
  maintained** query keeps, of what it listed, only the threads whose
  stored summary matches the query as the write lands (`stillMatching`):
  the listing can predate an op that landed meanwhile (main, 2026-12-02: a
  Done all's 22 threads put back into the Inbox by a slow re-list, drawn in
  their open bundle with no Done); a catch-up keeps verified only a query
  verified exactly at the cursor it started from (any other is unverified,
  so re-listed).
- **Spam and trash are mail like any other.** The contract's query is over
  every message (the Gmail provider lists with `includeSpamTrash`), so an
  unfiltered or Unread view holds trashed threads unless its filter says
  `mailboxes hasNone [role:trash, role:spam]` — the authored views of step 3b
  should.
- **Eviction** (`server/internal/retention.ts`): queries unread 30 days
  (searches: 1), threads no query holds and unused 30 days.
- **Summary cap** (engine, `evictSummaries`): Settings → Config `mail-cache` ›
  Conversations kept in the list cache (50k, the user's call;
  `MAIL_SUMMARY_CAP` without config), swept after every summary write
  (coalesced per account). Least recently used (`last_used_at`) first:
  threads no query holds, then threads a query holds — each such query's
  coverage cut back above them (floor raised just past their latest `at`,
  its members at or below dropped, no longer exhausted), so a covered range
  never misses a member and a window below the new floor fills again. Never
  a thread in use: every operation that reads a summary and then writes a
  row referencing it (a fill or re-list's memberships, a catch-up, a body, a
  triage op) holds its ids first (`holding` / `SummaryHold`, a required
  parameter of `summariesFor` / `fetchSummaries` / `currentSummary`), through
  the gate the sweep deletes in; nor one with a pending op, fetched in the
  last 10 minutes or shown in the last 10 (`last_used_at` is written at most
  hourly, so the grace is 70 minutes of it). A window is answered under its
  query's coverage lock, and a cut landing between its fill and its answer
  sends it to fill again (bounded: 5 rounds, then a loud error). Open
  windows are not notified.

## Background work is its own op

Prefetch, re-lists, sync steps and summary-cap sweeps run as root `bg`
entries (`mail-cache:<what>`, each coalescer's `rootEntry`), never inside the read
that triggered them: their Gmail calls pace by design — background priority
into the pacer's background share, prefetch at speculative priority into
what the minute leaves idle. Run inside the
triggering loader (a coalescer starts a run in its asker's context), those
waits were filed as the loader's `wait gmail-quota` — 34 times, up to 101 s,
on main 2026-11-27 01:01–01:11 UTC, while every read answered from the cache
— and their queries took the interactive lane.

## How changes arrive (`server/internal/sync.ts`, design §5)

- **One sync step per account**, coalesced (`createKeyedCoalescer`: one
  running, one trailing) and serialised: `changesSince(cursor)` applied as
  the catch-up above — changed threads re-read, locally maintained queries
  re-checked per message (in / out), the others unverified (their next read
  re-lists them), `reset` marking everything stale — then
  `mail.threads` notified with the changed ids and, when the provider says
  mailboxes moved (Gmail: any change; `relist`), `mail.mailboxes` relisted
  with fresh counts.
- **The change signal** is the provider's `push` when it is live (Gmail:
  Pub/Sub, `providers/gmail`): every change it signals runs a sync step, and
  push going live runs one (catching up what moved while it was not).
- **The fallback is the no-polling rule's documented exception**, for when
  push is none, not set up (in a worktree that did not set it up), starting
  or down:
  - `mail.sync-tick` (a `defineTimer`, exempted in `exempt/index.ts`): every
    30 s while anyone is subscribed to `mail.threads` (`whileSubscribed`) and
    push is not live (`reconcileTick` in `served.ts`, re-run on every push
    state move). Cost when nothing moved: one `history.list`, 2 units.
  - `mail.sync-idle` (a `defineJob`, every 10 min, main only), whatever push
    says: keeps the cursor inside Gmail's history window with nobody
    watching, and catches a notification Google dropped (it says push may).
  - A reader's read triggers a step, so a view opened between ticks is
    current; the re-read of an open window on a change does not (live's
    `LiveSourceRead.cause`). It did until 2026-12-27: a step that notified
    the threads it read and then failed (its mailbox relist down) started
    itself again through each window showing one of them, a history call, the
    thread reads, a relist and a report per lap (`sync-loop.test.ts`).
- **New mail is read by the step it arrives in, whatever state the queries
  are in**, and a page **lands whole** (`landPage`): the memberships, the
  queries' verified cursors and the account's cursor move in one transaction,
  after every provider call. Main, 2026-12-23 20:14 UTC
  (report-1798071667-zyj9bo): new mail was read only while some query was
  verified, and with the cursors saved apart a step cut off in between left
  every query unverified; from then on each step dropped new mail, moved the
  cursor past it and reported success, until someone opened Mail.
- **A step ends by re-listing, in the background, every locally maintained
  query (searches aside) not verified at the account's cursor**
  (`relistUnverified`), reader or not.
- **A step's effects land before its page's cursor** (the mailbox relist
  included), so a step failing mid-way re-reads that page next time; the
  threads it already moved are notified whatever fails after. Cost: a step
  where nothing moved is one `history.list` (2 units); one where mail moved
  adds the changed threads' summaries (`threads.get` metadata, 40 units
  each), none for a thread that only lost messages for good (`dropDeleted`:
  not cached, nothing to do; every held message deleted, dropped; else
  re-read. Main, 2026-12-27 08:05 UTC: a step read some 45 uncached threads
  Gmail had purged, ~1,800 units that stored nothing, and new mail waited a
  minute behind it, report-1798361695-l0phdh) — a label-only change (an archive, a read, a label: most often the
  echo of Mail's own triage) none: on main 2026-12-02 a step re-read 135
  threads the user had triaged in Mail (5,400 units, ~6 min at background's
  share, starving prefetch, enrichment and the sorting model's reads, and
  started over on each of 6 restarts) — and, Gmail reporting counts moved on every change, the mailbox
  relist (`labels.list` + one `labels.get` per label: ~44 units on a
  43-label account).
- **`mail.account-status`** (`core`), read from the account row alone —
  the connection AS THE LAST STEP FOUND IT (the connection has no change
  signal; the next read, tick or idle job records a reconnect or a
  revocation): `none` (no account read yet — the health row is absent),
  `not-connected` (needs reconsent), or `account` (connected / offline,
  the change signal — push state, whether the fallback ticks — `syncedAt`, and the later step's
  `syncFailure`: offline and not-connected recorded, a fault recorded and
  reported). Pushed on every step, tick start / stop and push state move.
- **The health report's Mail row** (`web`): attention while not connected,
  a step faulted, or push is set up but down — a fault whose cause chain
  holds a call that never reached its host (`syncFailure.dial`,
  `unreachableFailureIn`) and push down for a pull that never reached
  Google are caused by the internet (folded while offline); grey while offline; ok once
  synced, saying how changes arrive (instant updates, or the fallback and
  why).

## Thread content: the reader's bodies (`server/internal/bodies.ts`, design §3)

- **`mailCache.thread(id)`** (server barrel; the reader's `mail.thread`
  serves it): the thread's summary (cached and not stale, else re-read — so
  any id, listed or not) and its content. The content comes from
  `mail_thread_bodies` while it holds **exactly the summary's messages**
  (`bodyAnswers`): a flag or label moves Gmail's thread version but no byte
  of a message, so a read or relabelled thread is never re-fetched — the
  summary's per-message facts are laid over the stored content
  (`readerContent`). A reply, a deleted message or a saved draft (a new
  message id) makes it stale: fetched again (`getThreadContent`,
  foreground; a thread whose summary holds one message with
  `getMessageContent` — Gmail's `messages.get`, 60 units against 120 —
  and a reply landed meanwhile is caught by the summary's next change).
  One flight per thread (`createInflight`): an open joins the prefetch of
  the same thread.
- **Content that lists other messages than the summary** has the summary
  re-read, and the thread is notified only when that re-read changed it
  (`sameSummary`: everything stored but the version). A provider whose two
  answers keep disagreeing (never seen from Gmail) moves nothing, so it
  notifies nobody; notified anyway, each open window and the reader fetched
  the thread again without end (`sync-loop.test.ts`). The content read is
  shown and kept. While it lasts, each open and each prefetch run that wants
  the thread fetches it once more (Gmail: content and summary, up to 160
  units). A second fetch with the same difference is reported, once per
  thread, as counts only (`noteMismatch`); a fetch that agrees again notifies
  the thread once, so an open reader leaves the older content.
- **A body stored by an older `CONTENT_SCHEMA`** (`stored-content.ts`; 2:
  each message's Sender and DKIM signers) does not answer an open or count
  as prefetched: it is fetched again, as a stale one — offline it still
  answers, without the newer fields. An enricher may still read it.
- Unavailable is typed (`MailThreadUnavailableError`): `gone`,
  `not-connected`, `offline-not-cached` (offline with no current stored body;
  a stored one still answers offline).
- **`mailCache.attachment(thread, message, part)`**: the part's description
  from the body, its bytes from the provider.
- **`mailCache.attachmentBytes(account, ref, { priority })`**: one part's
  bytes by its ref, for work after a thread was read (Mail sorting's
  calendar invites) — no thread read, no open, at speculative or background
  priority. An enricher never awaits it: the cache awaits enrichers inside a
  thread's read (an open too).
- **Byte budget**: Settings → Config `mail-cache` › Message body budget (500 MB, the user's call; `MAIL_BODY_BUDGET_BYTES` without config), read per store. Each
  store evicts the least recently opened bodies past it (a prefetched,
  never-opened one by when it was fetched); an evicted body is fetched again
  on its next open. Bodies cascade with their thread (retention, gone).
- **Prefetch** (`deps.prefetch`; Settings → Config `mail-cache` › Bodies
  prefetched per run, 25; 0 turns it off): after every window read, thread
  open and sync step that moved mail, one coalesced run per account fetches,
  through the provider's **speculative** priority — below the sync steps and
  re-lists (`background`), so a change never waits behind a body nobody may
  open; Gmail admits it only while its minute is mostly idle (720 units) —
  the wanted bodies not stored, the most wanted picked afresh before each
  fetch (a fetch may wait most of a minute for idle quota): the open thread's ±3
  neighbours in the view it was opened from (the most recently read query
  holding it), then the Inbox's unread first page (25). A stale summary is
  skipped (re-read when listed or opened). The head of every view read in
  the last day was a third set until 2026-11-27: on main 6 of 88 bodies it
  fetched in 7 minutes were opened, and it filled Gmail's background share,
  so a sync step waited up to 53 s (task-1795743099-v6pv5z).

## Thread enrichment (`server/internal/enrichment.ts`)

What the cache derives ONCE from a thread's full content and keeps beside
its summary — the step a later AI stage plugs into (Parking: "Mail: every
message processed once by an AI model").

- **The seam**: `MailEnrichers.Enricher(defineMailEnricher({ id, label,
  wants(summary, derived), derive(content, { accountId, summary }) → { data,
  settles? }, schema }))` in a plugin's `contributions` (the cache reads the
  registry per use, `deps.enrichers`). `wants` decides from the summary and
  the thread's derived columns alone whether the thread is read in full for
  it (Mail sorting's stage 2: `sortState` still `sorting`); `derive` may be
  async — slow work (a model call) is queued from it, not awaited, since the
  run reads one thread at a time; `schema` parses the stored `data` on every
  read. `derive` runs as its own `mail-cache:enricher` entry nested in its
  caller's (lane kept): an open awaits it inside `mail.thread`'s loader, so
  its own reads (Mail sorting's invites checking `mail_invites`) would
  otherwise count as that loader's — a route drift
  (report-1796411329-w7w2hd). Only its stored result reaches a row.
- **A stale summary, or one stored by an older schema** (`isStale`), is
  re-read (one metadata read, at speculative priority) before the run reads
  its thread in full — never left for its next listing: an Inbox kept
  locally is never re-listed, and Pending is answered from cached
  candidates with no listing at all (main, 2026-12-03: an archived
  newsletter marked stale read "sorting…" there for good). What the
  derivers read (Mail sorting's stage 1 needs each message's sender and
  list headers) may then settle what the full read was for.
- **`mailCache.threadContent(id, { priority? })`**: a thread's current
  content for work done after its enrichment (Mail sorting's model job) —
  the stored body, else fetched at speculative priority (`background` for
  new mail held while it is sorted); never an open.
- **Cost** (real account, 2026-11-30, a cold page then its enrichment): the
  Inbox's first 25 rows 1,100 units, none with a paperclip, so 0 for
  enrichment; "With attachments" 1,087 units, then 120 units per row read in
  full (`threads.get` full; 60 since for a one-message thread, read with
  `messages.get`), paced at speculative priority (≤ 6 a minute
  while the minute is otherwise idle): 18 rows took ~3 minutes.
- **Stored** in `mail_thread_enrichments` (account, thread, enricher): the
  result, the query columns it `settles`, and the message ids it was derived
  from. Current while the summary holds exactly those messages — the body's
  test (`bodyAnswers`), so a flag or label change keeps it, a reply re-derives
  it. Small, so it outlives a body evicted by the byte budget; deleted with
  its thread.
- **When**: a window read (not a boot preload) notes its rows some enricher
  wants and has no current result for (`enriched: false`), most recently shown
  first (≤ 200 per account), and starts one coalesced `mail-cache:enrich` run.
  Each thread: from its stored body when that holds its messages (no provider
  call), else its body fetched at **speculative** priority into the reader's
  body store (`fetchBody`), so opening it after is instant and it is never
  fetched twice. Every body stored or read for any reason (an open, a
  prefetch) is enriched too. A written result notifies the thread.
- **The rows on screen first** (D16, the user's call: the idle pace kept).
  Before every read the run picks the first queued thread ON SCREEN, else
  the queue's head — so a scroll or another view re-prioritises from the
  next read (the one read in flight finishes: it may be shared with a
  prefetch's flight, so it is never cancelled). "On screen" is the
  subscriptions of **`mail.thread-enrichment`** (`core`, `{ threadId }` →
  `reading` | `queued` | `none`, memory only): the thread list reads it per
  row still to enrich through DataView's `rowRead`, which holds a tuple
  exactly while its row is on screen (released the moment it leaves), and
  its served `whileSubscribed` calls `mailCache.shown(threadId)`
  (refcounted, two tabs or views). An AI stage is an enricher, so it gets
  the same order. The open thread needs none: opening it reads its body in
  the foreground, which enriches it.
- **Body prefetch waits for the rows on screen** (`screenFirst`): before
  each fetch, while a thread on screen is still queued for enrichment or
  being read for it (the read waits on the same idle quota, first come
  first served — counting only the queue released prefetch at the pick,
  ahead of the very row it waited for: report-1796171001-alfjwi), the
  prefetch run waits (released on every pick, every read's end, a run's end
  and a row leaving the screen — no polling), metered as the `mail-screen-first` queue wait
  (else it reads as prefetch's own time). Both share the provider's speculative queue,
  first come first served: on the real account (2026-11-30, cold) the
  Inbox's 25-body prefetch took ~3 of every 5 idle reads for 8 minutes while
  "With attachments" rows waited on their file names.
- **The row** (`mail.threads`): `enriched` (false: a full read is still to
  come), `attachments` (the first 10 files, as the reader lists them) and
  `attachmentCount`; `hasAttachment` is the settled value once known, else the
  summary's hint.
- **The built-in enricher, `attachments`**: wanted by a thread whose
  summary says it has attachments (Gmail: a header hint, `multipart/mixed`);
  derives the non-inline files and settles `hasAttachment`.
- **A body in hand corrects the hint** (`enrich`): every enricher is asked
  with `hasAttachments` true when the content holds a file, so a file the
  hint misses (a calendar invite under `multipart/alternative`, thread
  1a25a97b8d28d47b, 2026-12-09) is enriched once the body is read — an open,
  a prefetch. A thread never read in full keeps the hint's answer.
- **A view that requires a settled column wants every row it shows**
  (`settlesColumns`, `enricherWants`): in "With attachments" a row Gmail
  matched without a paperclip hint is the likely inline-image newsletter (a
  `multipart/related` body), so it is read too. Measured on the real account
  (2026-11-30): of that view's first 25 rows, 7 had no hint.
- **A settled column corrects a provider filter** (`rangeWhere`): a filter
  that REQUIRES `hasAttachment` true (in a conjunction, or in every branch of
  a disjunction: `requiredSettles`) drops a member whose current enrichment
  settled it false — the "With attachments" view's inline-image newsletters
  (Gmail's `has:attachment` matched 10 of 40). Never on a guess: only a result
  of the thread's current messages counts, and `missing` counts through it,
  so a fill reads on past the dropped members. `hasAttachment` false is not
  corrected the other way (a thread Gmail does not list is never seen).

## Derived columns: row derivers and the local residual (Mail v2 design §3)

- **The seam**: `MailRowDerivers.Deriver(defineMailRowDeriver({ id, label,
  summarized?, rows }))` (`server/internal/derivers.ts`, `deps.derivers`).
  `summarized(account, summaries, { arrived })` hears every summary
  `upsertSummaries` writes, awaited in that step (Mail sorting's stage 1);
  `arrived` is the message ids the change sync sees for the first time (no
  stored summary of the thread held them; empty for any other read).
  `rows(account, summaries)` answers each thread's `MailDerivedRow`;
  `reads` declares the tables `rows` reads (in `mailCacheReads`, notified).
  Two derivers answering one column of a thread throws. Registered:
  `mail/sorting`, `mail/pins`.
- **Folds** (`fold`, `foldHead`, `foldSummary`): `fold` is composed by the
  cache after every deriver, by the one `MailRowDerivers.Fold` rule (Mail
  sorting's `mailInboxFoldOf`; a second registered throws). A window whose
  residual names `foldHead` is FOLDED: `foldsOf(query)` scans the base
  query's processed members (its coverage, held ones out) into one entry per
  value — members newest first, unread count, first senders — memoized per
  query by the notify generation and the coverage it read; the value's
  newest member is its head (`foldHead` true, `foldSummary` = count, unread,
  `more` while the query is not exhausted, senders). A fold residual is never
  answered from candidates; every change re-reads a folded window
  (`touched`), and a fill of a query with a fold table notifies (a head on
  another page counts more). `fold = X` alone (an open bundle) is answered
  from coverage, never filled. `applyFold({ where, fold, through }, op)`
  (`POST /api/mail/threads/apply-fold`) runs `apply` over the fold's members
  dated ≤ `through`, 1,000 at a time, one answer.
- **The columns** (`core`, `MAIL_DERIVED_COLUMNS`): `bundle`, `needsYou`,
  `sortState`, `kind`, `when` (`mail/sorting`), `locked` and `pinned` (`mail/pins`) — per
  THREAD, null when no deriver answers;
  `fact` is carried (the cache does not know its kinds: its owner parses it).
  `parcel` and `trip` (`mail/sorting`: the delivery parcel, `p:<id>`, and
  the trip, `t:<id>`, the thread's mail belongs to) are carried for the
  fold rule only: no column, no filter on them. Ops:
  `MAIL_DERIVED_OPS`, part of `mail.threads`' `filterOps`.
- **The split** (`splitWhere`): a window's canonical filter's root
  conjuncts go to the provider part (query columns only) or the residual
  (derived only); a conjunct mixing both is refused `filter-refused`. The
  provider part is compiled and covered as ever — **a residual query's
  coverage and query row are its provider part's** (Code = Inbox ∧ bundle
  is the Inbox's members, filtered).
- **Answering** (`pick`): the range's members read in chunks (4× the limit,
  ≥ 100), derived, kept when they pass the residual (`matchesFilter`),
  until `limit` pass or the covered range ends; `missing` counts passing
  members, so a fill pages the provider part until enough pass.
- **A residual over local columns is answered from its candidates**
  (`candidateRows`): when the provider part is over `mailboxes` / `unread` /
  `starred` only (or none) and a deriver names the residual's candidates
  (`MailRowDeriver.candidates`: sorting's threads with a message in a
  bundle, needing you, or still sorting / failed — Pending), the window is
  every CACHED candidate whose summary matches the provider part per message
  (`localMatchAt`, the test a locally maintained query is re-checked with,
  placed at that message's date) and whose derived columns pass the
  residual, newest first, cut by the window's `after` / `until` — no query
  row, no members, no provider call (paging the provider can add no
  candidate: one evicted from the cache is in no such view until a listing
  brings it back). `touched` reads such a window as reached. Before, the
  window read its provider part's members while the count read the
  candidates' labels: 5 Inbox-labelled threads that were no member of the
  Inbox query made Pending's count say 5 over an empty list (main,
  2026-12-03); and Pending outside the Inbox would have paged the whole
  mailbox back to its oldest unsorted thread.
- **Any other residual's fill is bounded by its candidates**
  (`MailRowDeriver.candidates(account, residual)`, a provider part over a
  provider-evaluated column): the fill reads on only while a CACHED
  candidate that is no member of the base query has a message at or below
  its floor (`candidateBelowFloor`, 5 min margin) — for a locally
  maintained base query, a message that matches it; otherwise the window is
  answered short — whole: nothing listed further down can pass.
- **An exact count of a residual view** (`mailCache.count(where)`; Mail
  sorting's `mail-sorting.pending-count`, the sidebar's Pending count): the
  length of the same candidate answer, so it is exactly what the view
  lists. Postgres alone. Any other filter throws — a provider-evaluated
  query has only estimates.
- **Held threads** (`MailDerivedRow.held`): a thread a deriver holds back
  (Mail sorting's new mail while it is sorted, at most ~45 s) is no row of
  any window — `pick` skips it and reads on down the covered range so the
  page stays full. A read by id still answers it.
- **A deriver's own change** (a setting it reads): `mailCache.derivedChanged(ids?)`
  re-reads the open windows.
- **Enricher columns**: an enricher's `row(data | null)` lays its columns
  over the row (attachments: `attachments`, `attachmentCount`); a column two
  enrichers answer throws.

## Triage: the cache first, the provider after (design §6)

- **The ops** (`core/internal/ops.ts`, `MailThreadOp`): `archive` (Done),
  `move-to-inbox` (out of trash and spam too), `trash`, `spam`, `not-spam`,
  `read` (`unread` true / false), `labels` (`add` / `remove`, roles
  included). Each SETS a state (a replay is harmless). `applyMailOp` is the
  ONE reducer: the server applies it per message, the browser to the row
  (the union over messages — every op acts on every message alike, so the
  two agree). `undoMailOp(op, before)` gives the inverse as `labels` / `read`
  ops per thread as it was, grouped; `primaryMailAction(mailboxes)` the
  thread's first action (Done / Restore / Not spam / Move to Inbox).
- **`POST /api/mail/threads/apply`** (`applyMailThreadOp`, ≤ 1,000 ids) →
  `mailCache.apply(ids, op)`, answering the ops that undo it (each thread as
  the cache held it before — the browser's Undo sends them) and `locked`:
  the threads whose lock refuses the op (`mailOpLocked`: a Done of a thread
  whose derived `locked` column is true — `mail/pins`), left as they were,
  never pending, written or queued, whichever path sent it. `applyMailOp`
  on facts holding `locked` (a row) leaves them too, so the prediction agrees:
  1. a thread not cached is read first (its messages are what the write
     acts on);
  2. the op is **pending** on its threads until its provider write lands:
     every summary read from the provider meanwhile (`fetchSummaries`: a sync
     step, a fill) has it laid over, so a re-read of the pre-op state never
     undoes the prediction (in memory: a restart forgets it, and the next
     sync after the write lands corrects any bounce);
  3. the summaries are rewritten as the op leaves them in one transaction,
     rows locked (`FOR UPDATE`: a concurrent upsert waits, then lays the
     pending op over what it read);
  4. the provider's write is queued — **`mail.apply-op`** (`defineJob`,
     `serial` so ops land in the order made; offline or not connected:
     retried, 8 attempts; any other refusal: `NonRetryableError`, so one
     doomed op never holds the ones behind it) — before anything is shown;
  5. every verified locally maintained query re-checked per message (an
     archived thread leaves the Inbox, enters Done; an unverified one is
     only left — a thread enters it through its re-list) — NOT under the query's
     lock: a fill holds it across paced provider calls, and a click waited
     43.6 s on the Done view's cold fill before this; the race left (a fill
     that read the pre-op summary) is undone by the next sync's re-check —
     every provider-evaluated query holding one unverified, `mail.threads`
     notified.
  - Given up (`onDead`): reported, and — database only, as it likely gave up
    offline — the threads marked stale and every query unverified, so the
    next read re-lists from the provider and the truth replaces the
    prediction.
- **The provider writes per message** (`MailWriteTarget`: a thread and its
  summary's message ids): Gmail answers one `messages.batchModify` per 1,000
  messages (50 units; a per-thread modify is 10 a thread).
- **Labels**: `POST /api/mail/labels` (`{ path }`: "Travel/Ski 2027", each
  missing level created under the one before, answers the last level's id;
  or `{ name, parentId }`, one label under a known parent), `PATCH
  /api/mail/labels/:id` (`MailLabelChange`: a rename, a move to another
  parent, or a colour — a background of the provider's palette, mapped to
  its pair here, or null to clear where the provider can), `DELETE
  /api/mail/labels/:id` (its sub-labels move up) — each through the
  provider, then the mailboxes relisted. A provider's `MailRefusedError` (a
  name taken, a move under itself, a colour off the palette) is a 400. Not
  optimistic: the tag picker shows the relisted tree. A label's own name
  is the tag trees' `TagNameSchema` (no "/") under Gmail's 225 cap: a typed
  "yy/xxx" in the picker's rename field arrives split — "yy" made if missing,
  the name, then a move under it (tag-tree/picker) — so Gmail ends up holding
  the full name "yy/xxx", the way it nests. The account status
  carries the provider's `mailboxColors` for the picker's palette.
- **Done all** is an ordinary `apply` of the ids the list has drawn (the
  threads list, `doneAllTarget`): the cache has no op over a range of a
  view, so nothing can act on mail the user has not seen.
- **Undo is per thread, not per message**: it restores the thread's union
  facts on every message (Undo Done puts INBOX on each message of the
  thread, Undo mark-read marks each unread).

## Opening Mail: the Inbox in the first frame

`mailThreadsServed` declares `preloadWindows` (network/live): the Inbox's
first page (`mailInboxView`, THE Inbox definition the thread list's Inbox view
reads) rides Mail's own boot snapshot — only a page under `/mail` — answered by
`held(q)`: the one stored account, its cached mailboxes and the query's
coverage, from Postgres alone. No provider call, not even the connection check
(a token refresh can reach Google); anything not covered is `{ held: false }`
and the list loads as before; it writes nothing. Not checking the connection,
it answers for the account the cache last served: after a disconnect or a
switch to another Google account, those rows show for the instant until the
live read refuses `not-connected` or answers the new account.
`core/internal/mailbox-view.test.ts` pins that a
DataView's one-rule Inbox filter encodes to the preloaded tuple.

## Not yet (later steps of the design)

- No `preload: "boot"` (its boot tuple would be the unfiltered default
  window, on every app's boot): the Inbox is preloaded instead (above).

## Testing

`server/internal/engine.test.ts` drives the engine on a throwaway database
(`createTestDb` + the real migrations) over the fake provider
(`provider/server/testing`): cut mapping, exhaustion, the skip of current
summaries, membership re-check, reset, refusals. `bodies.test.ts`: the
reader's bodies — stored and reused across flag changes, stale on a reply,
offline, the byte budget, prefetch (speculative priority, neighbours first).

<!-- AUTOGENERATED:BEGIN — do not edit; regenerated by `./equin build` -->

## Plugin reference

- Description: The Mail cache, browser half: the Mail app's step of the health report's Email row (absent until Mail has been opened with an account; its callout reconnects a lost account) — attention while the account needs reconnecting, the last sync step failed or push is set up but down, grey while offline (cached mail still shown), ok once synced, saying how changes arrive (instant updates by push, or the fallback tick and why).; registers the cache's budgets (message body budget, conversations kept in the list cache, bodies prefetched per run) and the Mail account's provider (automatic: the connected one; or a registered provider by name, offered from their connect surfaces) for Settings → Config; MailProviderChoice — the same choice drawn in place of a mail list or thread refused provider-not-chosen (several accounts connected). The Mail cache, server half: the mail_* tables (one account, its mailboxes, cached thread summaries, per-query coverage and members), mail.threads served external — a window answered from coverage, else filled from the provider's date-ordered message list (cut at the coverage floor widened by the provider's declared clock slack, summaries fetched only when not cached, stale or missing the listed message), one sync step per account (coalesced: a read's catch-up, every change the provider's push signals, a 30 s tick while any mail view is subscribed and push is not live — the documented no-polling exception — and a 10-min job on main) applying the provider's changes since the cursor, re-checking locally maintained queries per message and re-listing the others, notifying open windows and relisting the mailbox counts, a reset marking everything stale — mail.account-status (connection, change signal — push state and whether the fallback ticks — last sync and its failure), refused typed when not connected / offline and not cached / a filter rule the provider cannot run — mail.mailboxes with the provider's counts, the eviction sweeps and the summary cap (least recently used out, threads no query holds first, a held one's query coverage cut back above it) — and triage (POST /api/mail/threads/apply): an op (Done, read / unread, labels, trash, spam, move to Inbox) written into the cache first (each message as the op leaves it, the locally maintained queries re-checked, the windows notified), then to the provider by the durable mail.apply-op job (serial, retried; given up, the threads re-read from the provider) — and label create (a / path, missing levels made), rename and delete.
- Web:
  - Contributes:
    - `ConfigV2.WebRegister` "mail-account"
    - `ConfigV2.WebRegister` "mail-cache"
    - `DynamicEnum.Options` "Mail provider"
    - `EmailFlow.Hop` "mailapp"
  - Uses:
    - `apps/mail/health.EmailFlow`
    - `apps/mail/provider.MailProviderConnect`
    - `apps/mail/provider.MailProviderUi`
    - `config_v2.ConfigV2`
    - `config_v2.useSetConfig`
    - `fields/date/format.useDateFormatter`
    - `fields/dynamic-enum/config.DynamicEnum`
    - `network/live.useLive`
    - `network/live/live-state.foldResource`
    - `primitives/css/center.Center`
    - `primitives/css/spacing.Stack`
    - `primitives/css/text.Text`
    - `primitives/css/ui-kit.Button`
    - `shell/health-report.HealthStatus`
    - `shell/health-report.ownFailure`
  - Exports (values):
    - `MailAppCalloutView`
    - `mailAppHop`
    - `mailHealthOf`
    - `MailProviderChoice`
- Server:
  - Contributes: 32 contributions — full list in [REFERENCE.md](./REFERENCE.md)
    - `resource.declare` ×8
    - `backup-data-exclusion` ×7
    - `change-feed-exclusion` ×7
    - `fork-data-exclusion` ×7
    - `ConfigV2.Register` ×2
    - `mail.enricher` "Attachments"
  - Uses: 21 symbols — full list in [REFERENCE.md](./REFERENCE.md)
    - `config_v2` ×3
    - `database` ×3
    - `infra/endpoints` ×2
    - `infra/jobs` ×2
    - `infra/retention` ×2
    - `network/live` ×2
    - `apps/mail/provider.MailProviders`
    - `database/sql-column.parsedJson`
    - `database/sql-projection.parsed`
    - `ids.externalIdColumn`
    - `infra/background/timer.defineTimer`
    - `network/live/change-feed.ExcludeFromChangeFeed`
    - `network/live/filter.readingKeySql`
  - DB schema: `plugins/apps/plugins/mail/plugins/cache/server/internal/tables.ts`
  - Exports (types):
    - `MailAttachmentRead`
    - `MailCache`
    - `MailEnricher`
    - `MailEnricherResult`
    - `MailFoldRule`
    - `MailRowDeriver`
    - `MailSender`
    - `MailThreadRead`
    - `MailThreadsCount`
  - Exports (values):
    - `_mailAccounts`
    - `_mailMailboxes`
    - `_mailQueries`
    - `_mailQueryMembers`
    - `_mailThreadBodies`
    - `_mailThreadEnrichments`
    - `_mailThreads`
    - `CACHE_TABLES`
    - `defineMailEnricher`
    - `defineMailFoldRule`
    - `defineMailRowDeriver`
    - `loadSummary`
    - `mailCache`
    - `mailCacheReads`
    - `MailEnrichers`
    - `MailRowDerivers`
    - `MailThreadUnavailableError`
    - `onMailThreadsChanged`
  - Register:
    - `defineJob('retention.mail_queries')`
    - `defineJob('retention.mail_threads')`
    - `defineTimer('mail.sync-tick')`
    - `defineJob('mail.sync-idle')`
    - `defineJob('mail.apply-op')`
  - Resources:
    - `mail.account-status` (push, notified)
    - `mail.correspondents` (push, notified, capped: MAIL_CORRESPONDENTS_MAX)
    - `mail.coverage` (push, notified)
    - `mail.mailboxes` (keyed)
    - `mail.mailboxes:rows` (keyed, point)
    - `mail.thread-enrichment` (push, notified)
    - `mail.threads` (keyed, window)
    - `mail.threads:groups` (push)
    - `mail.threads:rows` (keyed, point)
  - Routes:
    - `POST /api/mail/threads/apply`
    - `POST /api/mail/threads/apply-fold`
    - `POST /api/mail/labels`
    - `PATCH /api/mail/labels/:id`
    - `DELETE /api/mail/labels/:id`
- Core:
  - Uses: 29 symbols — full list in [REFERENCE.md](./REFERENCE.md)
    - `apps/mail/provider` ×6
    - `network/live/filter` ×5
    - `network/live` ×3
    - `fields/text/config` ×2
    - `packages/list-bound` ×2
    - `config_v2.defineConfig`
    - `fields/bool/config.boolField`
    - `fields/date/config.dateField`
    - `fields/dynamic-enum/config.dynamicEnumField`
    - `fields/int/config.intField`
    - `fields/json/config.jsonField`
    - `fields/string-list/config.stringListField`
    - `fields.nullable`
    - `infra/endpoints.defineEndpoint`
    - `packages/unreachable.UnreachableFailureSchema`
    - `tag-tree/engine.TagNameSchema`
  - Exports (types):
    - `MailAccountStatus`
    - `MailCorrespondent`
    - `MailCorrespondents`
    - `MailCoverage`
    - `MailDerivedRow`
    - `MailFoldSummary`
    - `MailLabelChange`
    - `MailMailboxRow`
    - `MailOpApplied`
    - `MailOpFacts`
    - `MailOpUndo`
    - `MailPrimaryAction`
    - `MailPushStatus`
    - `MailRowAttachment`
    - `MailThreadEnrichmentState`
    - `MailThreadOp`
    - `MailThreadPlace`
    - `MailThreadRow`
    - `MailThreadsRefusal`
  - Exports (values):
    - `applyMailFoldOp`
    - `applyMailOp`
    - `applyMailThreadOp`
    - `compareMailThreadPlaces`
    - `correspondentPrefix`
    - `createMailLabel`
    - `deleteMailLabel`
    - `inMailTrash`
    - `isMailRole`
    - `MAIL_CORRESPONDENTS_MAX`
    - `MAIL_DERIVED_COLUMNS`
    - `MAIL_DERIVED_OPS`
    - `MAIL_ROW_ATTACHMENTS_MAX`
    - `MAIL_THREADS_MAX_LIMIT`
    - `MAIL_THREADS_REFUSALS`
    - `mailAccountConfig`
    - `mailAccountStatus`
    - `MailAccountStatusSchema`
    - `mailboxViewFilter`
    - `mailboxViewIds`
    - `mailCacheConfig`
    - `mailCorrespondents`
    - `MailCorrespondentsSchema`
    - `mailCoverage`
    - `MailCoverageSchema`
    - `mailInboxView`
    - `MailLabelChangeSchema`
    - `mailMailboxes`
    - `MailOpAppliedSchema`
    - `mailOpColumns`
    - `mailOpLocked`
    - `mailOpMoves`
    - `MailOpUndoSchema`
    - `mailThreadEnrichment`
    - `MailThreadEnrichmentStateSchema`
    - `MailThreadOpSchema`
    - `mailThreads`
    - `PARENT_VIEW_INCLUDES_SUB_LABELS`
    - `primaryMailAction`
    - `undoMailOp`
    - `updateMailLabel`
- Cross-plugin:
  - Imported by:
    - `apps/deploy/site-messages/mail-flow`
    - `apps/mail/compose`
    - `apps/mail/facts`
    - `apps/mail/pins`
    - `apps/mail/reader`
    - `apps/mail/sorting`
    - `apps/mail/sorting/check`
    - `apps/mail/thread-chip`
    - `apps/mail/threads`
    - `apps/mail/trips`
    - `apps/mail/unsubscribe`
- Exemptions:
  - Exempts itself from: `timer/no-unlisted-timer` — `server/internal/sync.ts` (sanctioned)

<!-- AUTOGENERATED:END -->
