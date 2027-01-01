# mail/avatars

Sender pictures, as Gmail draws them: the person's photo from the user's
Google contacts, else the sender domain's brand logo (BIMI), else the
initials on their colour (`mail/shell`'s `initials` / `avatarColor`, drawn by
the caller). The thread list's row lead (`mail/threads`' `ThreadAvatar`) and
the reader's message avatar (`mail/reader`'s `Avatar`) both draw
`SenderAvatar`, passing their initials disc as the fallback.

## The read (`core`, `web`)

- **`mail.avatars`** — a lookup-only collection keyed by the address,
  lowercased (`mailAvatarKey`), read one avatar at a time
  (`useLive(mailAvatars, { id })`). Its row says all four states:
  - not found — never asked for;
  - found, `checkedAt` null — wanted, being resolved;
  - found, `attachmentId` set — the picture (`source`: `people` | `bimi`);
  - found, `attachmentId` null, `checkedAt` set — checked: there is none.
- **`SenderAvatar({ address, className, fallback })`**: the fallback
  (initials) until a picture is known and loaded, and when it would not load
  (`useImageLoad`). A row not found asks for its address once per page life
  through `POST /api/mail/avatars/want` (`wantMailAvatars`), batched per tick
  (`web/internal/want-queue.ts`, ≤ 100 a request). A row being resolved
  keeps its old picture, if any, until the new one lands.
- **Desktop only** (`needsMachine`): a host without the computer (the
  website's demo) has no Google connection nor DNS reader; the want answers
  unavailable and the initials stay.

## Resolving (`machine/`)

- **The want** records each address as a row with `checked_at` null (an
  address already known is left) and starts the work: the contacts sync
  when it never ran or last lacked consent, which then starts the drain;
  else the drain. At boot (`onReady`), addresses left wanted (a run that
  died, a restart) are started again: the browser never re-asks for a row
  it found.
- **The People index** (`mail.avatars.sync-contacts`, daily on main, and on
  the first want in a worktree): `people/me/connections` and
  `otherContacts` (people the user wrote to), every page, zod-parsed;
  each address of a person whose photo is their own (`default` is Google's
  lettered placeholder: none), the primary first, a contact's card before an
  other contact's. Stored whole in `mail_avatar_contacts`; every drawn
  address whose People photo it moves (new, changed, gone) is marked wanted
  again. **No consent** for the contacts scopes (`contactPhotosPermission`) is a
  normal state, recorded in `mail_avatar_sync`: People is skipped, BIMI still
  runs. So is an agent worktree central refuses (`checkout-refused`: auth's
  checkout access; the contacts scopes map to themselves in Google's
  read-only map, so a worktree gets them once central runs that code). The web half contributes it (`Auth.Permission`), so
  Settings → Accounts offers the grant. A grant re-syncs at once: the job is
  bound to auth's `auth.scopesGranted` event (`providerId: "google"`), which
  fires on the server of the tab the grant was made from — a grant from a
  worktree tab reaches main only on its next want or daily run (auth
  CLAUDE.md, "A grant is an event"). The otherContacts read asks for both
  the contact and profile sources (`sources` repeated), so a person the user
  only wrote to still brings their profile photo. **The People API turned
  off** in the OAuth client's Cloud project (`403 SERVICE_DISABLED`, read by
  `integrations/google-api` as `GoogleServiceDisabledError`) is a setup, not
  a failure: told to auth central (`reportServiceDisabled`), so the Accounts
  health row shows "Google needs setup: turn on People API" with the console
  link, recorded as `api-disabled`, BIMI still runs, no retry. The job is
  bound to `auth.serviceEnabled` (`people.googleapis.com`): the row's Check
  again re-syncs, and a sync People answers clears the record
  (`reportServiceAnswered`).
- **The People directory** (`mail_contacts`, the same sync's read, `names`
  asked for too): every address of every contact (`saved`) and other
  contact, photo or not, with the person's name (the primary one), a
  contact's card before an other contact's. Replaced by each sync (batches
  upserted, then the addresses no longer named deleted — no transaction).
  Served as **`mail.contacts`** (`{ prefix }`, lowercased by the caller): at
  most 8 whose address or a word of whose name starts with it, saved
  contacts first, automated addresses left out. Compose's recipient
  suggestions merge it with the cache's `mail.correspondents`. Empty until
  a sync with consent ran (main: daily; a worktree central refuses).
