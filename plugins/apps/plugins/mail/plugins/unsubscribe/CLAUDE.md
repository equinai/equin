# mail/unsubscribe

Mail v2's Unsubscribe (design §7, task 9 of
[`research/2026-12-01-apps-mail-v2-sorting-bundles.md`](../../../../../../research/2026-12-01-apps-mail-v2-sorting-bundles.md)):
a plain hover button on a thread row, before Label, Delete and Done
(prototype proto-1795656296-rtsmk5, default variant). Not behind
`mail-sorting`: it reads only the list headers stage 0 put in the summary.

## What a row offers (`core`, `server/internal/deriver.ts`)

- The Mail cache's row deriver `unsubscribe` answers the carried
  `unsubscribe` column (`MailUnsubscribeOffer`, parsed by `offerOf`) from the
  thread's **newest received message outside Spam and Trash** (none for a
  thread in Spam or Trash: unsubscribing there confirms the address).
- **How** (`unsubscribeMethods`, best first): `one-click` — an `https:` URI
  and `List-Unsubscribe-Post: List-Unsubscribe=One-Click` (RFC 8058);
  `mailto` — an unsubscribe mail to the one address the URI names (its
  subject / body, else "unsubscribe"); `link` — an `http(s):` page only, which
  the user opens (the server never "visits" it: that is not an unsubscribe).
- **Who**: Mail sorting's sender key (`senderKeyOf`: the List-Id, else the
  address), so leaving one list shows on every row of it.
- **The hint** (`rarelyOpened`: ≥ 90% unread over ≥ 10 seen) is in the
  tooltip only ("you opened 1 of 26"). `mail_sender_opens` keeps each
  received message carrying `List-Unsubscribe` with whether it is unread,
  written by the deriver's `summarized` on every summary the cache stores —
  so a message read elsewhere counts once the next sync step re-reads it.
  Only what the cache has seen counts (no backfill).
- The web shows it on Inbox threads only, never on mail carrying a `code`
  or `alert` fact (prototype).

## The request (`server/internal/requests.ts`, wired in `server/internal/served.ts`)

