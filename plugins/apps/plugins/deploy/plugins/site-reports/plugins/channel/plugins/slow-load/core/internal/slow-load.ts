import { z } from "zod";
import type { PageDropReason } from "@plugins/apps/plugins/deploy/plugins/site-reports/plugins/intake/core";
import {
  FirstByteSplitSchema,
  type StoredFirstByteSplit,
} from "@plugins/apps/plugins/deploy/plugins/analytics/plugins/collect/core";
import {
  connectionTimed,
  prerenderShownAtMs,
  shownForMs,
  waitedForMs,
  type FirstByteSplit,
  type PageShown,
} from "@plugins/primitives/plugins/perfs/plugins/boot-trace/core";
import {
  StallClientSchema,
  type StallClient,
} from "@plugins/reports/plugins/main-thread-stall/core";
import { LoadSplitSchema, loadSplitWords, type LoadSplit } from "./load-split";

/**
 * A site visitor's slow page load, as a report. The site's analytics already
 * measures every load (`analytics/collect`'s `LoadTiming`), but a number in a
 * visit row reaches nobody: only a report reaches the computer's Reports.
 * This kind is that report, judged on the same milestones.
 */
export const SLOW_PAGE_LOAD_KIND = "slow-page-load";

/**
 * A load is slow once the page was not ready this long after the navigation
 * started — about the 85th percentile of equin.ai's own loads (2026-11-12 →
 * 11-19: p50 1.5 s, p75 2.4 s, p90 3.7 s, 15 % at or past 3 s), so what is
 * reported is the slow tail, not every visit.
 */
export const SLOW_PAGE_LOAD_BAR_MS = 3_000;

/** A phase past this is a suspended page, not a load (analytics' `MAX_LOAD_MS`). */
const MAX_LOAD_MS = 10 * 60 * 1000;

/** A prerender may be shown long after it loaded (analytics' `MAX_SHOWN_AT_MS`). */
const MAX_SHOWN_AT_MS = 24 * 60 * 60 * 1000;

/** A prerender's activation as stored: whole ms, kept whatever its size. */
function shownAt(ms: number | null | undefined): number | null {
  if (ms === null || ms === undefined || !Number.isFinite(ms) || ms <= 0)
    return null;
  return Math.min(MAX_SHOWN_AT_MS, Math.ceil(ms));
}

/**
 * The load's milestones, ms from when the visitor began waiting (the
 * navigation's start, or a prerendered page's activation); null = not
 * reached.
 */
export interface LoadMilestones {
  /** The document's first byte. */
  ttfbMs: number | null;
  /** The first contentful paint. */
  fcpMs: number | null;
  /** The app was up: the later of first paint and the route's content commit. */
  readyMs: number | null;
}

/**
 * Where the load's time went, by its largest stretch:
 * - `server` — waiting for the document's first byte (network + server);
 * - `first-paint` — first byte → first paint (downloading and running the
 *   page's code and styles);
 * - `no-frame` — the content was committed and the browser drew no frame for
 *   it, with nothing of the page's in the way (the split's `frameless.freeMs`):
 *   an occluded window, a driven browser that draws on demand, a stuck GPU;
 * - `app-ready` — first paint → the route's content (the app booting).
 * - `not-ready` — the visitor hid or left the page before it was ready.
 */
export const SLOW_LOAD_PHASES = [
  "server",
  "first-paint",
  "no-frame",
  "app-ready",
  "not-ready",
] as const;
export type SlowLoadPhase = (typeof SLOW_LOAD_PHASES)[number];

/** The network the browser says it is on (Chrome's Network Information API). */
export const CONNECTION_TYPES = ["slow-2g", "2g", "3g", "4g"] as const;

const LoadMsSchema = z.number().int().positive().max(MAX_LOAD_MS).nullable();

/**
 * The report's payload: the load's milestones and what is needed to read
 * them — the coarse browser (family and OS, never the user agent), the
 * network class — and nothing that names the visitor.
 */
