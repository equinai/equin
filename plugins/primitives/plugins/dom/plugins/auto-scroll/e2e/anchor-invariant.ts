/**
 * The scroll invariant, in a real layout: **what the reader pressed does not
 * move, within the content's edges.** Scroll a pane, press a fold trigger (a
 * message header, a section header, Show fewer, a row's Done) with real mouse
 * input, then sample the pressed element's on-screen top every frame for
 * 500 ms: it must stay within one device pixel of where it was pressed — but
 * at the scroller's end, where the content no longer reaches (a fold at the
 * end shrinking below it, a thread too short to scroll unfolding above it),
 * it slides down with the content, never back up, and at its top, where
 * content shrinking above it takes it up; and the scroller is never
 * scrolled past its content's end (no room under it). A pressed element that
 * leaves (a Done row) is replaced by the row before it, which must stay.
 * Opening a message must also leave the start of its body under its header,
 * on screen.
 *
 * Exhibits, no account and no writes:
 *  - `mail/thread` (apps/mail/reader): a static five-message thread, the
 *    first folded and long, the rest open, at 1728×963 — the shape of the
 *    two Mail bugs of 2026-12-15 (task-1797360286-y5s26r);
 *  - `row-fold/scroller-folds` (virtual-rows/row-fold): a collapsible
 *    section at the end of a scroller, "Show fewer" below its rows, a flat
 *    list row leaving (Done);
 *  - `image-viewer/grid` (overlay/image-viewer): the viewer's grid of sixty
 *    images, its tile size changed by a ⌘-wheel over a tile — a gesture that
 *    is no press: the tile under the pointer (`actOn`) must not move
 *    (plan task 6, task-1797374178-wrtolm);
 *  - `virtual-rows/owned-window` (virtual-rows): windowed rows in owned
 *    scrollers — a group folded mid-list and at the end, every row above
 *    the pressed one growing, two folded groups opening above the reader
 *    (plan task 7, task-1797374184-p7ye8m). These cases also check every
 *    painted frame for a blank band (viewport inside the rows' region that
 *    no row covers), and `window-wheel-up` wheels up through rows never
 *    drawn: the first row on screen must move by exactly each wheel step;
 *  - `ui-kit/popover-scroller` (ui-kit): a popover's own panel as the
 *    scroller, Show fewer at its end dropping the rows above it.
 *  - `pages/long-page` (apps/pages/page-tree): the Pages editor on a long
 *    page in memory, in an owned scroller — a toggle opened and closed
 *    mid-page by its chevron, and one closed at the page's end (task 11
 *    stage 2b, task-1797538734-sz12w0); `editor-reload` reopens it.
 * Each case runs at deviceScaleFactor 2 and 1, on a fresh page. One more
 * case, `mail-reload`, is not a press: the owned thread scrolled, then the
 * page reloaded, must reopen at the saved offset and hold it (the reload
 * keep hands it to the owner's offset mode).
 *
 * Each frame is read as PAINTED, through after-layout's painted-frame watch
 * (`installPaintedFramesOnPage`: measured in its rendering step after the
 * step's last ResizeObserver callback, handed over after the paint), so a
 * scroll owner's correction of a frame counts in that frame and nothing a
 * later task lays out does. The baseline is the last frame painted before
 * the press. Green at 1x and 2x since the Mail thread is
 * owned and folds stopped compensating the scroll (plan task 5,
 * task-1797374169-4kx109). The same sampler on that build with the owner
 * switched off is red on mail-open-first and show-fewer (see that task's
 * report): it still catches the bugs it was written for.
 *
 * A header pressed while partly above its scroller may come down ONCE to
 * where it pins (an opened message's header is sticky), then hold.
 *
 * On failure each case prints the pressed element's displacement per frame
 * (px, from the pointerdown) and the scroller's scrollTop per frame.
 *
 *   ./equin run plugins/primitives/plugins/dom/plugins/auto-scroll/e2e/anchor-invariant.ts \
 *     [--dpr 2] [--only mail-open-first] [--out "$EQUIN_SCRATCH/anchor"]
 *
 * `--dpr` runs one ratio only; `--only` one case (its name, as printed);
 * `--out` writes a screenshot of each case after its 500 ms.
 */
import type { Page } from "playwright";
import {
  arg,
  boot,
  pathUrl,
  report,
  withBrowser,
} from "@plugins/framework/plugins/tooling/plugins/e2e-harness/e2e";
import type { E2eScript } from "@plugins/framework/plugins/tooling/plugins/e2e-harness/core";
import { avoidableMoves } from "../core";
import {
  installPaintedFramesOnPage,
  type PaintedFramesWindow,
} from "@plugins/primitives/plugins/dom/plugins/after-layout/e2e";

export const e2e = {
  kind: "test",
  target: "build",
  writes: false,
  run: {
    manual: ["timing"],
    why: "Samples on-screen positions every frame after real presses in a real browser: frame timing on a loaded host can make it flaky, so it must not gate anything unattended.",
  },
} satisfies E2eScript;

const VIEWPORT = { width: 1728, height: 963 };
/** How long after the press the pressed element is watched. */
const WATCH_MS = 500;
/** How far under the scroller's top a pinned header's top may sit (its own inset). */
const PIN_SLACK = 24;

interface Case {
  name: string;
  /** Exhibit id, opened on its stage at the viewport's width. */
  exhibit?: string;
  /** Or an app path, opened as it is (no exhibit). */
  path?: string;
  /** The element the scroller is found in (itself, or its first scrolling descendant). */
  scroller: string;
  /**
   * Where the scroller is put before the press: its end, this many px down,
   * or `top` — left at 0, for a case about a scroller with nothing to
   * scroll by (it must then be at 0; every other case must be scrolled).
   */
  scrollTo: "end" | "top" | number;
  /**
   * The pointer rests on the pressed element this long before the press, as
   * a reader's does: a fold trigger warms its content after 100 ms of hover
   * (collapsible's `warm`), so the press lands on a warmed fold.
   */
  dwellMs?: number;
  /** Boxes whose heights a failure prints per frame (what moved it). */
  trace?: string;
  /** The element pressed — or, for a `zoom`, the one the wheel is over. */
  press: string;
  /**
   * `zoom`: no press — Control held, a wheel notch up over `press`
   * (the image grid's tile resize). The watch starts at the first wheel.
   */
  gesture?: "zoom";
  /** What the exhibit's boot waits for, when `press` is drawn only later. */
  marker?: string;
  /** The element watched: the pressed one when absent (a row staying in a leaver's place). */
  watch?: string;
  /**
   * The element watched, chosen as the press lands: the first `among` whose
   * bottom is below `below` of the scroller's height (the iceberg's Expand
   * all keeps that piece still, not the pressed pill).
   */
  watchFirst?: { among: string; below: number };
  /** A message opened: the first line of its body must end under its header. */
  bodyIn?: string;
  /** Pressed (and let settle) before the scroll: the state the case starts from. */
  before?: string[];
  /**
   * The press lands on this state, checked before it (else the case would
   * pass on another scenario): the pressed element's `aria-label`, and
   * whether its pin head (`data-pin-head`) is pinned at the scroller's top.
   */
  expect?: { label: string; pinned: boolean };
  /**
   * A windowed list (virtual-rows): `press` names several elements and the
   * first one wholly on screen, at least this far under the scroller's top,
   * is pressed (which row shows depends on measured heights). Each painted
   * frame is also checked for a blank band: the window's rows must cover
   * the part of the viewport their region spans.
   */
  windowed?: { below: number };
  /**
   * `press` names several elements: the first one wholly on screen, at
   * least this far under the scroller's top, is pressed — as for
   * `windowed`, with no band check (rows drawn whole: the page editor).
   */
  onScreen?: { below: number };
  /**
   * No press: the reader wheels UP this many steps of `delta` px through
   * rows the window has not drawn. The first row on screen (`watch`, the
   * first match under the top) must move down by exactly each step: a row
   * first measured above it, larger than its estimate, must not push it.
   */
  wheelUp?: { steps: number; delta: number };
  /**
   * Where the scroller is wheeled to `scrollTo`: this many px from its left
   * edge, not its centre — for a scroller whose centre holds nested
   * scrollers (a detail's code blocks), which would take the wheel first.
   */
  wheelX?: number;
}

