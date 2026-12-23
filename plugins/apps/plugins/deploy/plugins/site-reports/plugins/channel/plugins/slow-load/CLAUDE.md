# slow-load

A site visitor's slow page load, as a report. The site's analytics already
measures every load (`analytics/collect`'s `load` on a hit), but a number in a
visit row reaches nobody; a report reaches the computer's Reports (through the
site's channel and intake, then the hourly mirror pull, `site-reports/import`).

**Site only.** It sits under `channel`, so `base-exclusions`
(`!apps.deploy.site-reports.channel.**`) keeps it out of every composition, and
the website names it. Main's own loads are slow-ops' `page-load`.

**One verdict per page load** (`web/components/slow-load-reporter.tsx`,
module-level state, so a remount never files twice), from the same milestones
analytics records — first byte, first contentful paint, ready (the later of
FCP and the route's content commit), ms from when the visitor could first see
the page (the navigation start, or a prerendered page's activation):

- ready at or past `SLOW_PAGE_LOAD_BAR_MS` (3 s, about equin.ai's 85th
  percentile) → reported, its `phase` the largest stretch (`server`,
  `first-paint`, `no-frame`, `app-ready`); judged once FCP is in, where paint is timed;
- hidden before ready after waiting the bar → `not-ready` (the visitor left or
  looked away; past 10 min it is clamped, not dropped);
- not visible at some instant before ready, and hidden before the bar → not
  waited (`background-load`). Counted as the intake's drop under that reason
  (channel's `countPageDrop`), never filed: its paint waited for the visitor.
- a page still prerendering → not judged yet (pending); once activated it is
  judged like any load, from its activation, and its payload's `shownAtMs`
  says when that was. A prerender ready when shown is fast; one still loading
  is the visitor's wait. Until 2026-12-01 every prerendered load was dropped
  (`prerendered-load`, still accepted by the intake from older tabs), so a
  prerender still loading at activation — Chrome prerendering equin.ai from
  the omnibox — was never reported.

**What the visitor could see is read from records that start with the page**
(boot-trace's `readPageShown`), never from the moment the reporter mounted:
the shell's inline first-hide record (`web-core`'s `index.html`, every
browser), Chromium's `visibility-state` entries (every one, not just the
first), and prerendering (`document.prerendering` / `activationStart`: the
shell's record and the visibility entries ignore the prerender's own hidden
state before activation). The
first version checked only the first visibility entry at mount and subscribed
to `visibilitychange` then — so a tab switched away during the seconds before
the app booted was judged on a first paint that came minutes later, when the
visitor returned (equin.ai, 2026-11-20: "ready after 261.2 s", "183.4 s").
The shell's record runs when the head parses, which a browser may do long
after the navigation: Safari parsed background tabs' documents ~87 s late, and
a page found hidden at that first look was taken as visible until then — three
background tabs filed as "not ready after 87 s", no file, no paint
(report-1796498138-4w0zgm, 2026-12-09). The record now says whether it ever
saw the page visible; one that never did counts as opened in the background
(Chromium's visibility entries still say exactly when). Cost: a non-Chromium
visitor who switched away before the page's head parsed (say, after watching a
slow first byte) is a background load, not reported — those browsers keep no
record of when it was hidden.

**Identity**: `<phase>:<mobile|desktop>` — at most ten rows on the site, each
counting every slow load of its kind; the latest sample is the row's payload
and path. **Payload**: the milestones, the bar, the coarse browser
(`coarseClient`: family and OS, never the user agent) and the network class
(`navigator.connection.effectiveType`, Chromium only), and where the first
byte went (`firstByte`: analytics' split — redirect/setup, DNS, TCP, TLS,
request → response, and the browser's own gaps between them, named by
position: before DNS, DNS→connect, connect→request — in the report's message) — nothing naming the
visitor. Lighthouse-style speed testers are bots at the intake
(`isBotUserAgent`), and automated browsers are dropped there too.

**Where a slow load's time went** (`split`, `core/internal/load-split.ts`;
read once, when the load is filed), up to ready or the hide. Read it in this
order. Which stretch: `codeRanMs` (the app's code had arrived), then
`contentMs` (the content committed; null with `waitingOn` = the boot step still
open), then the first paint — a paint long after `contentMs` is read from
`frameless`, the longest stretch with no frame drawn in between: its `freeMs`
(the thread free, every render-blocking file in; null in Safari, which does not
name those) is the browser's, and when that is the
load's largest stretch its phase is `no-frame`. The split is on the page's own clock
(navigation start); on a prerendered load (`shownAtMs` set) the milestones
count from the activation, so compare `contentMs − shownAtMs` with them, and
what ended before `shownAtMs` was the prerender's, not the visitor's. Then why:

- `documentEndMs` late → the HTML's own download;
- `lastFileEndMs` late → the files: `bytes` over that time bounds the
  visitor's bandwidth from below (cached and untimed files count 0);
  `inFlight` still loading when they stopped waiting; one file far past the
  others in `slowest` is a stalled request
  (`queueMs` connection or queue, `waitMs` server or a lost response,
  `downloadMs` the transfer);
- `mainThread.busyMs` large → the device running the code (Chromium only,
  null elsewhere). 0 means the Long Tasks API reported nothing, NOT an idle
  thread: a visitor's record said 0 through an 11.1 s silence the stall
  watchdog filed (report-1797989879-tsh42p, 2026-12-23), where the same cached
  load on a fast Mac has 0.8 s of them;
- `frameless.threadMs` large → the thread did not answer between the content
  and the paint, running code or stopped: seen by the page's own beat or by the
  browser's long tasks;
- `retries` → loads asked again after the page lost its reach;
- none of these → a boot step waited (`spans`), or a request still in flight
  (the browser times a request only once it ends).

Everything is cut at ready or the hide: a page hidden before it booted is
judged after, when the files the hide held up have ended, and their time away
is not the network's.

Files are named by path on the site's own origin only. The shell raises the
browser's 250-entry Resource Timing buffer (`RESOURCE_TIMING_BUFFER_SIZE`);
`filesTruncated` says it still filled. A page whose app never boots files
nothing: this reporter is part of the app.

Verify: `e2e/slow-load-reported.ts` (a throttled visitor load reports, an
automated one is counted as a drop), against a local website build or
`--url https://equin.ai`. `e2e/withheld-frames.ts`: a paint the browser held
back is `no-frame`, one our thread held back is not (local build only).

<!-- AUTOGENERATED:BEGIN — do not edit; regenerated by `./equin build` -->

## Plugin reference

- Description: A site page's slow load as a report: judged once per page load from the boot trace (first byte, first paint, the route's content commit) — judged only on what the visitor could see (boot-trace's readPageShown: a hide recorded from the navigation's start; a prerendered page judged from its activation, its times counted from then): ready at or past 3 s, or hidden before ready after 3 s — and filed through report() as slow-page-load with the coarse browser (family, OS) and network class only; a load hidden before the bar is no one's wait, counted as the intake's background-load drop (countPageDrop). Excluded from every composition (base-exclusions) under its parent channel; the website names it — elsewhere the app's own slow-ops page-load signal covers loads. The slow-page-load report kind on the site's server: the schema and fingerprint (one row per slowest stretch × phone or not) the site's intake identifies a visitor's slow load by.
- Excluded: yes
- Web:
  - Contributes: `Core.Root` → `SlowLoadReporter`
  - Uses:
    - `apps/deploy/site-reports/channel.countPageDrop`
    - `primitives/perfs/boot-trace.getBootTrace`
    - `primitives/perfs/boot-trace.readFirstByteSplit`
    - `primitives/perfs/boot-trace.readFramelessStretch`
    - `primitives/perfs/boot-trace.readOpenBootSpans`
    - `primitives/perfs/boot-trace.readPageShown`
    - `primitives/perfs/boot-trace.subscribeBootTrace`
    - `primitives/perfs/boot-trace.subscribePageShown`
    - `reports.report`
- Server:
  - Contributes: `report-kind` "slow-page-load"
  - Uses: `reports.ReportKind`
- Core:
  - Uses:
    - `apps/deploy/analytics/collect.FirstByteSplitSchema`
    - `apps/deploy/analytics/collect.StoredFirstByteSplit`
    - `primitives/perfs/boot-trace.BootSpan`
    - `primitives/perfs/boot-trace.connectionTimed`
    - `primitives/perfs/boot-trace.FirstByteSplit`
    - `primitives/perfs/boot-trace.FramelessStretch`
    - `primitives/perfs/boot-trace.LongTask`
    - `primitives/perfs/boot-trace.MAX_PROTOCOL_LENGTH`
    - `primitives/perfs/boot-trace.MODULE_EVAL_ID`
    - `primitives/perfs/boot-trace.PageShown`
    - `primitives/perfs/boot-trace.prerenderShownAtMs`
    - `primitives/perfs/boot-trace.RESOURCE_TIMING_BUFFER_SIZE`
    - `primitives/perfs/boot-trace.ROUTE_CONTENT_COMMIT_ID`
    - `primitives/perfs/boot-trace.shownForMs`
    - `primitives/perfs/boot-trace.waitedForMs`
    - `reports/main-thread-stall.StallClient`
    - `reports/main-thread-stall.StallClientSchema`
  - Exports (types):
    - `LoadMilestones`
    - `LoadSplit`
    - `LoadVerdict`
    - `SlowLoadPhase`
    - `SlowPageLoadPayload`
  - Exports (values):
    - `buildLoadSplit`
    - `CONNECTION_TYPES`
    - `judgeHiddenLoad`
    - `judgeLoad`
    - `judgeReadyLoad`
    - `SLOW_LOAD_PHASES`
    - `SLOW_PAGE_LOAD_BAR_MS`
    - `SLOW_PAGE_LOAD_KIND`
    - `slowPageLoadFingerprint`
    - `SlowPageLoadPayloadSchema`
    - `slowPageLoadSummary`
    - `withLoadSplit`

<!-- AUTOGENERATED:END -->
