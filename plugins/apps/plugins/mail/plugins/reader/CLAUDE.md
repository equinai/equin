# mail/reader

Reading a thread (design §3–4 of
[`research/2026-11-26-apps-mail-on-demand-cache-provider.md`](../../../../../../research/2026-11-26-apps-mail-on-demand-cache-provider.md),
step 5). The threads plugin opens it beside the list (`/mail/thread/<id>`,
`threads/web/panes.tsx`); this plugin draws the thread and serves what it loads.

## `mail.thread` (`core`)

One thread by id, served from the Mail cache (`cache/server`'s
`mailCache.thread`): its stored body while that body holds exactly the
thread's messages, else fetched from the provider (the read stays loading).
NOT cache-only: any thread id is read, listed or not. Re-pushed when the cache
learns the thread moved (`onMailThreadsChanged`: read elsewhere, relabelled, a
reply). Refused `gone`, `not-connected` (the provider's connect surface) or
`offline-not-cached`. The reader itself writes nothing: the thread pane
(`threads/web/panes.tsx`) marks the thread read on open and puts its triage
in the header (`ThreadReader`'s `tools`).

## Safe HTML (`server/internal/render.ts`, `web/internal/mail-frame.ts`)

- **The frame is the boundary.** Each HTML body is its own
  `InlineFrame fit` (`primitives/embed/frame`): an opaque origin, as tall as
  the message, its only script the frame's nonce'd height reporter — the
  body's own scripts, handlers and `javascript:` never run. The page frames
  the body under the **mail policy**: images only from this server's
  `/api/mail/` routes or `data:`; inline styles and `data:` fonts; no
  stylesheet, font, media, frame, object, form, worker, connection or base.
- **The server's rewrite keeps mail working inside that policy**, not safe:
  remote `<img>`, `background` and inline-style `url()` through the image
  proxy (decided: load by default — the sender never sees the reader's
  address, tracking pixels still fire), `cid:` images as tokens
  (`inlineImageToken`, the message's `inlineImages`), `http(s)`/`mailto`
  links to a new tab
  (`allow-popups-to-escape-sandbox`) — a URL the sender wrote as bare text
  (Outlook's Teams invite) made a link first (`html-decode`'s
  `linkifyBareUrls`), as Gmail shows it. A plain-text body (no HTML part) is
  drawn as text with its URLs links to a new tab (`html-decode`'s
  `findBareUrls`: the same matching and trimming). It cuts what the policy cannot: a
  `<meta http-equiv="refresh">`, `<link>` prefetches, `<base>`. An image in a
  `<style>` block is not rewritten: the policy blocks it.
- **Inline images are the page's to resolve** (`web/internal/inline-images.ts`):
  a route written into the body would load from the PAGE's server, which an
  in-browser host is not. On the page's own server each token becomes the
  inline-part route's URL; under a transport no URL reaches (the website's
  demo) the parts are read live as `data:` URLs (`mail.inline-images`,
  immutable) and the frame's policy admits `data:` images only — the frame,
  an opaque origin, cannot load the page's blob URLs. Attachments are
  `useAssetSrc` (a blob URL there).
- **The frame's requests are anonymous** (opaque origin), so the image and
  inline-part routes are public — each URL carries this server's HMAC of what
  it names (`server/internal/sign.ts`, a key per process: a restart re-renders
  every open body). Only a URL the server wrote into a body it rendered is
  served. The image proxy is SSRF-guarded (`infra/safe-fetch`), images
  only, 10 MB: a declared `image/*` as declared, else the raster type its
  bytes begin with (`machine/internal/sniff.ts` — hosts send real images as
  `application/octet-stream` or with no type). Every failure is an
  `ImageRefusal` (`unsigned`, `blocked` → 403; `upstream-status`,
  `upstream-unreachable`, `upstream-not-image` — a 2xx JSON / HTML error
  body —, `too-large` → 502), a 502 logged with the image's host in the
  `mail-image-proxy` channel (a 502 is not in `http-refusals`; a 403 is) and answered
  as a broken-image box (an SVG with no size of its own, filling the
  `<img>`'s declared box — a 1×1 pixel stays 1×1, an undeclared one is
  300×150), so the reader sees an image is missing. It is the reader's `machine/` half (`safeFetch` resolves
  through `node:dns`), declared `needsMachine` ("Loading remote images"), so
  the server half stays portable: a browser host (the website's demo) serves
  the thread, its `cid:` parts and attachments, and refuses the proxy.
- **Every answer is untrusted bytes on the app's origin**: `nosniff`, a
  `sandbox` policy, and anything a browser would render as a page (HTML, SVG,
  …) served as a download.

## Attachments

`GET /api/mail/attachment/:threadId/:messageId/:partId` (owner): served as
itself (images, SVG under the sandbox policy, PDF, text, audio, video) or as a
download (`?download=1`, and every other type). The type is
`attachmentType` (core): the declared one, or — when the sender declared none
or a generic one (`application/octet-stream`, as many clients send a PDF) —
the one its file name says. The route serves by it and the chip chooses by
it, so a PDF sent as bytes still opens in the PDF view.

The reader opens a file in the app, never in a browser tab
(`AttachmentChip`, `web/internal/attachment-file.ts`):

- an image type the route serves as itself → an `AssetThumbnail` chip: the
  image viewer, the thread's images one gallery (`ImageGallery` around the
  thread);
- any other file → the attachment pane beside the thread,
  `/mail/attachment/<thread>/<message>/<part>` (`web/panes.tsx`): the file viewer
  over the route's bytes as an `AssetFile` with `trust: "untrusted"` (an HTML
  file runs no script, fetches nothing and opens its links in a tab; a
  markdown file's images show as their alt text), its renderer tabs in the
  header. A file it has no preview of (a legacy .doc, a ZIP) is the
  viewer's own "No preview for … files" with its Download — never a download
  straight from the chip, so every file opens the same way (task-1797535076-63ktm3);
- an attached message (a forwarded mail: `message/rfc822`, `.eml` —
  `isAttachedMessage`) → the same pane, drawn as the reader draws a message
  (`Message`, open: who, when, its body framed under the mail policy, its own
  files).

A list row's file chip (`MailFileChip`, the threads list) opens the same pane
alone beside the list — not the thread too: the chip is a way to the file,
the row the way to the thread (an image too: the row has no gallery, the file
viewer draws it).

### Attached messages (`core/internal/attached.ts`, `server/internal/message.ts`)

An attached message is addressed as a message of its own:
`<outer message>~<part>` (`attachedMessageId`), nested as deep as the mail is
— its own parts numbered by their order in it (`0`, `1`, …). So everything
reached by (thread, message, part) reaches it through the same routes:
`readPart` reads a nested part from the holding part's bytes, parsed
(`packages/mime`'s `parseMimeMessage`); `mail.message` (`readMessage`) serves
any message — the thread's own from the cache, an attached one parsed — as a
`ReaderMessage`, rendered and signed like the thread's. The attachment pane
reads `mail.message` for the file it shows.

Each chip has a Download beside it: a file other than an image is one split
outlined control at the `xs` density (the file · its Download, as in the Mail
prototype), so its label is the caption rung of the message's header and not
body text. Read through the subtree's transport, so
the in-browser host serves all three. Parts are kept in `infra/attachments` under a name-derived UUID
(v5 of thread, message and part): the next open reads them from there. Unlinked,
the attachments sweep reclaims them after an hour; the open after that fetches
them again.

## The pane (`web/components/thread-reader.tsx`)

The prototype's reading pane. Its header is the subject itself, with no rule
under it: the caller's `lead` (the pane's ←, only while it lies over the
list), the subject — wrapped over as many lines as it needs, never cut, as
Gmail does; no message count — with Copy thread ID after its last word, then
the caller's `tools` (triage, then ×), level with the subject's first line
(`FirstLine`). Then the messages oldest first — the last and the unread ones
open, the others folded (a click opens one). A message that arrives while
the thread is open (a reply just sent, one received) opens, and the last is
always open (it has no fold; `web/internal/folds.ts`). The caller may `hide`
messages it draws itself and add a `tail` after the last one (the thread
pane: compose's sends on their way, in place of the draft each mirrors).
A folded message is the open
one's header (the same 32px avatar, name and time, its first line where the
addresses go), so opening it adds the body under a header that does not move.
Both are one component (`Message`, `folded`): opening and folding are two
swaps of the collapsible primitive's `FoldSwap`, each on one clock — the body
with the folded files row under the header (`PinnedFold closed`), and the
header's second line between the message's first line and its addresses. A
body whose frame has not reported its height yet holds the files row's height
until it has (`SIZE_PENDING_ATTR`), never shrinking first.
An open message's header is pinned (`Sticky`, masked with the pane's card
tone) while its body scrolls under it, until the next message pushes it away.