const MAIL = "mail/thread";
const STAGE = "row-fold/scroller-folds";
const SWAPS = "collapsible/fold-swaps";
const WINDOW = "virtual-rows/owned-window";
const DV = "data-view/owned-list";
const PAGE = "pages/long-page";
/** A Debug detail pane's shape (queue's `debug/detail-pane`, stage 2c). */
const DETAIL = "debug/detail-pane";
const DETAIL_SCROLLER = "[data-detail-pane]";
const detailCard = (open: boolean) =>
  `${DETAIL_SCROLLER} [aria-expanded="${open}"]`;
/** A block's fold chevron in the page editor (the row's gutter control). */
const PAGE_CHEVRON = "[data-page-scroller] button.block-gutter-control";
const dvRow = (stage: string, key: string) =>
  `[data-stage="${stage}"] [data-row-key="${key}"]`;
const header = (id: string) =>
  `[data-mail-message="${id}"] [aria-label$="this message"]`;
/** A message's quoted-history toggle ("…"), closed. */
const showQuoted = (id: string) =>
  `[data-mail-message="${id}"] button[aria-label="Show quoted text"]`;

/** What a Mail case prints per frame when it fails: each message, its
 *  frames, and the quoted fold's box. */
const TRACE_MAIL =
  "[data-mail-message], [data-mail-message] iframe, [data-mail-thread] > *";