export const SlowPageLoadPayloadSchema = z
  .object({
    phase: z.enum(SLOW_LOAD_PHASES),
    ttfbMs: LoadMsSchema,
    fcpMs: LoadMsSchema,
    readyMs: LoadMsSchema,
    /** For `not-ready`: how long after it was shown the page was hidden. */
    hiddenAtMs: LoadMsSchema,
    /**
     * A prerendered page: how long after the navigation started it was shown
     * (its activation) — every milestone above counts from then, the wait the
     * visitor had; the `split` stays on the page's own clock (navigation
     * start), so its instants minus this are the visitor's. Null for a page
     * shown from its navigation's start, and on reports filed before it was
     * recorded.
     */
    shownAtMs: z
      .number()
      .int()
      .positive()
      .max(MAX_SHOWN_AT_MS)
      .nullable()
      .default(null),
    barMs: z.number().int().positive(),
    /**
     * Where the first byte went (analytics' split: redirect/setup, DNS, TCP,
     * TLS, request → response, and the browser's gaps between them). Null when the browser gave none, and on
     * reports filed before it was recorded.
     */
    firstByte: FirstByteSplitSchema.nullable().default(null),
    /**
     * Where the time went until ready (or hidden): files, main thread, boot
     * spans, retries. Null on reports filed before it was recorded.
     */
    split: LoadSplitSchema.nullable().default(null),
    client: StallClientSchema,
    connection: z.enum(CONNECTION_TYPES).nullable(),
  })
  .strict();
export type SlowPageLoadPayload = z.infer<typeof SlowPageLoadPayloadSchema>;

/**
 * A `first-paint` load whose largest stretch was the browser drawing no frame,
 * the page's own part of the wait (its files and code, a render-blocking file, a
 * thread that did not answer) being shorter, is `no-frame`. Still a slow load, reported.
 */
function phaseWithSplit(p: SlowPageLoadPayload, split: LoadSplit) {
  const freeMs = split.frameless?.freeMs ?? 0;
  const ttfb = p.ttfbMs ?? 0;
  const own = (p.fcpMs ?? 0) - ttfb - freeMs;
  return p.phase === "first-paint" && freeMs > Math.max(ttfb, own)
    ? "no-frame"
    : p.phase;
}

/** A verdict's payload with the split of the time the visitor waited. */
export function withLoadSplit(
  payload: SlowPageLoadPayload,
  read: (untilMs: number, shownAtMs: number) => LoadSplit,
): SlowPageLoadPayload {
  const untilMs = payload.readyMs ?? payload.hiddenAtMs;
  // The split reads the page's own clock (navigation start = 0).
  if (untilMs === null) return payload;
  const shownAtMs = payload.shownAtMs ?? 0;
  const split = read(shownAtMs + untilMs, shownAtMs);
  return { ...payload, phase: phaseWithSplit(payload, split), split };
}

/** A measured instant as whole positive ms, or null (analytics' `loadMs`). */
function wholeMs(ms: number | null): number | null {
  if (ms === null || !Number.isFinite(ms) || ms <= 0) return null;
  const whole = Math.ceil(ms);
  return whole > MAX_LOAD_MS ? null : whole;
}

function largestPhase(m: LoadMilestones, readyMs: number): SlowLoadPhase {
  const ttfb = m.ttfbMs ?? 0;
  const fcp = m.fcpMs ?? readyMs;
  const stretches: [SlowLoadPhase, number][] = [
    ["server", ttfb],
    ["first-paint", fcp - ttfb],
    ["app-ready", readyMs - fcp],
  ];
  return stretches.reduce((a, b) => (b[1] > a[1] ? b : a))[0];
}

interface Context {
  /** The document's first byte, split (boot-trace's `readFirstByteSplit`). */
  firstByte: FirstByteSplit | null;
  client: StallClient;
  connection: SlowPageLoadPayload["connection"];
  barMs?: number;
  /** A prerendered page's activation (the payload's `shownAtMs`). */
  shownAtMs?: number | null;
}

/**
 * The verdict on a load that became ready: a payload when it took the bar or
 * more, else null (a fast load reports nothing). PURE.
 */