**The thread's scroller is owned** (its `<Scroll>`, auto-scroll's scroll
owner; task-1797374169-4kx109): what the reader pressed does not move. A
header pressed to open or fold its message stays where it was pressed, the
body unfolding under it or folding away into it; a header pressed partly
above the pane comes down once to where it pins. No fold here says what to
keep — opening a message also closes its header's preview line (then a
`FoldMotion`, now one side of a `FoldSwap`), which the old per-fold hold took for a shrink and anchored
wrongly, so the body unfolded out of view (bug 2 of 2026-12-15). Not kept
across a page reload while owned: the owner's offset mode is plan task 10
(task-1797374198-sf7e7t).

An HTML body that paints colours of its own (a `<style>` sheet, a colour or
background attribute or inline style — `paintsOwnColours`,
`server/internal/history.ts`) is framed on a white page of its own, as it was
written for; one that paints none (a message typed in a mail client, Mail's
own) is framed in the app's theme — its scheme, its body text's colour and
font, on a transparent ground (`MailFramePage`, `web/internal/mail-frame.ts`)
— so it reads like a text body, which is text. Each message lists its files.

The quoted history a body ends with is folded behind a "…" button, as Gmail
does (`historyAt`, an index into the shown body): in HTML the outermost
trailing `gmail_quote` / `yahoo_quoted` / `<blockquote>` with nothing drawn
after it (`html-decode`'s `trailingElementStart`) — a `gmail_quote` holding
no `<blockquote>` is a forward and stays; in text the trailing `>` lines with
their "On … wrote:" / "Le … a écrit :" line. Never a body that is only
history. An HTML body is ONE frame of the whole body, folded by a peek
(`FoldMotion peek peekEdge="cut"`) at the line its document reports the
history starts at (`InlineFrame fit line`, the history's index found in the
framed document by resolving the body in two halves); "…" unfolds it. While
it rests closed the history is hidden inside the frame (`line.hidden`: no
Tab, Find or screen reader reaches it); a frame that lays out nothing after
the line draws the whole body with no "…". Never
two frames swapped: the whole one was 0 px until its document reported, so
the swap shrank first and "…" rose up to 110 px (report-1797546289-kp5nv1).
`mail/thread-quoted` (short: the pane does not scroll) and
`mail/thread-quoted-long` (scrolled) are its exhibits, with
`mail/thread-quoted-text` (a plain-text reply's `>` history), pressed by
`anchor-invariant.ts`' `mail-quoted-*` cases. The thread ends with the caller's `footer` (the
thread pane passes compose's reply box), and the caller's `labels` sit at the
top of the thread (the thread pane passes the thread's label chips).

### Without an account: the `mail/thread` exhibit

`ThreadReader` reads the thread live and hands it to `ThreadReaderFrame`,
which draws a given `ResourceResult<ReaderThread>`. The exhibit
(`exhibits/internal/thread.tsx`) hands it a static five-message text thread,
sized to overflow a 963 px pane by a little:
`/debug/exhibit-stage/mail/thread`. `dom/auto-scroll/e2e/anchor-invariant.ts`
drives it (its scroller owned, as in the app).

`mail/thread-html` (`exhibits/internal/html-thread.tsx`) is one HTML
message several screens tall: a framed body filling the pane.
`e2e/wheel-over-body.ts` wheels over it — input over a frame goes to the
frame's document, and the owned scroller must still take the scroll for the
reader's (task-1797527454-mppq2r: it wrote every notch back).

## Emoji reactions (`server/internal/reactions.ts`)

A Gmail email reaction is a reply whose `multipart/alternative` carries a
`text/vnd.google.email-reaction+json` part (`{"version":1,"emoji":"❤️"}`)
beside a text fallback ("X reacted via Gmail"). The provider reads that part
as the message's `reaction` (provider core's `parseReactionPart`), and
`mail.thread` folds each reaction message onto the message its `In-Reply-To`
names (`foldReactions`): listed there as `reactions`, drawn as one chip per
emoji with its count (who, on hover; ringed when the account reacted), never
as a message of its own. A reaction to a message not in the thread stays a
message. Reading only: sending a reaction is not built.

## Who sent it (`web/internal/recipients.ts`)

The open message's header: the sender's name, then "via <domain>" when
another organisation sent it for them (`sentVia`, Gmail's rule): the first
DKIM signer when no signature is of the From's own organisation (a
sub- or parent domain counts as its own: `orgDomain`), else — no signature
known — the `Sender` header's domain when it is another organisation's.
Never on the account's own mail. The address panel adds a "Sent by" row
(the Sender address, else the domain, "on behalf of" the From's
organisation). Prototype proto-1795656296-rtsmk5, "Sender cases".

## Measuring

`e2e/open-speed.ts` (manual: a connected account): time from a row's click to
the painted body, prefetched vs cold.

<!-- AUTOGENERATED:BEGIN — do not edit; regenerated by `./equin build` -->

## Plugin reference

- Description: The Mail reader, web half: ThreadReader — one thread (mail.thread) as the reading pane draws it: a header that is the subject (wrapped, never cut, Copy thread ID after it, the caller's tools level with its first line), every message oldest first (the last and the unread open, the rest folded under the same header an open one has), an HTML body in a fitted InlineFrame (an opaque origin, as tall as the message, under the mail policy: images only through this server's proxy and inline-part routes, no script of the body's, no form, frame or font load), a text body as text, each message's files: an image as a thumbnail chip opening the image viewer (the thread's images one gallery), any other file opening the attachment pane beside the thread (/mail/attachment/<thread>/<message>/<part>: the file viewer over the attachment route's bytes as an untrusted endpoint-served file, its renderer tabs in the header — a file it cannot preview, such as a ZIP, shown as No preview with its Download) — each with a Download beside it. Opening marks nothing read. MailFileChip — one file as a list row names it (paperclip and name), opened in the attachment pane alone beside the list. The Mail reader, server half: mail.thread — one thread from the Mail cache (its stored body while it holds the thread's messages, else fetched from the provider), every HTML body rewritten to work inside the reader's frame policy (remote images through the image proxy (machine/), cid: images through the inline-part route, links opening a tab, refreshes and link prefetches cut), re-read when the cache learns the thread moved; mail.message — one message of a thread or one attached to another (a forwarded mail, message/rfc822, addressed <message>~<part> and parsed from that part, its own parts served through the same routes) — and the routes the reader loads mail through: the signed inline-part route the opaque-origin frame reaches (public, each URL an HMAC of what it names), and the attachment route (open or download), both parts kept in infra/attachments under a name-derived id.
- Web:
  - Slots: `mail-attachment.actions`
  - Slot contributors:
    - `mail-attachment.actions` ← `apps.mail.reader`
    - `mail-attachment.actions` ← `primitives.pane`
  - Contributes:
    - `Pane.Register` "mail-attachment"
    - `mail-attachment.actions` "renderer-expand" → `MailAttachmentExpand`
    - `mail-attachment.actions` "renderer-tabs" → `MailAttachmentTabs`
  - Uses: 60 symbols — full list in [REFERENCE.md](./REFERENCE.md)
    - `primitives/pane` ×7
    - `network/live/live-state` ×5
    - `primitives/file-viewer` ×5
    - `primitives/collapsible` ×4
    - `primitives/css/ui-kit` ×4
    - `primitives/css/spacing` ×3
    - `infra/endpoints` ×2
    - `primitives/css/rigid` ×2
    - `primitives/css/row` ×2
    - `primitives/css/text` ×2
    - `primitives/hover-reveal` ×2
    - `primitives/overlay/image-viewer` ×2
    - `apps/mail/avatars.SenderAvatar`
    - `apps/mail/cache.MailProviderChoice`
    - `apps/mail/provider.MailProviderConnect`
    - `fields/date/format.useDateFormatter`
    - `network/live.useLive`
    - `primitives/copy-to-clipboard.useCopyToClipboard`
    - `primitives/css/center.Center`
    - `primitives/css/cluster.Cluster`
    - `primitives/css/fill.Fill`
    - `primitives/css/line.Line`
    - `primitives/css/placeholder.Placeholder`
    - `primitives/css/scroll.Scroll`
    - `primitives/css/theme-boundary.useColorScheme`
    - `primitives/css/yield.yieldClass`
    - `primitives/embed/frame.InlineFrame`
    - `primitives/icon-button.IconButton`
    - `primitives/link-gesture/new-tab.newTabAnchorProps`
    - `primitives/loading.Loading`
    - `primitives/networking.useTransport`
    - `ui/icons.Icon`
  - Exports (values):
    - `MailFileChip`
    - `ThreadReader`
- Server:
  - Contributes:
    - `resource.declare` "mail.inline-images"
    - `resource.declare` "mail.message"
    - `resource.declare` "mail.thread"
  - Uses:
    - `apps/mail/cache.mailCache`
    - `apps/mail/cache.mailCacheReads`
    - `apps/mail/cache.MailThreadRead`
    - `apps/mail/cache.MailThreadUnavailableError`
    - `apps/mail/cache.onMailThreadsChanged`
    - `infra/attachments.attachmentReads`
    - `infra/attachments.getAttachment`
    - `infra/attachments.importAttachment`
    - `infra/attachments.readAttachmentBytes`
    - `infra/endpoints.endpointPath`
    - `infra/endpoints.rawEndpointHandler`
    - `network/live.serveValue`
  - Exports (values):
    - `refused`
    - `UNTRUSTED_HEADERS`
    - `verifyMail`
  - Resources:
    - `mail.inline-images` (push, notified, capped: MAIL_INLINE_IMAGES_MAX)
    - `mail.message` (push, notified, whole: the DKIM signatures of one message: one or two, whole: the mailboxes one message is in: a handful of labels, whole: the inline images of one message's body, as its parts list them, whole: one message's attachments, as the provider lists them, whole: reaction messages of one thread, itself capped at READER_MESSAGES_MAX, whole: one message's own address header, as the sender wrote it)
    - `mail.thread` (push, notified, whole: the mailboxes one thread is in: a handful of labels, capped: READER_MESSAGES_MAX, whole: the DKIM signatures of one message: one or two, whole: the mailboxes one message is in: a handful of labels, whole: the inline images of one message's body, as its parts list them, whole: one message's attachments, as the provider lists them, whole: reaction messages of one thread, itself capped at READER_MESSAGES_MAX, whole: one message's own address header, as the sender wrote it)
  - Routes:
    - `GET /api/mail/inline/:sig`
    - `GET /api/mail/attachment/:threadId/:messageId/:partId`
- Machine:
  - Uses: `infra/endpoints.machineHandler`
  - Routes: `GET /api/mail/image/:sig`
- Core:
  - Uses:
    - `infra/endpoints.blob`
    - `infra/endpoints.defineEndpoint`
    - `infra/paths/file-systems.contentTypeOf`
    - `network/live.liveValue`
    - `packages/list-bound.cappedList`
    - `packages/list-bound.wholeList`
  - Exports (types):
    - `MailThreadRefusal`
    - `ReaderAttachment`
    - `ReaderInlineImage`
    - `ReaderMessage`
    - `ReaderReaction`
    - `ReaderThread`
  - Exports (values):
    - `assertThreadMessageId`
    - `attachedMessageId`
    - `attachedMessageParent`
    - `attachmentType`
    - `inlineImageToken`
    - `isAttachedMessage`
    - `MAIL_INLINE_IMAGES_MAX`
    - `MAIL_THREAD_REFUSALS`
    - `mailAttachment`
    - `mailImageProxy`
    - `mailInlineImages`
    - `mailInlinePart`
    - `mailMessage`
    - `mailThread`
    - `READER_MESSAGES_MAX`
    - `ReaderAttachmentSchema`
    - `ReaderInlineImageSchema`
    - `ReaderMessageSchema`
    - `ReaderReactionSchema`
    - `ReaderThreadSchema`
- Cross-plugin:
  - Uses tokens:
    - `ui/tokens/color-palette --border`
    - `ui/tokens/color-palette --card`
    - `ui/tokens/color-palette --faint-foreground`
    - `ui/tokens/color-palette --foreground`
    - `ui/tokens/color-palette --muted-foreground`
    - `ui/tokens/color-palette --primary-text`
    - `ui/tokens/color-palette --ring`
    - `ui/tokens/color-palette --success`
    - `ui/tokens/color-palette --warning`
    - `ui/tokens/density --space-2xs`
    - `ui/tokens/density --space-sm`
    - `ui/tokens/density --space-smd`
    - `ui/tokens/density --space-xl`
    - `ui/tokens/density --space-xs`
    - `ui/tokens/density --space-xsm`
    - `ui/tokens/shape --radius`
    - `ui/tokens/shape --spacing`
    - `ui/tokens/type-scale --font-weight-medium`
    - `ui/tokens/type-scale --font-weight-semibold`
  - Imported by:
    - `apps/mail/facts`
    - `apps/mail/sorting/check`
    - `apps/mail/thread-chip`
    - `apps/mail/threads`
    - `apps/mail/trips`
- Exemptions:
  - Exempts itself from: `billing:no-undeclared-host` — `machine/internal/image.ts` (sanctioned)

<!-- AUTOGENERATED:END -->