const CASES: Case[] = [
  {
    name: "mail-open-first",
    exhibit: MAIL,
    scroller: "[data-mail-thread]",
    scrollTo: "end",
    press: header("msg-1"),
    bodyIn: '[data-mail-message="msg-1"]',
  },
  {
    name: "mail-fold-fourth",
    exhibit: MAIL,
    scroller: "[data-mail-thread]",
    scrollTo: "end",
    press: header("msg-4"),
  },
  {
    // Fold it again: the first message, opened, folded from its pinned
    // header with its body scrolled under it.
    name: "mail-refold-first",
    exhibit: MAIL,
    scroller: "[data-mail-thread]",
    before: [header("msg-1")],
    scrollTo: 300,
    press: header("msg-1"),
    expect: { label: "Fold this message", pinned: true },
  },
  {
    name: "mail-fold-third-mid",
    exhibit: MAIL,
    scroller: "[data-mail-thread]",
    scrollTo: 40,
    press: header("msg-3"),
  },
  {
    // The quoted history of an HTML reply unfolded ("…") in a thread that
    // does not overflow, the scroller at 0 — nothing to scroll by, so
    // nothing above the button may get shorter first. Red while the history
    // was two frames swapped, the whole one 0 px until its document reported
    // (report-1797546289-kp5nv1: −35 px on the user's Chrome, −90 to −105 px
    // here).
    name: "mail-quoted-open",
    exhibit: "mail/thread-quoted",
    trace: TRACE_MAIL,
    scroller: "[data-mail-thread]",
    scrollTo: "top",
    press: showQuoted("msg-2"),
    dwellMs: 300,
  },
  {
    // The same, pressed without resting on it first (no warm mount). Also
    // red, 3 runs in 10 at 2x (−157 to −219 px), once the exhibit stage
    // around the thread was owned too: the stage's owner and the thread's
    // read one layout in one after-layout pass and both corrected the
    // unfold, until nested owners reconciled one after the other (the
    // thread first: the stage keeps the "…" inside it;
    // task-1797551499-4s1a4k).
    name: "mail-quoted-open-cold",
    exhibit: "mail/thread-quoted",
    trace: TRACE_MAIL,
    scroller: "[data-mail-thread]",
    scrollTo: "top",
    press: showQuoted("msg-2"),
  },
  {
    // The same reply under long messages, the pane scrolled to its end.
    name: "mail-quoted-scrolled",
    exhibit: "mail/thread-quoted-long",
    trace: TRACE_MAIL,
    scroller: "[data-mail-thread]",
    scrollTo: "end",
    press: showQuoted("msg-4"),
    dwellMs: 300,
  },
  {
    // A plain-text reply's `>` history (no frame), pressed cold at 0.
    name: "mail-quoted-text-open-cold",
    exhibit: "mail/thread-quoted-text",
    trace: TRACE_MAIL,
    scroller: "[data-mail-thread]",
    scrollTo: "top",
    press: showQuoted("msg-2"),
  },
  {
    name: "mail-quoted-scrolled-cold",
    exhibit: "mail/thread-quoted-long",
    trace: TRACE_MAIL,
    scroller: "[data-mail-thread]",
    scrollTo: "end",
    press: showQuoted("msg-4"),
  },
  // A swap of two different contents of one shape, its toggle under it, in
  // a scroller with nothing to scroll by (`collapsible/fold-swaps`): the
  // toggle stays only if the swap never makes the layout shorter on the
  // way. Red while a swap was two folds on two clocks (an unfold starts
  // gentler than a fold-away; a fitted frame is 0 px until its document
  // reports), task-1797562584-w9plzd.
  ...(["swap-line", "swap-frame"] as const).flatMap((stage): Case[] => {
    const at = {
      exhibit: SWAPS,
      scroller: `[data-stage="${stage}"]`,
      scrollTo: "top" as const,
      press: `[data-press="${stage}"]`,
    };
    return [
      { name: `${stage}-open`, ...at },
      // Pressed after resting on it: the full content warmed first.
      { name: `${stage}-open-warm`, ...at, dwellMs: 300 },
      { name: `${stage}-close`, ...at, before: [at.press] },
    ];
  }),
  {
    name: "section-end",
    exhibit: STAGE,
    scroller: '[data-stage="section-end"]',
    scrollTo: "end",
    press: '[data-press="section-end"]',
  },
  {
    name: "show-fewer",
    exhibit: STAGE,
    scroller: '[data-stage="show-fewer"]',
    scrollTo: "end",
    press: '[data-press="show-fewer"]',
  },
  {
    name: "done-at-end",
    exhibit: STAGE,
    scroller: '[data-stage="done"]',
    scrollTo: "end",
    press: '[data-press="done:task-39"]',
    watch: '[data-row-key="task-38"]',
  },
  {
    name: "done-mid",
    exhibit: STAGE,
    scroller: '[data-stage="done"]',
    scrollTo: 300,
    press: '[data-press="done:task-20"]',
    watch: '[data-row-key="task-19"]',
  },
  {
    // Places' tag sidebar, in shape: a pick grows the header above the
    // owned tree's scroller, pushing it down the screen; the clicked row
    // stays put (plan task 9). The stage's owner keeps the tree as one box
    // and the tree's owner sees its viewport move: kept by both, the row
    // went up 28 px (1 run in 10 at 2x, while inner owners always read
    // first; now the stage first).
    name: "tag-sidebar-pick",
    exhibit: "tag-tree/filter-sidebar",
    scroller: "[data-exhibit-sidebar]",
    scrollTo: 200,
    press: '[data-tree-id="extra-8"]',
  },
  {
    // The website's iceberg: a sea-level pill opens in place into a card;
    // the scene acts on it, the owned pane keeps it still (plan task 9).
    name: "iceberg-open",
    path: "/about/foundations",
    marker: ".iceberg-item",
    scroller: "[data-scroller]:has(.iceberg-scene)",
    scrollTo: 120,
    press: ".iceberg-layer button.iceberg-item:not(.open)",
  },
  {
    // Expand all: the piece kept still is the first at or below 40% of the
    // screen (the scene's choice), never the pressed pill.
    name: "iceberg-expand-all",
    path: "/about/foundations",
    marker: ".iceberg-expander",
    scroller: "[data-scroller]:has(.iceberg-scene)",
    scrollTo: 1500,
    press: ".iceberg-expander",
    watchFirst: { among: ".iceberg-item:not(.ghost)", below: 0.4 },
  },
  {
    // A decision card in an owned scroller (the Decisions inbox's detail
    // pane is one): the Ask toggle opens the chat ABOVE itself and acts on
    // itself (`actOn`): the owner keeps it under the pointer. Fixture data.
    name: "decision-ask-open",
    exhibit: "decisions/ask-in-scroller",
    marker: '[data-decision-scroller] button[aria-label^="Ask about"]',
    scroller: "[data-decision-scroller]",
    scrollTo: "end",
    press: '[data-decision-scroller] button[aria-label^="Ask about"]',
  },
  {
    // The Pages editor (the page pane is owned): a closed toggle opened
    // mid-page, its lines growing below the pressed chevron. Fixture page in
    // memory (`pages/long-page`), no writes.
    name: "editor-unfold",
    exhibit: PAGE,
    marker: PAGE_CHEVRON,
    scroller: "[data-page-scroller]",
    scrollTo: 1000,
    press: `${PAGE_CHEVRON}[aria-label="Expand"]`,
    onScreen: { below: 120 },
  },
  {
    // An open toggle closed mid-page: its lines fold away below the chevron.
    name: "editor-fold",
    exhibit: PAGE,
    marker: PAGE_CHEVRON,
    scroller: "[data-page-scroller]",
    scrollTo: 1000,
    press: `${PAGE_CHEVRON}[aria-label="Collapse"]`,
    onScreen: { below: 120 },
  },
  {
    // At the end of the page, the first open toggle on screen closed (the
    // page's last toggle is closed, so it is the one before it, a section
    // above the end): the content shrinks at the end, where an unowned
    // scroller would clamp and slide the chevron down.
    name: "editor-fold-end",
    exhibit: PAGE,
    marker: PAGE_CHEVRON,
    scroller: "[data-page-scroller]",
    scrollTo: "end",
    press: `${PAGE_CHEVRON}[aria-label="Collapse"]`,
    onScreen: { below: 0 },
  },
  {
    // A Debug / Settings detail pane (`PaneChrome layout="flow"`,
    // stage 2c): a closed section card opened mid-pane, its meta grid and
    // bounded code blocks growing below the pressed head. Fixture data.
    name: "detail-unfold",
    exhibit: DETAIL,
    marker: detailCard(false),
    scroller: DETAIL_SCROLLER,
    // The card's inset, left of every code block.
    wheelX: 6,
    scrollTo: 1500,
    press: detailCard(false),
    onScreen: { below: 120 },
  },
  {
    // An open section card closed mid-pane: its body leaves below the head.
    name: "detail-fold",
    exhibit: DETAIL,
    marker: detailCard(true),
    scroller: DETAIL_SCROLLER,
    // The card's inset, left of every code block.
    wheelX: 6,
    scrollTo: 1500,
    press: detailCard(true),
    onScreen: { below: 120 },
  },
  {
    // At the pane's end, an open card closed: the content shrinks at the
    // end, where an unowned scroller would clamp and slide the head down.
    name: "detail-fold-end",
    exhibit: DETAIL,
    marker: detailCard(true),
    scroller: DETAIL_SCROLLER,
    // The card's inset, left of every code block.
    wheelX: 6,
    scrollTo: "end",
    press: detailCard(true),
    onScreen: { below: 0 },
  },
  {
    // A press on a bounded code block (an owned `<Scroll as="pre">` nested
    // in the owned pane: one box to the pane's owner, the press claiming
    // it); neither scroller may move.
    name: "detail-code-press",
    exhibit: DETAIL,
    marker: `${DETAIL_SCROLLER} pre`,
    scroller: DETAIL_SCROLLER,
    // The card's inset, left of every code block.
    wheelX: 6,
    scrollTo: 1500,
    press: `${DETAIL_SCROLLER} pre`,
    onScreen: { below: 120 },
  },
  {
    // ui-kit's own scroller: a popover's panel (OverlayPanel, always owned).
    // Show fewer at its end drops the rows above it: unowned, the panel
    // clamped and slid the button down (task-1797538702-36e1fl).
    name: "popover-show-fewer",
    exhibit: "ui-kit/popover-scroller",
    marker: '[data-exhibit-popover] button[aria-label="Show fewer"]',
    scroller: "[data-exhibit-popover]",
    scrollTo: "end",
    press: '[data-exhibit-popover] button[aria-label="Show fewer"]',
  },
  {
    name: "image-grid-zoom",
    exhibit: "image-viewer/grid",
    marker: '[aria-label="Grid of every image"]',
    before: ['[aria-label="Grid of every image"]'],
    scroller: ':has(> [aria-label="All images"])',
    scrollTo: 300,
    press: '[data-grid-tile="24"]',
    gesture: "zoom",
  },
  {
    // A group folded mid-list (row-fold on an owned window).
    name: "window-fold-group",
    exhibit: WINDOW,
    scroller: '[data-stage="groups"]',
    scrollTo: 900,
    press: '[data-press^="fold:"]',
    windowed: { below: 60 },
  },
  {
    // The last group folded at the end: its rows leave below the reader.
    name: "window-fold-group-end",
    exhibit: WINDOW,
    scroller: '[data-stage="groups"]',
    scrollTo: "end",
    press: '[data-press="fold:g8"]',
    windowed: { below: 0 },
  },
  {
    // Every row above the pressed one grows by two lines, most of them
    // above the viewport.
    name: "window-grow-above",
    exhibit: WINDOW,
    scroller: '[data-stage="groups"]',
    scrollTo: 1500,
    press: '[data-press^="grow:"]',
    windowed: { below: 200 },
  },
  {
    // Two folded groups open above the reader: 28 rows land above them,
    // first measured there (larger than the estimate), a shift far past
    // the window's overscan — the owner's write must be drawn in its frame.
    name: "window-open-above",
    exhibit: WINDOW,
    scroller: '[data-stage="groups"]',
    scrollTo: 1500,
    press: '[data-press^="open-above:"]',
    windowed: { below: 60 },
  },
  // A DataView in an owned scroller (Mail's Inbox, All Conversations: plan
  // task 8), as a list and as a table. A press on a row is its Done.
  ...(["list", "table"] as const).flatMap((stage): Case[] => [
    {
      // The last row marked Done: the row before it stays where it is.
      name: `dv-${stage}-done-end`,
      exhibit: DV,
      marker: dvRow(stage, "m1"),
      scroller: `[data-stage="${stage}"]`,
      scrollTo: "end",
      press: dvRow(stage, "m600"),
      watch: dvRow(stage, "m599"),
    },
    {
      // The last day's section collapsed at the end of the list: its
      // header (pinned, or partly above) stays where it lands.
      name: `dv-${stage}-section-end`,
      exhibit: DV,
      marker: dvRow(stage, "m1"),
      scroller: `[data-stage="${stage}"]`,
      scrollTo: "end",
      press: `[data-stage="${stage}"] [aria-expanded="true"]`,
      windowed: { below: -40 },
    },
  ]),
  {
    // Rows of two heights measured as the reader wheels up a windowed table
    // (its region an empty marker, its rows the grid's siblings).
    name: "dv-table-wheel-up",
    exhibit: DV,
    marker: dvRow("table", "m1"),
    scroller: '[data-stage="table"]',
    scrollTo: 12000,
    press: "",
    watch: '[data-stage="table"] [data-row-key]',
    wheelUp: { steps: 6, delta: 100 },
  },
  {
    name: "dv-list-wheel-up",
    exhibit: DV,
    marker: dvRow("list", "m1"),
    scroller: '[data-stage="list"]',
    scrollTo: 12000,
    press: "",
    watch: '[data-stage="list"] [data-row-key]',
    wheelUp: { steps: 6, delta: 100 },
  },
  {
    name: "window-wheel-up",
    exhibit: WINDOW,
    scroller: '[data-stage="long"]',
    scrollTo: 9000,
    press: "",
    watch: "[data-row]",
    wheelUp: { steps: 6, delta: 100 },
  },
];

