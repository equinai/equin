# frame

The one framing primitive. **Every `<iframe>` in the app is one of its five
frames**, and `frame/no-raw-frame` (this plugin's `lint/`, `noDebt`) rejects a
raw `<iframe>`, `<frame>`, `<object>`, `<embed>`, a
`createElement("iframe")` or a `.srcdoc` / `.sandbox` write anywhere else.
`web/components/frames.tsx` is the one sanctioned file.

Why: untrusted active content must never run on an app origin. A frame on our
own origin — unsandboxed, or sandboxed with `allow-same-origin` (a no-op as a
boundary there) — IS the app: it sends the owner's credentials, so it is the
owner to every check of the HTTP edge, and it can reach `top`. Trust
boundaries, Phase 3 — design: [`research/2026-10-29-global-content-isolation.md`](../../../../../../research/2026-10-29-global-content-isolation.md).

| Frame | Takes | Sandbox | For |
|---|---|---|---|
| `ContentFrame` | a `ReadyContentUrl` (`useContentUrl(contentPath)`) | `allow-scripts allow-same-origin allow-forms allow-popups allow-modals` — on the content host's origin, never `top`'s | untrusted content: prototypes |
| `ForeignFrame` | a URL, classified by `classifyFrameUrl` | the third-party set (a player keeps its own storage) | a pasted embed |
| `InlineFrame` | an HTML string | opaque `srcdoc` — no `allow-same-origin`, ever | file-viewer HTML, mail bodies (`fit`) |
| `PdfFrame` | an `AssetPath` | none (the PDF viewer needs it) | file-viewer PDF |
| `AppFrame` | a namespace + an in-app path (never a URL) | none — it is the app | worktree preview, compare "Real app" |

`allow-same-origin` is spelled only for a URL the frame built (content) or
classified as another site (foreign).

**`InlineFrame scheme`** (required) — the colour scheme the document is drawn
in, set as the `<iframe>`'s `color-scheme`: a frame's `prefers-color-scheme`
follows its element's, i.e. the app's. A document drawn on a light ground the
caller paints (a mail body on white) would otherwise, in a dark app, follow
its own dark rules onto it (near-white text on white).

**`InlineFrame fit`** — a document laid out in the page's flow (a mail message
among others) is as tall as it is: the frame never scrolls, its height is the
document's root height, posted by a reporter script `fitDocument` (core)
places first under `script-src 'nonce-<per document>'`. It posts nothing
while the document is parsing (it runs before the body exists: the root
measures ~0 px, which cleared a fitted frame's pending size and let a swap
shrink towards it; task-1797551499-4s1a4k) nor while laid out nowhere; then
on `DOMContentLoaded`, every resize and `load`. The sandbox allows
scripts, the policy allows only the reporter: the markup's own scripts,
handlers and `javascript:` URLs stay blocked, so `fit` never takes the
`scripts` allowance (tsc). A caller's own policy must leave `script-src` to
this one (a second policy only narrows: its `default-src` would block the
reporter). A message counts only from the frame's own window, its height
clamped (`reportedFit`, `FIT_MAX_HEIGHT`). With `line={{ at, onTop }}`
(`at` an index into `html` where an element starts) the document also
reports that line's top: `fitDocument` puts a `<template>` carrying the
document's nonce there (no box, allowed anywhere, unforgeable by markup that
never saw the nonce) and the reporter reads, with the height, the top of the
first element laid out after it in document order (the parser may close the
marker's element first: a `<p>` left open before a `<blockquote>`) —
`"none"` once parsed with nothing after it — the place a caller clamping the
frame cuts it (Mail's quoted history, a peek over one frame of the whole
body). `line.hidden` hides everything after the line inside the document
(`visibility: hidden` from the root's layer, on the parent's word:
`FIT_LINE_HIDE_MESSAGE`, said again on every load): laid out as before, so no
height moves, but never focused, found by Find or read — clipped alone, a Tab
or a Find inside would scroll what the clamp cuts into view. The height is the root's, so
`fitDocument` sizes `html` and `body` by their content (`FIT_ROOT_STYLE`:
`height:auto`, no min / max) in a cascade layer declared first — an
`!important` in a layer beats every unlayered `!important`, inline styles
included, so the markup's own `html, body { height: 100% !important }`
cannot report the viewport back (0: the frame stayed 0 tall and a Mail
newsletter drew nothing, task-1796213258-ktvzo6). A caller's policy must
admit inline styles for it. The reporter also says what the reader does
inside the document (`FIT_INPUT_MESSAGE`, read by `reportedInput`: each
wheel with its deltas, each touch event with the first finger's place on the
SCREEN — the document moves with the page scrolling under the finger, so its
own client coordinates would not — and each scroll key): none of that input
reaches the page, while the scroll it makes does (the frame never scrolls
itself). The frame announces it on its element (reader-input's
`announceFrameInput`): the scrollers around it hear the reader, and the
wasted-scroll bounce (overscroll-hint) hears the gesture. A
frame that navigates away from its srcdoc (a link or refresh the caller let
through) is given its document back: no other page runs with its sandbox.

## Content: the content host

A route serving untrusted content declares `access: { content: "<reason>",
item: "<param>" }` (`infra/endpoints`, a GET only). Then:

- the gateway serves it only on `http://<item>.content.localhost:<port>/<ns>/api/…`
  (`gateway/content.go`): one origin per piece of content (`<item>`, the
  route param's value — a prototype's id), the namespace in the path. Stamped
  principal `content`; nothing but `/api/` routes; no `/ws`, no Service Worker
  scripts; `frame-ancestors` the app origins, `CORP: same-origin`;
- the socket host serves it only to the `content` principal — an app-origin
  request answers `403 content-only`, anyone else `403 cross-site-refused`
  (`framework/principal`'s gate);
- its `text/html` answers get the **frame agent** injected as the first script
  of `<head>` (`injectFrameAgent`, run by `endpoints`' handler brand for every
  content route — no route can forget it).

The client side: `contentPath(endpoint, params)` (`endpoints/core`) → an
opaque `ContentPath` (its `item` taken from the declaration's param, never a
caller's choice) → `useContentUrl` / `contentUrlOver(transport, …)` → a
branded `ReadyContentUrl` on the transport's `content` serving → `ContentFrame`.
`Transport.content` (`primitives/networking`) is `content-host` for the page's
own server (derived from `location`; `null` on a host that is no namespace) and
`same-origin` — with its declared reason — for an in-browser server (repo
fixtures, through its frame Service Worker), or `failed` when that Service
Worker did not start.

## The channel (`plugins/agent` — protocol and agent; `web/internal/channel.ts`)

The parent can no longer read the document, so it asks. On every `load`,
`ContentFrame` posts a `MessagePort` to the frame (target origin = exactly the
URL it framed) and hands `onChannel` a `FrameChannel`: `setVars`,
`setScreenHeight`, `dispatchResize`, `settle`, `measure`, `watchHeight` /
`unwatchHeight` (→ `height` events), `captureScroll` / `restoreScroll` /
`cancelRestore`, `clearStorage` (empty the origin's local and session
storage, before a restart), `startPick` / `stopPick` (→ `pickHover`,
`pickDone`, `pickCancel` events, `onPick`); plus `activity` events, re-fired on the frame element as
`FRAME_ACTIVITY_EVENT` (bubbling) for whoever watches for the reader's input.

- **Pick mode.** A loaded `ContentFrame` registers its frame with ui-context's
  pickable-frame registry (unless `pickable={false}` — a probe, a document
  loading behind the one shown), so the element picker can name an element
  inside it: hover boxes are mapped into the page through the frame's box and
  CSS scale, the descriptor is spelled by ui-context's formatter from the
  agent's parts, and `pickDocument(location)` names the document (default:
  its URL; a prototype passes its `proto-…?picks#scene` reference).

- **Every answer is untrusted data.** The agent shares a realm with the
  content, which can take the port and answer in its place. Replies are
  zod-parsed and bounded (`FRAME_REPLY_VALUES`); a message the protocol does
  not spell is ignored; nothing a reply says does more than lay a frame out.
- **Self-contained agent.** `installFrameAgent` is serialized with
  `toString()` into the content document, so it references nothing outside its
  body (the protocol id is passed in); `frame-agent.test.ts` holds it to that.
- A request unanswered in 10 s fails loudly (`FrameChannelError`, naming the
  likely cause: a document not served by a content route). One pending when
  its frame is replaced rejects with `FrameChannelClosedError` — an expected
  end a caller tells apart.

## Verification

`./equin run plugins/primitives/plugins/embed/plugins/frame/e2e/content-probe.ts`
mints a hostile prototype, opens it in this deploy's canvas and checks every
attack is denied from inside the content frame (top, owner API on both hosts,
sockets, scripting an app window, the app's storage, a Service Worker,
navigating the app), its own files and storage still work, the canvas reaches
it over the channel, a content route on the app origin is `403 content-only`;
the same reads from the app's own realm are the negative control. The gateway
must be the new one (`./equin start --force`).

<!-- AUTOGENERATED:BEGIN — do not edit; regenerated by `./equin build` -->

## Plugin reference

- Description: The one framing primitive — every <iframe> in the app is one of its five frames, and frame/no-raw-frame rejects one anywhere else. ContentFrame: untrusted content (an access: { content } route's document, an agent-written prototype) on the content host (<item>.content.localhost, one origin per piece of content, never an app origin), talked to over the frame agent's channel (FrameChannel: CSS vars, screen height, scroll capture/restore, heights, activity, pick mode — every reply untrusted data; a loaded ContentFrame registers as a pickable frame, so the element picker can name an element inside it). ForeignFrame: a pasted third-party URL, classified first (an equin page, the content host, this computer or a non-web scheme is refused). InlineFrame: an HTML string in an opaque srcdoc sandbox. PdfFrame: a served PDF asset. AppFrame: the app itself at an in-app path, on this origin or another namespace's.
- Web:
  - Uses:
    - `infra/endpoints.AssetSrc`
    - `infra/endpoints.ContentUrl`
    - `infra/endpoints.contentUrlOver`
    - `infra/endpoints.ReadyContentUrl`
    - `infra/endpoints.useAssetSrc`
    - `infra/launcher/gateway-port.usePagePort`
    - `primitives/dom/auto-scroll/reader-input.announceFrameInput`
    - `primitives/dom/element-size.SIZE_PENDING_ATTR`
    - `primitives/latest-ref.useLatestRef`
    - `primitives/networking.useTransport`
    - `primitives/ui-context.PickableFrame`
    - `primitives/ui-context.registerPickableFrame`
  - Exports (types):
    - `FrameChannel`
    - `FrameLocation`
    - `FramePickDocument`
    - `InlineFrameAllowance`
    - `InlineFrameLine`
    - `InlineFrameScheme`
  - Exports (values):
    - `AppFrame`
    - `ContentFrame`
    - `ForeignFrame`
    - `FRAME_ACTIVITY_EVENT`
    - `FrameChannelClosedError`
    - `FrameChannelError`
    - `InlineFrame`
    - `PdfFrame`
    - `useContentUrl`
- Core:
  - Uses:
    - `infra/namespace.isContentHost`
    - `infra/namespace.namespaceFromHost`
  - Exports (types):
    - `FitInput`
    - `FitReport`
    - `FrameUrlClass`
  - Exports (values):
    - `classifyFrameUrl`
    - `FIT_HEIGHT_MESSAGE`
    - `FIT_INPUT_MESSAGE`
    - `FIT_LINE_HIDE_MESSAGE`
    - `FIT_MAX_HEIGHT`
    - `fitDocument`
    - `mintNonce`
    - `reportedFit`
    - `reportedInput`
- Cross-plugin:
  - Imported by:
    - `apps/deploy/analytics/sessions`
    - `apps/mail/reader`
    - `apps/projects/play`
    - `apps/prototypes/canvas`
    - `apps/prototypes/compare/route`
    - `apps/prototypes/present`
    - `apps/website/promo-film/circle`
    - `conversations/conversation-view/open-app`
    - `page/embed`
    - `page/prototype`
    - `primitives/file-viewer`
    - `primitives/file-viewer/office`
    - `primitives/file-viewer/pdf`
- Exemptions:
  - Exempts itself from:
    - `frame/no-raw-frame` — `web/components/frames.tsx` (sanctioned)
    - `namespace:no-hand-built-url` — `core/classify-url.ts` (sanctioned)
  - Exempted by:
    - `companions/browser-extension` (0 debt)
    - `primitives/embed/frame` (0 debt)
- Sub-plugins:
  - **`agent`** [exempt] — The content-frame channel's protocol and its frame agent: the script injected into every content document, answering the parent's closed set of requests over a MessagePort.

<!-- AUTOGENERATED:END -->