- **The drain** (`mail.avatars.resolve`, one pending run, serial, 4
  addresses a run): an address in the People index gets its photo (fetched
  at 96 px through Google's `=s<n>` suffix, only when its URL moved — the
  row keeps `source_url`). Otherwise its domain's **BIMI** logo: the TXT
  record at `default._bimi.<domain>` over DNS-over-HTTPS (`v=BIMI1; l=…`,
  `machine/internal/bimi.ts`), the SVG fetched through `safeFetch` (the URL
  is the sender's), `image/svg+xml`, ≤ 64 KB, and **refused unless a safe
  SVG Tiny PS** (no script, handler, foreign content or external reference:
  the attachment route serves it inline on the app's origin). A domain is
  resolved once and re-read after 30 days (`mail_avatar_domains`; DNS has no
  change signal). Free-mail domains have no record: a cached none.
- **A People photo always wins** over a logo: the sync marks an address
  whose contact gained a photo wanted again.
- **Failures**: a photo or logo the remote would not serve (a status, a
  type, a size, an unsafe SVG, an unreachable or private host) is logged
  and recorded as none — the next sync retries a contact's photo. A DNS
  error, a People API error (other than the API turned off) or a token
  failure other than consent throws
  (the job's retries, then reported).
- **Pictures are attachments** (`createAttachment`), each linked to the
  addresses drawing it (`mail_avatars_attachments`, `Attachments.defineLink`)
  — set on every resolve, so a replaced one goes to the orphan sweep. A
  domain's cached logo no address links any more may be swept: it is
  fetched again.

<!-- AUTOGENERATED:BEGIN — do not edit; regenerated by `./equin build` -->

## Plugin reference

- Description: Mail's sender pictures, web half: SenderAvatar — a sender's Google contact photo or their domain's BIMI brand logo in the caller's round box, the initials in its place while not known, when there is none or when it would not load (an address never asked for is asked for once, batched per tick); and the contacts permission in Settings → Accounts (under Google), so the Accounts pane offers the grant. Mail's sender pictures, server half: the mail_avatars table (one row per sender address Mail has drawn: its picture's attachment and source — people or bimi — and when it was resolved, null while wanted), mail_avatar_domains (each sender domain's BIMI logo, resolved once), mail_avatar_contacts (the People index: every contact address with a photo of its own) and mail_contacts (the People directory: every contact address with its name, served as mail.contacts — the ones matching a typed prefix, compose's recipient suggestions), mail_avatar_sync (the contacts sync's last outcome), the mail_avatars_attachments link (each address to its picture, so the attachments' orphan sweep keeps it), and mail.avatars served lookup-only by address.
- Web:
  - Contributes: `Auth.Permission` "Contact photos as sender pictures in Mail"
  - Uses:
    - `auth.Auth`
    - `infra/endpoints.FetchEndpoint`
    - `infra/endpoints.useAssetSrc`
    - `infra/endpoints.useFetchEndpoint`
    - `network/live.rowOrStale`
    - `network/live.useLive`
    - `primitives/css/ui-kit.cn`
    - `primitives/overlay/image-viewer.useImageLoad`
  - Exports (values): `SenderAvatar`
- Server:
  - Contributes:
    - `resource.declare` "mail.avatar-attachment-links"
    - `resource.declare` "mail.avatar-attachment-links:rows"
    - `resource.declare` "mail.avatars:rows"
    - `resource.declare` "mail.contacts"
    - `attachments.link` "mail_avatars"
    - `trigger` "mail.avatars.sync-contacts"
    - `trigger` "mail.avatars.sync-contacts"
  - Uses:
    - `database.db`
    - `database/sql-column.parsedText`
    - `infra/attachments.Attachments`
    - `infra/entities.defineEntity`
    - `network/live.serveCollection`
    - `network/live.serveValue`
  - DB schema:
    - `plugins/apps/plugins/mail/plugins/avatars/server/internal/schema-attachments.ts`
    - `plugins/apps/plugins/mail/plugins/avatars/server/internal/tables.ts`
  - Exports (types): `MailAvatarSyncOutcome`
  - Exports (values):
    - `_mailAvatarContacts`
    - `_mailAvatarDomains`
    - `_mailAvatars`
    - `_mailAvatarSync`
    - `_mailContacts`
    - `mailAvatarAttachments`
  - Resources:
    - `mail.avatar-attachment-links` (keyed)
    - `mail.avatar-attachment-links:rows` (keyed, point)
    - `mail.avatars:rows` (keyed, point)
    - `mail.contacts` (push, capped: MAIL_CONTACTS_MAX)
- Machine:
  - Uses: `infra/endpoints.implementMachine`
  - Register:
    - `defineJob('mail.avatars.sync-contacts')`
    - `defineJob('mail.avatars.resolve')`
  - Routes: `POST /api/mail/avatars/want`
- Core:
  - Uses:
    - `auth.defineOAuthPermission`
    - `fields.FieldsRecord`
    - `fields.fieldsToZodObject`
    - `fields.nullable`
    - `fields/date/config.dateField`
    - `fields/text/config.enumTextField`
    - `fields/text/config.textField`
    - `ids.externalIdField`
    - `infra/attachments.ATTACHMENT_LINKS_MAX`
    - `infra/attachments.attachmentLinkFields`
    - `infra/endpoints.defineEndpoint`
    - `infra/entities.entityRef`
    - `network/live.liveCollection`
    - `network/live.liveValue`
    - `network/live/query-resource.compositeKey`
    - `packages/list-bound.cappedList`
  - Exports (types):
    - `MailAvatar`
    - `MailAvatarSource`
    - `MailContact`
  - Exports (values):
    - `addressDomainOf`
    - `avatarColor`
    - `contactPhotosPermission`
    - `initials`
    - `MAIL_AVATAR_SOURCES`
    - `MAIL_AVATARS_WANT_MAX`
    - `MAIL_CONTACTS_MAX`
    - `mailAvatarAttachmentLinks`
    - `mailAvatarAttachmentLinksEntityRef`
    - `mailAvatarFields`
    - `mailAvatarKey`
    - `mailAvatars`
    - `MailAvatarSchema`
    - `mailAvatarsEntityRef`
    - `mailContacts`
    - `MailContactSchema`
    - `nameWords`
    - `wantMailAvatars`
- Cross-plugin:
  - Imported by:
    - `apps/mail/compose`
    - `apps/mail/reader`
    - `apps/mail/shell`
    - `apps/mail/threads`
  - Endpoint callers:
    - `cache`
    - `check`
    - `facts`
    - `gmail`
    - `pins`
    - `reader`
    - `sorting`
    - `unsubscribe`
- Exemptions:
  - Exempts itself from: `billing:no-content-fetch-to-service` — `core/internal/permission.ts`, `machine/internal/people.ts` (sanctioned)

<!-- AUTOGENERATED:END -->