interface Sample {
  /** ms since the pointerdown (the baseline: the last frame painted
   *  before it, so ≤ 0). */
  t: number;
  /** The watched element's top, CSS px; null once it left the document. */
  top: number | null;
  scrollTop: number;
  /** How far the content's end is below the viewport's bottom (0 at the end). */
  toEnd: number;
  /** The owner's marker's `top` (px): room raised past the content's end. */
  room: number;
  /** The scroller's top on screen. */
  viewTop: number;
  /**
   * A windowed case: the tallest stretch of the viewport inside the rows'
   * region no row covers (px) — a blank band.
   */
  gap: number;
  /** Diagnosis: the heights of the case's `trace` boxes, in document order. */
  traced: number[];
  /** Diagnosis: every scrolling ancestor's offset, nearest first. */
  outer: number[];
}

interface Outcome {
  samples: Sample[];
  /** The pressed element's width before and after (a zoom must resize it). */
  width: { before: number; after: number };
  /** The opened body's first line top and the header's bottom, after the watch. */
  body: {
    lineTop: number;
    headerBottom: number;
    viewportBottom: number;
  } | null;
}

/** Finds and tags the case's scroller; returns its scroll range. */
async function tagScroller(page: Page, root: string): Promise<number> {
  return page.evaluate((root) => {
    const base = document.querySelector<HTMLElement>(root);
    if (!base) throw new Error(`no ${root}`);
    const scrolls = (el: HTMLElement) =>
      /(auto|scroll)/.test(getComputedStyle(el).overflowY);
    const found = scrolls(base)
      ? base
      : [...base.querySelectorAll<HTMLElement>("*")].find(scrolls);
    if (!found) throw new Error(`no scroller in ${root}`);
    (window as unknown as { __scroller: HTMLElement }).__scroller = found;
    return found.scrollHeight - found.clientHeight;
  }, root);
}

/** scrollTop after each notch of the last `wheelTo`, for a failure's note. */
const wheeled: number[] = [];

/**
 * What the page saw while `wheelTo` wheeled, for a scroller left unscrolled:
 * each wheel's target, each scroll event's target and offset, whether the
 * tagged scroller is still in the document and what is under the pointer —
 * so a failure says whether the wheel scrolled nothing, scrolled another
 * element, or was written back (iceberg-open @2x: once in 6 full runs
 * after a fresh build, scrollTop 0 after the notch, never reproduced since).
 */
async function wheelDiagnosis(page: Page): Promise<string[]> {
  return page.evaluate(() => {
    const w = window as unknown as {
      __scroller: HTMLElement;
      __wheelLog?: string[];
    };
    const sc = w.__scroller;
    const r = sc.getBoundingClientRect();
    const under = document.elementFromPoint(
      r.left + r.width / 2,
      r.top + r.height / 2,
    );
    return [
      `scroller in the document: ${sc.isConnected}; scrollTop ${sc.scrollTop} of ${sc.scrollHeight - sc.clientHeight}; under the pointer: ${under === null ? "nothing" : `${under.tagName.toLowerCase()}.${String(under.className).slice(0, 60)}`} (${under !== null && sc.contains(under) ? "inside" : "outside"} the scroller)`,
      ...(w.__wheelLog ?? []),
    ];
  });
}

/**
 * How long a wheel may take to reach the page and scroll the scroller: a
 * bound on the browser's delivery, never a pass criterion — past it the
 * case fails loudly as a wheel that did not arrive (`WheelLost`), apart
 * from a scroller that did not stay scrolled. On the Foundations page the
 * DOM wheel came 98–338 ms after the input and its scroll up to 134 ms
 * later (Chromium, 2x, a warm build); read at a fixed +650 ms, a cold
 * first load once read 0 (task-1797562588-ro1zer).
 */
const WHEEL_BOUND_MS = 15_000;

/** A wheel the page never got, or that never scrolled the scroller. */
interface WheelLost {
  lost: string;
}

/**
 * Counts the page's wheels and the tagged scroller's scroll events (what
 * `wheelAndWait` waits on) and logs them for `wheelDiagnosis`. Observed
 * only (passive, capture). Call after `tagScroller`; each call starts a new log.
 */
async function watchWheels(page: Page): Promise<void> {
  await page.evaluate(() => {
    const w = window as unknown as {
      __scroller: HTMLElement;
      __wheelLog?: string[];
      __wheels: number;
      __scrolls: number;
      __wheelsWatched?: true;
    };
    const log: string[] = [];
    w.__wheelLog = log;
    w.__wheels = 0;
    w.__scrolls = 0;
    // Once per document: a later call only starts a new log.
    if (w.__wheelsWatched) return;
    w.__wheelsWatched = true;
    const t0 = performance.now();
    const at = () => `${Math.round(performance.now() - t0)} ms`;
    const name = (t: EventTarget | null) =>
      t === w.__scroller
        ? "the scroller"
        : t instanceof Element
          ? `${t.tagName.toLowerCase()}.${String(t.className).slice(0, 40)}`
          : String(t);
    const o = { capture: true, passive: true };
    addEventListener(
      "wheel",
      (e: WheelEvent) => {
        w.__wheels++;
        const log = w.__wheelLog!;
        if (log.length < 60)
          log.push(`${at()} wheel ${e.deltaY} on ${name(e.target)}`);
      },
      o,
    );
    addEventListener(
      "scroll",
      (e) => {
        const t = e.target;
        if (t === w.__scroller) w.__scrolls++;
        const log = w.__wheelLog!;
        if (log.length < 60 && t instanceof Element)
          log.push(`${at()} scroll ${t.scrollTop} on ${name(t)}`);
      },
      o,
    );
  });
}

/**
 * Sends one wheel and waits for it: its DOM event and a scroll event of the
 * tagged scroller, in either order (WebKit can deliver the scroll first).
 */
async function wheelAndWait(page: Page, dy: number): Promise<WheelLost | null> {
  const seen = await page.evaluate(() => {
    const w = window as unknown as { __wheels: number; __scrolls: number };
    return { wheels: w.__wheels, scrolls: w.__scrolls };
  });
  await page.mouse.wheel(0, dy);
  try {
    await page.waitForFunction(
      (seen) => {
        const w = window as unknown as { __wheels: number; __scrolls: number };
        return w.__wheels > seen.wheels && w.__scrolls > seen.scrolls;
      },
      seen,
      { timeout: WHEEL_BOUND_MS, polling: "raf" },
    );
    return null;
  } catch (err) {
    if (!(err instanceof Error) || err.name !== "TimeoutError") throw err;
    const now = await page.evaluate(() => {
      const w = window as unknown as { __wheels: number; __scrolls: number };
      return { wheels: w.__wheels, scrolls: w.__scrolls };
    });
    return {
      lost:
        now.wheels === seen.wheels
          ? `no wheel event reached the page in ${WHEEL_BOUND_MS} ms`
          : `the wheel came, and no scroll event of the scroller in ${WHEEL_BOUND_MS} ms`,
    };
  }
}

/**
 * Scrolls with the wheel (reader input), over the scroller's centre: each
 * wheel waited for (`wheelAndWait`), then the reader's settle.
 */