Portable: the endpoints and the job are the server half's, so a browser
host (the website's demo) unsubscribes too. Only the one-click POST needs
the computer: it goes through the host's `MailUnsubscribe.OneClick`
transport (`machine/`: safe-fetch). A host with none refuses a one-click
sender up front (400); an unsubscribe mail goes through the account's own
provider (the demo's local provider stores it in Sent, delivered nowhere).
The request takes the best way the host can make (`unsubscribeMethods`, best
first): with no transport, a one-click sender that also offers a mailto is
left by mail.

- `POST /api/mail/unsubscribe { threadId }` re-reads the thread's summary
  (`mailCache.threadSummary`, never the row's client copy) and queues one
  (a partial unique index keeps one in flight per sender: two clicks at once
  answer the same request)
  `mail_unsubscribes` row (`queued`, `run_at` = now + compose's undo-send
  delay, Settings → Config `mail-compose`, 5 s) with a `mail.unsubscribe`
  job at `run_at`. A request for the sender still standing (queued, sending,
  done) is answered instead. A `link` sender is refused 400.
- `POST /api/mail/unsubscribe/:id/undo` → `undone`, or `too-late` once it is
  being made.
- **The job** (desktop: safe-fetch) claims `queued` → `sending`, then: the
  one-click POST (`List-Unsubscribe=One-Click`, form-encoded, SSRF-guarded,
  no cookies) — 2xx done, an address that is not public, or on a paid service's host, refused; 5xx / 408 / 429 retried; any other status means this URI does not
  take the POST (a sender listing RFC 8058 yet not serving it —
  report-1796914641-51d6b9: a 405 — or a dead per-message token) —
  recorded alone on the row (`one_click_refused`) before anything that can
  throw, and from then on that **URI** is never POSTed again (keyed by the
  URI, not the sender: a URI often carries a per-message token, so one
  refused says nothing of a newer message's): a retried run, a new request
  (`request` skips it) and the row (the deriver offers the next way) all take
  the message's next way. The run sends the message's unsubscribe mail
  instead when it offers one (the row stays the refused one-click, its
  `target` the refusal's key; a retry re-reads the same message into the
  same mail, looked up before any resend); else the request is `failed` and
  the row offers their page (`via: link`, "click to open their page"; the
  one-click URI is an https page itself) — the job succeeds (nothing of
  ours failed) and the bell says so. Known gap: that bell note is recorded
  after the row commits, so a throw there loses it (the row still says
  it). Or
  the mail, built by
  `packages/mime`, unsigned, under its own Message-ID
  (`<unsubscribe.<id>@<domain>>`), never twice (compose's rule:
  `send_attempt` is `unknown` from just before the provider call; a run
  finding it so looks the mail up — found, done; not yet, asked again later
  — and only a `not-sent` attempt is sent again; given up while `unknown`,
  the reason says it may have been sent). A run of an undone or
  re-made request does nothing. Given up: `failed` with the reason, a
  notification linking the thread; the row offers it again.
- Afterwards nothing is archived or marked Done.
- `mail_unsubscribes` is left out of worktree forks (`machine/`).

## Testing

`server/internal/requests.test.ts` on a throwaway database over the fake
provider — the one-click POST is a recorded fake, the mail goes to the
fake's outbox. **Never** click Unsubscribe on a real account to test.

<!-- AUTOGENERATED:BEGIN — do not edit; regenerated by `./equin build` -->

## Plugin reference

- Description: Mail's Unsubscribe, web half: the thread row's Unsubscribe hover action, before Label, Delete and Done (an Inbox thread whose newest received message offers List-Unsubscribe; never on mail carrying a code or a security alert) — one click and a toast with Undo, the request made by the server only once the undo window is over; a sender with no one-click way opens their page in a new tab; once asked a check (Undo while it waits, then Unsubscribed); the rarely-opened hint (≥ 90% unread over ≥ 10 seen: "you opened 1 of 26") in its tooltip only. Mail's Unsubscribe, server half: the mail_unsubscribes (each request: its sender, how — RFC 8058 one-click POST or an unsubscribe mail — and where it stands) and mail_sender_opens (each received message carrying List-Unsubscribe, read or not: the rarely-opened hint's counts) tables, and the Mail cache's row deriver answering every thread's carried unsubscribe column — how its newest received message's sender can be left (one-click, mailto, or only their page), the sender's seen / opened counts and its latest request's state. POST /api/mail/unsubscribe (a thread's sender left after the undo window — compose's undo-send delay — one standing request per sender) and its undo, and the mail.unsubscribe job that makes it: the one-click POST through this host's MailUnsubscribe.OneClick transport (the computer's; refused up front on a host with none, such as the website's demo), or an unsubscribe mail sent from the account through the provider (unsigned, looked up before any resend); given up, the row says why and a notification links the thread.
- Web:
  - Contributes:
    - `IdKinds.Kind` "munsub"
    - `ThreadItemActions` "unsubscribe" → `RowUnsubscribe`
  - Uses:
    - `apps/mail/threads.ThreadItemActions`
    - `ids.IdKinds`
    - `infra/endpoints.useFetchEndpoint`
    - `primitives/icon-button.IconButton`
    - `shell/notifications.useToast`
- Server:
  - Contributes:
    - `ids.kind` "munsub"
    - `mail.row-deriver` "Unsubscribe"
    - `mail.unsubscribe-one-click` "safe-fetch"
    - `fork-data-exclusion` "mail_unsubscribes"
  - Uses:
    - `apps/mail/cache.defineMailRowDeriver`
    - `apps/mail/cache.mailCache`
    - `apps/mail/cache.MailRowDerivers`
    - `config_v2.getConfig`
    - `database.db`
    - `database/sql-column.parsedText`
    - `ids.idColumn`
    - `ids.IdKinds`
    - `infra/endpoints.HttpError`
    - `infra/endpoints.implement`
    - `infra/jobs.defineJob`
    - `infra/jobs.NonRetryableError`
    - `shell/notifications.recordNotification`
  - DB schema: `plugins/apps/plugins/mail/plugins/unsubscribe/server/internal/tables.ts`
  - Exports (types):
    - `MailOneClickTransport`
    - `Unsubscriber`
    - `UnsubscriberDeps`
  - Exports (values):
    - `_mailSenderOpens`
    - `_mailUnsubscribes`
    - `createUnsubscriber`
    - `MailUnsubscribe`
    - `UnsubscribeRefusedError`
  - Register: `defineJob('mail.unsubscribe')`
  - Routes:
    - `POST /api/mail/unsubscribe`
    - `POST /api/mail/unsubscribe/:id/undo`
- Core:
  - Uses:
    - `ids.defineIdKind`
    - `ids.IdOf`
    - `infra/endpoints.defineEndpoint`
  - Exports (types):
    - `MailUnsubscribeId`
    - `MailUnsubscribeMethod`
    - `MailUnsubscribeOffer`
    - `MailUnsubscribeState`
    - `MailUnsubscribeVia`
  - Exports (values):
    - `isOneClickPost`
    - `listUnsubscribeUris`
    - `MAIL_UNSUBSCRIBE_STATES`
    - `MAIL_UNSUBSCRIBE_VIAS`
    - `mailUnsubscribeIdKind`
    - `MailUnsubscribeOfferSchema`
    - `offerOf`
    - `parseMailto`
    - `RARELY_OPENED_MIN_SEEN`
    - `RARELY_OPENED_UNREAD_SHARE`
    - `rarelyOpened`
    - `requestMailUnsubscribe`
    - `undoMailUnsubscribe`
    - `unsubscribeMethods`
- Cross-plugin:
  - Uses tokens: `ui/tokens/color-palette --success`

<!-- AUTOGENERATED:END -->