export function judgeReadyLoad(
  m: LoadMilestones,
  ctx: Context,
): SlowPageLoadPayload | null {
  const barMs = ctx.barMs ?? SLOW_PAGE_LOAD_BAR_MS;
  const readyMs = wholeMs(m.readyMs);
  if (readyMs === null || readyMs < barMs) return null;
  return {
    phase: largestPhase(m, readyMs),
    ttfbMs: wholeMs(m.ttfbMs),
    fcpMs: wholeMs(m.fcpMs),
    readyMs,
    hiddenAtMs: null,
    barMs,
    shownAtMs: shownAt(ctx.shownAtMs),
    firstByte: ctx.firstByte,
    split: null,
    client: ctx.client,
    connection: ctx.connection,
  };
}

/**
 * The verdict on a load hidden before it was ready, `hiddenAtMs` after the
 * navigation: the visitor waited the bar or more and saw no page (they left,
 * or looked elsewhere). Shorter, it says nothing about the load. PURE.
 */
export function judgeHiddenLoad(
  m: LoadMilestones,
  hiddenAtMs: number,
  ctx: Context,
): SlowPageLoadPayload | null {
  const barMs = ctx.barMs ?? SLOW_PAGE_LOAD_BAR_MS;
  // A page never ready for longer than a plausible load is still the worst
  // load of all: clamped, never dropped.
  const hidden = wholeMs(Math.min(hiddenAtMs, MAX_LOAD_MS));
  if (hidden === null || hidden < barMs) return null;
  return {
    phase: "not-ready",
    ttfbMs: wholeMs(m.ttfbMs),
    fcpMs: wholeMs(m.fcpMs),
    readyMs: null,
    hiddenAtMs: hidden,
    barMs,
    shownAtMs: shownAt(ctx.shownAtMs),
    firstByte: ctx.firstByte,
    split: null,
    client: ctx.client,
    connection: ctx.connection,
  };
}

/** The verdict on one page load so far. */
export type LoadVerdict =
  /** Not ready yet and visible throughout (or not shown yet): wait for more. */
  | { kind: "pending" }
  /** Ready under the bar, or hidden before the bar with no wait to report. */
  | { kind: "fast" }
  | { kind: "slow"; payload: SlowPageLoadPayload }
  /**
   * No one waited for it (the intake's page-declared drop reasons): its
   * milestones measure the visitor, not the load — counted, never filed.
   */
  | { kind: "not-waited"; reason: PageDropReason };

/**
 * The one verdict on a page load: a load is judged only on what the visitor
 * could see, from when they could see it. A page still prerendering is not
 * judged yet; once shown (from its navigation's start, or a prerender's
 * activation) its milestones count from then — a prerender that was ready
 * when shown waited for nothing, one still loading is the visitor's wait like
 * any other. Visible from then until ready → judged ready (slow at or past the
 * bar); not visible at some instant before ready → the visitor waited until
 * then: `not-ready` when that was the bar or more, else not waited at all (a
 * background load).
 *
 * `m`: on the page's own clock (navigation start = 0). `awaitPaint`: the
 * browser times paint, so ready also needs the first contentful paint. PURE.
 */
export function judgeLoad(
  m: LoadMilestones,
  shown: PageShown,
  ctx: Context & { awaitPaint: boolean },
): LoadVerdict {
  if (shown.kind === "not-shown-yet") return { kind: "pending" };
  const withShown = { ...ctx, shownAtMs: prerenderShownAtMs(shown) };
  // The visitor's wait for each milestone: none reached only after a hide
  // (the tab being shown again). The first byte is the server's whatever the
  // tab did, so it is kept from when the page was shown.
  const waited: LoadMilestones = {
    ttfbMs: m.ttfbMs === null ? null : Math.max(0, m.ttfbMs - shown.fromMs),
    fcpMs: waitedForMs(shown, m.fcpMs),
    readyMs: waitedForMs(shown, m.readyMs),
  };
  const complete =
    waited.readyMs !== null && (!ctx.awaitPaint || waited.fcpMs !== null);
  if (complete) {
    const payload = judgeReadyLoad(waited, withShown);
    return payload ? { kind: "slow", payload } : { kind: "fast" };
  }
  const shownFor = shownForMs(shown);
  if (shownFor === null) return { kind: "pending" };
  const barMs = ctx.barMs ?? SLOW_PAGE_LOAD_BAR_MS;
  if (shownFor < barMs) {
    return { kind: "not-waited", reason: "background-load" };
  }
  const payload = judgeHiddenLoad(
    { ...waited, readyMs: null },
    shownFor,
    withShown,
  );
  return payload ? { kind: "slow", payload } : { kind: "fast" };
}