async function wheelTo(
  page: Page,
  to: "end" | "top" | number,
  wheelX?: number,
): Promise<{ at: number } | WheelLost> {
  const box = await page.evaluate((wheelX) => {
    const r = (
      window as unknown as { __scroller: HTMLElement }
    ).__scroller.getBoundingClientRect();
    return {
      x: wheelX === null ? r.left + r.width / 2 : r.left + wheelX,
      y: r.top + r.height / 2,
    };
  }, wheelX ?? null);
  await page.mouse.move(box.x, box.y);
  await watchWheels(page);
  if (to === "top") {
    // Left where it opened.
  } else if (to === "end") {
    // Until the end stays reached: a long list (a paged DataView) is taller
    // than one wheel, and grows as the reader nears its end.
    // At the end already, a wheel scrolls nothing: none is sent.
    for (let i = 0; i < 12; i++) {
      const left = await page.evaluate(() => {
        const s = (window as unknown as { __scroller: HTMLElement }).__scroller;
        return s.scrollHeight - s.clientHeight - s.scrollTop;
      });
      if (left < 1) break;
      const lost = await wheelAndWait(page, 20_000);
      if (lost !== null) return lost;
    }
  } else {
    // In notches: one big delta over a page that redraws as it scrolls (the
    // iceberg's berg) can be dropped whole.
    wheeled.length = 0;
    for (let left = to; left > 0; left -= 300) {
      const lost = await wheelAndWait(page, Math.min(300, left));
      if (lost !== null) return lost;
      wheeled.push(
        await page.evaluate(
          () =>
            (window as unknown as { __scroller: HTMLElement }).__scroller
              .scrollTop,
        ),
      );
    }
  }
  // The reader's settle (the owner's window closing, its drive settling).
  await page.waitForTimeout(600);
  return {
    at: await page.evaluate(
      () =>
        (window as unknown as { __scroller: HTMLElement }).__scroller.scrollTop,
    ),
  };
}

/**
 * Control held, one wheel notch up: the image grid's tiles grow about ×1.35.
 * One notch: each notch keeps the tile under the pointer THEN, and once the
 * column count changes that is another tile than the one watched.
 */
const ZOOM_NOTCHES = 1;
const ZOOM_DELTA = -30;

/**
 * Arms the per-frame sampler (it starts at the next pointerdown — or, for a
 * zoom, wheel — the first sample taken in that event itself), presses the
 * visible part of `press` with the mouse (or zooms over it), and returns the
 * samples and the body check.
 */
async function pressAndWatch(page: Page, c: Case): Promise<Outcome> {
  const point = await page.evaluate(
    ({
      press,
      watch,
      watchFirst,
      ms,
      expect,
      start,
      windowed,
      onScreen,
      trace,
    }) => {
      const w = window as unknown as {
        __scroller: HTMLElement;
        __samples: Sample[] | null;
        __painted: boolean;
      };
      const sc = w.__scroller;
      const view = sc.getBoundingClientRect();
      const pick = windowed ?? onScreen;
      const pressed =
        pick === null
          ? document.querySelector<HTMLElement>(press)
          : ([...sc.querySelectorAll<HTMLElement>(press)].find((el) => {
              const r = el.getBoundingClientRect();
              return r.top >= view.top + pick.below && r.bottom <= view.bottom;
            }) ?? null);
      if (!pressed) throw new Error(`no ${press} on screen`);
      if (expect) {
        const label = pressed.getAttribute("aria-label");
        if (label !== expect.label)
          throw new Error(`${press}: "${label}", not "${expect.label}"`);
        const head = pressed.closest("[data-pin-head]");
        const pinned =
          head !== null &&
          getComputedStyle(head).position === "sticky" &&
          Math.abs(
            head.getBoundingClientRect().top - sc.getBoundingClientRect().top,
          ) <= 1 &&
          // Pinned, not merely at the top in the flow: its sticky containing
          // block starts above it (scrolled under it).
          head.parentElement !== null &&
          head.parentElement.getBoundingClientRect().top <
            head.getBoundingClientRect().top - 0.5;
        if (pinned !== expect.pinned)
          throw new Error(
            `${press}: its head is ${pinned ? "" : "not "}pinned at the top`,
          );
      }
      const mid = (() => {
        const v = sc.getBoundingClientRect();
        return watchFirst === null
          ? 0
          : v.top + sc.clientHeight * watchFirst.below;
      })();
      const watched = watchFirst
        ? [...document.querySelectorAll<HTMLElement>(watchFirst.among)].find(
            (el) => el.getBoundingClientRect().bottom > mid,
          )
        : watch
          ? document.querySelector<HTMLElement>(watch)
          : pressed;
      if (!watched) throw new Error(`no ${watch ?? watchFirst?.among}`);
      // The press lands on the part of the element the scroller shows.
      const r = pressed.getBoundingClientRect();
      const v = sc.getBoundingClientRect();
      const top = Math.max(r.top, v.top);
      const bottom = Math.min(r.bottom, v.bottom);
      if (bottom - top < 4) throw new Error(`${press} is not on screen`);
      w.__samples = null;
      w.__painted = false;
      const samples: Sample[] = [];
      // The tallest stretch of the viewport, inside the rows' region, that
      // no windowed row covers.
      const gapNow = (): number => {
        if (windowed === null) return 0;
        const v = sc.getBoundingClientRect();
        const holder = sc.querySelector("[data-virtual-key]")?.parentElement;
        const region = holder?.getBoundingClientRect();
        if (!holder || !region) return v.height;
        const lo = Math.max(v.top, region.top);
        const hi = Math.min(v.bottom, region.bottom);
        // Every box drawn among the rows covers: a windowed table's rows
        // are the grid's children beside its group headers (no key).
        const spans = [...holder.children]
          .map((r) => r.getBoundingClientRect())
          .filter((r) => r.height > 0)
          .map((r) => [r.top, r.bottom] as const)
          .sort((a, b) => a[0] - b[0]);
        let at = lo;
        let gap = 0;
        for (const [t, b] of spans) {
          if (b <= at) continue;
          if (t > at) gap = Math.max(gap, Math.min(t, hi) - at);
          at = Math.max(at, b);
          if (at >= hi) break;
        }
        return Math.max(gap, hi - at);
      };
      // Every frame is read as PAINTED, through after-layout's painted-frame
      // watch (the app's own, injected by installPaintedFramesOnPage):
      // measured inside its rendering step after the step's last
      // ResizeObserver callback — a scroll owner's correction included —
      // and handed over after the paint. Not in the animation callback (a
      // correction later in the frame is not in yet), not in a task after
      // the paint (a React commit can run first and lay out what is never
      // painted, task-1797414826-1vu7pb). Measured on show-fewer, owner off
      // (the old hold): read in rAF −254 px (2x) / −327 px (1x), painted
      // within 0.5 px. A painted bug stays red: mail-open-first with the
      // owner off, 40 px (task-1797374169-4kx109).
      // The baseline is the last frame painted BEFORE the press: what the
      // reader saw when they pressed. Watched from now, so it exists.
      let pressedAt: number | null = null;
      let before: (Sample & { at: number }) | null = null;
      const measure = () => ({
        at: performance.now(),
        t: 0,
        top: watched.isConnected ? watched.getBoundingClientRect().top : null,
        scrollTop: sc.scrollTop,
        toEnd: sc.scrollHeight - sc.scrollTop - sc.clientHeight,
        room:
          parseFloat(
            sc.querySelector<HTMLElement>(":scope > [data-scroll-room]")?.style
              .top ?? "",
          ) || 0,
        viewTop: sc.getBoundingClientRect().top,
        gap: gapNow(),
        traced:
          trace === null
            ? []
            : [...document.querySelectorAll(trace)].map(
                (el) => Math.round(el.getBoundingClientRect().height * 10) / 10,
              ),
        outer: (() => {
          const tops: number[] = [];
          for (let a = sc.parentElement; a; a = a.parentElement)
            if (a.scrollHeight > a.clientHeight) tops.push(a.scrollTop);
          return tops;
        })(),
      });
      const stop = (
        window as unknown as PaintedFramesWindow
      ).__equinPaintedFrames.watch(measure, (f) => {
        if (pressedAt === null || f.at < pressedAt) {
          before = f;
          w.__painted = true;
          return;
        }
        const t = (at: number) => Math.round(at - pressedAt!);
        if (samples.length === 0) {
          if (before === null)
            throw new Error("no frame painted before the press");
          samples.push({ ...before, t: t(before.at) });
        }
        samples.push({ ...f, t: t(f.at) });
        if (f.at - pressedAt >= ms) {
          stop();
          w.__samples = samples;
        }
      });
      addEventListener(
        start,
        () => {
          pressedAt = performance.now();
        },
        { capture: true, once: true },
      );
      return {
        x: r.left + Math.min(r.width / 2, 120),
        y: (top + bottom) / 2,
        width: r.width,
      };
    },
    {
      press: c.press,
      watch: c.watch ?? null,
      watchFirst: c.watchFirst ?? null,
      ms: WATCH_MS,
      expect: c.expect ?? null,
      start: c.gesture === "zoom" ? "wheel" : "pointerdown",
      windowed: c.windowed ?? null,
      onScreen: c.onScreen ?? null,
      trace: c.trace ?? null,
    },
  );
  // The press only once a frame was painted since the watch started: the
  // baseline is the last one before it.
  await page.waitForFunction(
    () => (window as unknown as { __painted: boolean }).__painted,
    null,
    { timeout: 5000 },
  );
  await page.mouse.move(point.x, point.y);
  if (c.gesture === "zoom") {
    await page.keyboard.down("Control");
    for (let i = 0; i < ZOOM_NOTCHES; i++) {
      await page.mouse.wheel(0, ZOOM_DELTA);
      await page.waitForTimeout(50);
    }
    await page.keyboard.up("Control");
  } else {
    if (c.dwellMs !== undefined) await page.waitForTimeout(c.dwellMs);
    await page.mouse.down();
    await page.mouse.up();
  }
  await page.waitForFunction(
    () =>
      (window as unknown as { __samples: Sample[] | null }).__samples !== null,
    null,
    { timeout: 5000 },
  );
  const { samples, body, widthAfter } = await page.evaluate(
    ({ press, bodyIn }) => {
      const w = window as unknown as {
        __scroller: HTMLElement;
        __samples: Sample[];
      };
      let body: Outcome["body"] = null;
      if (bodyIn) {
        const msg = document.querySelector(bodyIn);
        if (!msg) throw new Error(`no ${bodyIn}`);
        // The body's text: the one long text node (the folded preview is
        // one line of it).
        const walk = document.createTreeWalker(msg, NodeFilter.SHOW_TEXT);
        let text: Text | null = null;
        for (let n = walk.nextNode(); n; n = walk.nextNode()) {
          if ((n.textContent ?? "").length > 500) text = n as Text;
        }
        if (!text) throw new Error(`no body text in ${bodyIn}`);
        const range = document.createRange();
        range.setStart(text, 0);
        range.setEnd(text, 1);
        const head = document.querySelector(press);
        if (!head) throw new Error(`no ${press} after the press`);
        body = {
          lineTop: range.getBoundingClientRect().top,
          headerBottom: head.getBoundingClientRect().bottom,
          viewportBottom: w.__scroller.getBoundingClientRect().bottom,
        };
      }
      const after = document.querySelector(press);
      return {
        samples: w.__samples,
        body,
        widthAfter: after ? after.getBoundingClientRect().width : 0,
      };
    },
    { press: c.press, bodyIn: c.bodyIn ?? null },
  );
  return {
    samples,
    body,
    width: { before: point.width, after: widthAfter },
  };
}

/** Clicks `sel` with the mouse and lets what it starts settle. */
async function clickSettled(page: Page, sel: string): Promise<void> {
  const at = await page.evaluate((sel) => {
    const el = document.querySelector(sel);
    if (!el) throw new Error(`no ${sel}`);
    const r = el.getBoundingClientRect();
    return {
      x: r.left + Math.min(r.width / 2, 120),
      y: r.top + r.height / 2,
    };
  }, sel);
  await page.mouse.click(at.x, at.y);
  await page.waitForTimeout(800);
}

/** Where a case opens: its app path, else its exhibit on the stage. */
function urlOf(c: { exhibit?: string; path?: string }): string {
  if (c.path !== undefined) return c.path;
  if (c.exhibit === undefined)
    throw new Error("a case needs a path or an exhibit");
  return `/debug/exhibit-stage/${c.exhibit}`;
}

const fmt = (n: number) => (Math.round(n * 10) / 10).toString();

/**
 * A reload reopens an owned scroller where the reader left it, and holds it
 * there (the reload keep hands the saved offset to the owner's offset mode):
 * every painted frame from the first one that shows the thread until 1 s
 * later is at the saved offset. Then the reader's wheel still moves it.
 */
interface ReloadCase {
  name: string;
  exhibit?: string;
  path?: string;
  scroller: string;
  /** The element the page is ready with. */
  marker: string;
  /**
   * The window's height for the case: short enough that the thread scrolls
   * as it opens (folds are not kept across a reload, so the reload opens
   * the thread as it first draws).
   */
  height: number;
  scrollTo: number;
  /** As {@link Case.wheelX}. */
  wheelX?: number;
}

const RELOAD_CASES: ReloadCase[] = [
  {
    name: "mail-reload",
    exhibit: MAIL,
    scroller: "[data-mail-thread]",
    marker: header("msg-1"),
    height: 500,
    scrollTo: 300,
  },
  {
    // The website's iceberg, its pane owned (plan task 9): reopens where
    // the reader left it.
    name: "iceberg-reload",
    path: "/about/foundations",
    scroller: "[data-scroller]:has(.iceberg-scene)",
    marker: ".iceberg-item",
    height: 963,
    scrollTo: 1500,
  },
  {
    // The Pages editor's pane (owned, stage 2b): a long page reopens where
    // the reader left it. Fixture page in memory, drawn the same each load.
    name: "editor-reload",
    exhibit: PAGE,
    scroller: "[data-page-scroller]",
    marker: PAGE_CHEVRON,
    height: 963,
    scrollTo: 2400,
  },
  {
    // A Debug detail pane (owned, stage 2c) reopens where the reader left
    // it; its cards open as they were drawn, fixture data drawn the same.
    name: "detail-reload",
    exhibit: DETAIL,
    scroller: DETAIL_SCROLLER,
    // The card's inset, left of every code block.
    wheelX: 6,
    marker: detailCard(true),
    height: 963,
    scrollTo: 2400,
  },
];

interface SettleCase {
  name: string;
  exhibit: string;
  scroller: string;
  scrollTo: number;
  /** As {@link Case.wheelX}. */
  wheelX?: number;
}

/**
 * A scroller whose owner has nothing on screen to anchor on: scrolled and
 * settled, it keeps the offset it has (`held`) — never the top. Before, a
 * settle with no candidate chose the start and wrote 0 (the website's
 * iceberg, plan task 9).
 */
const SETTLE_CASES: SettleCase[] = [
  {
    name: "unanchored-settle",
    exhibit: "scroll/unanchored",
    scroller: "[data-unanchored-scroller]",
    scrollTo: 1500,
  },
];