const MOBILE_OSES: ReadonlySet<StallClient["os"]> = new Set(["ios", "android"]);

/**
 * One row per (phase, phone or not): a bounded set of ten, each counting
 * every slow load of its kind, its latest sample the row's payload and path.
 */
export function slowPageLoadFingerprint(p: SlowPageLoadPayload): string {
  return `${p.phase}:${MOBILE_OSES.has(p.client.os) ? "mobile" : "desktop"}`;
}

const PHASE_WORDS: Record<SlowLoadPhase, string> = {
  server: "mostly before the first byte",
  "first-paint": "mostly before the first paint",
  "no-frame": "mostly the browser drawing no frame",
  "app-ready": "mostly the app starting after the first paint",
  "not-ready": "hidden before it was ready",
};

function seconds(ms: number | null): string {
  return ms === null ? "—" : `${(ms / 1000).toFixed(1)} s`;
}

/** The parts in the order the browser goes through them. */
const SPLIT_WORDS: [keyof StoredFirstByteSplit, string][] = [
  ["beforeFetchMs", "redirect/setup"],
  ["queueMs", "before DNS"],
  ["dnsMs", "DNS"],
  ["stallMs", "DNS→connect"],
  ["tcpMs", "TCP"],
  ["tlsMs", "TLS"],
  ["sendMs", "connect→request"],
  ["waitMs", "request→response"],
];

/**
 * `DNS 312 ms + TCP 905 ms + …` — the first byte's nonzero parts, over h2/h3.
 * A split recorded before its gaps were named shows their sum as `other`.
 */
function splitWords(split: StoredFirstByteSplit): string {
  const quic = split.protocol?.startsWith("h3") ?? false;
  const parts = SPLIT_WORDS.flatMap(([key, label]) => {
    const ms = split[key];
    const word = quic && key === "tlsMs" ? "QUIC" : label;
    return typeof ms === "number" && ms > 0 ? [`${word} ${ms} ms`] : [];
  });
  const named =
    split.queueMs !== undefined &&
    split.stallMs !== undefined &&
    split.sendMs !== undefined;
  if (!named && split.otherMs > 0) parts.push(`other ${split.otherMs} ms`);
  const over = split.protocol ? ` over ${split.protocol}` : "";
  return `${parts.join(" + ")}${over}`;
}

/** The report's one-line message. */
export function slowPageLoadSummary(p: SlowPageLoadPayload): string {
  const head =
    p.phase === "not-ready"
      ? `Slow page load: not ready after ${seconds(p.hiddenAtMs)}`
      : `Slow page load: ready after ${seconds(p.readyMs)}`;
  const net = p.connection ? `, ${p.connection}` : "";
  // Its times count from when the visitor asked for it, not from the load.
  const prerendered =
    p.shownAtMs === null
      ? ""
      : ` [prerendered: shown ${seconds(p.shownAtMs)} into its load; times from then, the split's from the navigation]`;
  // A connection the browser did not time (reused, or Safari's untimed setup)
  // hides any setup in the later parts, so a long request→response is not the
  // server's alone. Said FIRST: the import keeps a message's start (300 chars).
  const untimed =
    p.firstByte && !connectionTimed(p.firstByte)
      ? ", connection untimed (reused or unreported)"
      : "";
  const firstByte = p.firstByte
    ? ` [first byte${untimed}: ${splitWords(p.firstByte)}]`
    : "";
  const words = p.split ? loadSplitWords(p.split) : "";
  const rest = words ? ` [${words}]` : "";
  // The import keeps 300 characters: what explains this phase goes first.
  const why = p.phase === "server" ? firstByte + rest : rest + firstByte;
  return `${head} (first byte ${seconds(p.ttfbMs)}, first paint ${seconds(p.fcpMs)}) — ${PHASE_WORDS[p.phase]}${prerendered}; ${p.client.os}/${p.client.family}${net}${why}`;
}