/** scrollTop of every painted frame for `ms`, from the first one with a scroller. */
async function paintedOffsets(
  page: Page,
  scroller: string,
  ms: number,
): Promise<number[]> {
  return page.evaluate(
    ({ scroller, ms }) =>
      new Promise<number[]>((resolve) => {
        const tops: number[] = [];
        const t0 = performance.now();
        const find = (): HTMLElement | null => {
          const base = document.querySelector<HTMLElement>(scroller);
          if (base === null) return null;
          return /(auto|scroll)/.test(getComputedStyle(base).overflowY)
            ? base
            : ([...base.querySelectorAll<HTMLElement>("*")].find((el) =>
                /(auto|scroll)/.test(getComputedStyle(el).overflowY),
              ) ?? null);
        };
        // Read as painted (see pressAndWatch): after-layout's watch.
        const stop = (
          window as unknown as PaintedFramesWindow
        ).__equinPaintedFrames.watch(
          () => ({ at: performance.now(), top: find()?.scrollTop ?? null }),
          (f) => {
            if (f.top !== null) tops.push(f.top);
            if (f.at - t0 >= ms) {
              stop();
              resolve(tops);
            }
          },
        );
      }),
    { scroller, ms },
  );
}

/**
 * The reader wheels up `steps` times by `delta`, letting each settle: the
 * first row on screen when it starts must move down by exactly what the
 * scroller let the wheel move each time (the full step, or to the top).
 * Returns per step the row's move and the step it should have been.
 */
async function wheelUpAndWatch(
  page: Page,
  c: Case & { wheelUp: { steps: number; delta: number } },
): Promise<{ moved: number; want: number }[]> {
  await page.evaluate((sel) => {
    const w = window as unknown as {
      __scroller: HTMLElement;
      __watched: HTMLElement;
    };
    const v = w.__scroller.getBoundingClientRect();
    const first = [...w.__scroller.querySelectorAll<HTMLElement>(sel)].find(
      (el) => el.getBoundingClientRect().top >= v.top + 20,
    );
    if (!first) throw new Error(`no ${sel} on screen`);
    w.__watched = first;
  }, c.watch!);
  const read = () =>
    page.evaluate(() => {
      const w = window as unknown as {
        __scroller: HTMLElement;
        __watched: HTMLElement;
      };
      const el = w.__watched;
      // Re-found by its row name (or its DataView row key) if the window
      // re-created it.
      const name =
        el.dataset.row === undefined
          ? `[data-row-key="${el.dataset.rowKey}"]`
          : `[data-row="${el.dataset.row}"]`;
      const row = el.isConnected
        ? el
        : w.__scroller.querySelector<HTMLElement>(name);
      if (!row) throw new Error(`the watched row ${name} is gone`);
      w.__watched = row;
      return {
        top: row.getBoundingClientRect().top,
        scrollTop: w.__scroller.scrollTop,
      };
    });
  const out: { moved: number; want: number }[] = [];
  await watchWheels(page);
  let prev = await read();
  for (let i = 0; i < c.wheelUp.steps; i++) {
    const lost = await wheelAndWait(page, -c.wheelUp.delta);
    if (lost !== null) throw new Error(`wheel up step ${i + 1}: ${lost.lost}`);
    // The window measuring the rows it draws, the owner keeping the row.
    await page.waitForTimeout(400);
    const now = await read();
    out.push({
      moved: now.top - prev.top,
      want: Math.min(c.wheelUp.delta, prev.scrollTop),
    });
    prev = now;
  }
  return out;
}

const r = report("auto-scroll — a pressed element does not move");
const dprs = arg("dpr") === undefined ? [2, 1] : [Number(arg("dpr"))];
const only = arg("only");
const out = arg("out");
const cases = only === undefined ? CASES : CASES.filter((c) => c.name === only);
if (
  cases.length === 0 &&
  !RELOAD_CASES.some((c) => c.name === only) &&
  !SETTLE_CASES.some((c) => c.name === only)
)
  throw new Error(`no case named "${only}"`);

await withBrowser(async (h) => {
  for (const dpr of dprs) {
    const { page } = await h.session({
      viewport: VIEWPORT,
      deviceScaleFactor: dpr,
    });
    await installPaintedFramesOnPage(page);
    const tolerance = 1 / dpr;
    for (const c of cases) {
      const label = `${c.name} @${dpr}x`;
      await boot(page, pathUrl(urlOf(c)), {
        // A windowed list draws only what shows: wait for its rows.
        marker:
          c.windowed !== undefined || c.wheelUp !== undefined
            ? `${c.scroller} [data-virtual-key]`
            : (c.marker ?? c.press),
        timeoutMs: 60_000,
        settleMs: 1000,
      });
      for (const sel of c.before ?? []) await clickSettled(page, sel);
      const range = await tagScroller(page, c.scroller);
      const wheeledTo = await wheelTo(page, c.scrollTo, c.wheelX);
      if ("lost" in wheeledTo) {
        r.fail(
          `${label}: the reader's wheel reaches the scroller`,
          wheeledTo.lost,
        );
        for (const line of await wheelDiagnosis(page)) r.note(`  ${line}`);
        continue;
      }
      const at = wheeledTo.at;
      r.note(`${label}: scroll range ${fmt(range)} px, scrolled to ${fmt(at)}`);
      // A scroller at 0 tests nothing (the exhibit no longer has the
      // shape) — but for a case about the top, which must be there.
      if (c.scrollTo === "top" ? at > 0 : at < 1) {
        r.fail(
          `${label}: the scroller is ${c.scrollTo === "top" ? "at its top" : "scrolled"}`,
          `scrollTop ${fmt(at)} (after each notch: ${wheeled.map(fmt).join(", ")})`,
        );
        for (const line of await wheelDiagnosis(page)) r.note(`  ${line}`);
        continue;
      }
      if (c.wheelUp !== undefined) {
        const steps = await wheelUpAndWatch(page, { ...c, wheelUp: c.wheelUp });
        const off = steps.filter((x) => Math.abs(x.moved - x.want) > tolerance);
        r.ok(
          `${label}: the first row on screen moves only by the reader's ${c.wheelUp.steps} wheel steps`,
          off.length === 0,
          `moved per step (px): ${steps.map((x) => fmt(x.moved)).join(", ")}; the wheel's: ${steps.map((x) => fmt(x.want)).join(", ")}`,
        );
        continue;
      }
      const { samples, body, width } = await pressAndWatch(page, c);
      // A zoom that resized nothing tests nothing.
      if (c.gesture === "zoom")
        r.ok(
          `${label}: the zoom resized the tile`,
          width.after > width.before + 10,
          `${fmt(width.before)} → ${fmt(width.after)} px wide`,
        );
      if (out !== undefined) {
        await page.screenshot({ path: `${out}-${c.name}-${dpr}x.png` });
      }
      const base = samples[0]!.top!;
      // Once the watched element left, the case has nothing left to watch.
      const deltas = samples.map((s) => (s.top === null ? 0 : s.top - base));
      const worst = deltas.reduce((m, d) =>
        Math.abs(d) > Math.abs(m) ? d : m,
      );
      // Pressed while partly above the scroller's top, a header that pins
      // (an opened message's) comes down to its pinned place: allowed once —
      // a single step down to at most PIN_SLACK px under the scroller's top,
      // then held. Any other motion counts.
      const clipped = base < samples[0]!.viewTop;
      const settled = deltas.at(-1)!;
      const pinStep =
        clipped &&
        settled > 0 &&
        base + settled <= samples[0]!.viewTop + PIN_SLACK;
      // The content's edges win (auto-scroll/core's avoidableMoves, the
      // rule PressedWatch judges by too): at the scroller's end, the pressed
      // element may come DOWN by what the content no longer covers (a fold
      // at the end shrinking below it, a thread too short to scroll
      // unfolding above it) — sliding with the content, never back up; and
      // at offset 0 it may go UP. But not in a case ABOUT the top: there no
      // scroll could hold it, and the case is that nothing above it may
      // shrink first (the content's own layout, mail-quoted-open).
      const moves = avoidableMoves(tolerance);
      let up = 0;
      const moved = deltas.filter((d, i) => {
        if (Math.abs(d) <= tolerance) return false;
        if (pinStep && Math.abs(d - settled) <= tolerance) return false;
        const avoidable = moves.see(d, samples[i]!);
        if (Math.abs(avoidable) > tolerance) return true;
        if (c.scrollTo === "top" && d < 0) return true;
        up = Math.min(up, d);
        return false;
      }).length;
      const slid = moves.slid();
      const detail = `moved in ${moved}/${samples.length} frames, worst ${fmt(worst)} px${slid > 0 ? `, slid ${fmt(slid)} px with the content's end` : ""}${up < 0 ? `, went ${fmt(-up)} px up with the scroller at its top` : ""}`;
      r.ok(
        `${label}: the pressed element stays within ${fmt(tolerance)} px for ${WATCH_MS} ms, but for what the content's edges move`,
        moved === 0,
        detail,
      );
      const roomy = samples.filter((x) => x.room > 0);
      r.ok(
        `${label}: never scrolled past the content's end (no room under it)`,
        roomy.length === 0,
        roomy.length === 0
          ? `${samples.length} frames`
          : `room in ${roomy.length}/${samples.length} frames, up to ${fmt(Math.max(...roomy.map((x) => x.room)))} px`,
      );
      if (moved > 0) {
        r.note(`  displacement per frame (px): ${deltas.map(fmt).join(", ")}`);
        r.note(
          `  scrollTop per frame: ${samples.map((s) => fmt(s.scrollTop)).join(", ")}`,
        );
        r.note(
          `  distance to the end per frame: ${samples.map((s) => fmt(s.toEnd)).join(", ")}`,
        );
        r.note(
          `  scroller top on screen per frame: ${samples.map((s) => fmt(s.viewTop)).join(", ")}`,
        );
        r.note(
          `  scrolling ancestors' offsets per frame: ${samples.map((s) => s.outer.map(fmt).join("/")).join(", ")}`,
        );
        if (c.trace !== undefined)
          r.note(
            `  ${c.trace} heights per frame: ${samples.map((s) => `[${s.traced.map(fmt).join(" ")}]`).join(", ")}`,
          );
      }
      if (c.windowed !== undefined) {
        const blank = samples.filter((x) => x.gap > 1);
        r.ok(
          `${label}: every painted frame draws rows over the whole viewport`,
          blank.length === 0,
          blank.length === 0
            ? `${samples.length} frames`
            : `blank band in ${blank.length}/${samples.length} frames, tallest ${fmt(Math.max(...blank.map((x) => x.gap)))} px`,
        );
      }
      if (body !== null) {
        r.ok(
          `${label}: the opened body starts under its header, on screen`,
          body.lineTop >= body.headerBottom - tolerance &&
            body.lineTop < body.viewportBottom,
          `first line at ${fmt(body.lineTop)}, header bottom ${fmt(body.headerBottom)}, pane bottom ${fmt(body.viewportBottom)}`,
        );
      }
    }
    for (const c of RELOAD_CASES) {
      if (only !== undefined && only !== c.name) continue;
      const label = `${c.name} @${dpr}x`;
      await boot(page, pathUrl(urlOf(c)), {
        marker: c.marker,
        timeoutMs: 60_000,
        settleMs: 1000,
      });
      await page.setViewportSize({ ...VIEWPORT, height: c.height });
      await tagScroller(page, c.scroller);
      const wheeledTo = await wheelTo(page, c.scrollTo, c.wheelX);
      if ("lost" in wheeledTo) {
        r.fail(
          `${label}: the reader's wheel reaches the scroller`,
          wheeledTo.lost,
        );
        for (const line of await wheelDiagnosis(page)) r.note(`  ${line}`);
        continue;
      }
      const saved = wheeledTo.at;
      if (saved < 1) {
        r.fail(`${label}: the scroller is scrolled`, `scrollTop ${fmt(saved)}`);
        continue;
      }
      // Past the keep's save debounce; a reload saves on pagehide anyway.
      await page.waitForTimeout(400);
      await page.reload();
      await page.waitForSelector(c.marker, { timeout: 60_000 });
      const tops = await paintedOffsets(page, c.scroller, 1000);
      const off = tops.filter((t) => Math.abs(t - saved) > tolerance);
      r.ok(
        `${label}: reopens at its saved offset (${fmt(saved)} px) and holds it for 1 s`,
        tops.length > 0 && Math.abs(tops.at(-1)! - saved) <= tolerance,
        `${off.length}/${tops.length} painted frames elsewhere; last ${fmt(tops.at(-1) ?? NaN)}`,
      );
      if (off.length > 0)
        r.note(`  scrollTop per frame: ${tops.map(fmt).join(", ")}`);
      // The reader takes over: their wheel moves it, and nothing pulls it back.
      await tagScroller(page, c.scroller);
      await watchWheels(page);
      const lost = await wheelAndWait(page, -150);
      if (lost !== null) {
        r.fail(`${label}: the reader's wheel reaches the scroller`, lost.lost);
        for (const line of await wheelDiagnosis(page)) r.note(`  ${line}`);
        continue;
      }
      // The reader's settle: nothing may pull it back.
      await page.waitForTimeout(800);
      const after = await page.evaluate(
        () =>
          (window as unknown as { __scroller: HTMLElement }).__scroller
            .scrollTop,
      );
      r.ok(
        `${label}: the reader's wheel moves it afterwards`,
        after < saved - 1,
        `scrollTop ${fmt(after)}`,
      );
      if (after >= saved - 1)
        for (const line of await wheelDiagnosis(page)) r.note(`  ${line}`);
      await page.setViewportSize(VIEWPORT);
    }
    for (const c of SETTLE_CASES) {
      if (only !== undefined && only !== c.name) continue;
      const label = `${c.name} @${dpr}x`;
      await page.setViewportSize(VIEWPORT);
      await boot(page, pathUrl(urlOf(c)), {
        marker: c.scroller,
        timeoutMs: 60_000,
        settleMs: 1000,
      });
      await tagScroller(page, c.scroller);
      const wheeledTo = await wheelTo(page, c.scrollTo, c.wheelX);
      if ("lost" in wheeledTo) {
        r.fail(
          `${label}: the reader's wheel reaches the scroller`,
          wheeledTo.lost,
        );
        for (const line of await wheelDiagnosis(page)) r.note(`  ${line}`);
        continue;
      }
      const at = wheeledTo.at;
      if (at < 1) {
        r.fail(`${label}: the scroller is scrolled`, `scrollTop ${fmt(at)}`);
        continue;
      }
      // Past the reader's settle: every painted frame for 1 s at the offset.
      const tops = await paintedOffsets(page, c.scroller, 1000);
      const off = tops.filter((t) => Math.abs(t - at) > tolerance);
      r.ok(
        `${label}: settled with nothing to anchor on, it keeps its offset (${fmt(at)} px) for 1 s`,
        tops.length > 0 && off.length === 0,
        `${off.length}/${tops.length} painted frames elsewhere; last ${fmt(tops.at(-1) ?? NaN)}`,
      );
      if (off.length > 0)
        r.note(`  scrollTop per frame: ${tops.map(fmt).join(", ")}`);
      r.ok(
        `${label}: the owner says it holds with no anchor`,
        await page.evaluate(() =>
          (
            window as unknown as { __scroller: HTMLElement }
          ).__scroller.hasAttribute("data-scroll-unanchored"),
        ),
      );
      // The window resizes: still nothing written.
      await page.setViewportSize({ ...VIEWPORT, height: 700 });
      const resized = await paintedOffsets(page, c.scroller, 600);
      r.ok(
        `${label}: a resize keeps it`,
        resized.length > 0 &&
          resized.every((t) => Math.abs(t - at) <= tolerance),
        `scrollTop per frame: ${resized.map(fmt).join(", ")}`,
      );
      await page.setViewportSize(VIEWPORT);
    }
    await page.close();
  }
});

await r.finish();
