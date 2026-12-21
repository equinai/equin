import type { Browser, BrowserContext, CDPSession, Page } from "playwright";
import { readyNow } from "@plugins/infra/plugins/deps/deps";
import { createKeyedMutex } from "@plugins/packages/plugins/keyed-mutex/core";
import { armAwakeDeadline } from "@plugins/packages/plugins/deadline/core";
import { launchChromium } from "@plugins/infra/plugins/deps/plugins/playwright-browser/deps";
import { chromium } from "@plugins/infra/plugins/safe-fetch/plugins/browser-fetch/deps";
import {
  AGENT_MARK_HEADER_NAMES,
  markAgentContext,
} from "@plugins/infra/plugins/request-origin/core";
import {
  isGatewayPort,
  LEGACY_GATEWAY_PORT,
  namespaceFromHost,
} from "@plugins/infra/plugins/namespace/core";
import {
  freezeTab,
  MAX_HOST_ERRORS,
  MAX_SESSIONS,
  MAX_TABS,
  thawTab,
  type AgentBrowserHostError,
  type AgentBrowserSession,
} from "../core";
import { browserSessionSource, type HostTarget } from "../shared/protocol";
import { revertSessionWritesOn } from "../shared/revert";
import { landedWritesNote, trackWrites, type WriteDrain } from "./write-drain";
import { LEGACY_IDS } from "@plugins/framework/plugins/product-name/core";

/**
 * The sessions the host holds — the ONE Chromium, a `BrowserContext` per
 * conversation, and each tab's console / network record.
 *
 * Each conversation gets its own context (cookies, storage, viewport), so
 * agents share the process, never the state. Tabs stay alive across tool
 * calls — and, because this lives in the host process rather than the backend,
 * across backend restarts: that is the point. An agent iterates on one failing
 * step instead of relaunching, re-booting the app and replaying the flow.
 *
 * Lifetimes are deadlines reset on use, not polling: a session closes after
 * {@link SESSION_IDLE_MS} untouched (and when its conversation ends — the
 * backend's trigger calls `/close`); the host exits {@link HOST_IDLE_MS} after
 * its last session, taking Chromium with it. "Use" is a tool call (and, for a
 * bounded time after `browser_attach`, the traffic of the script it hands a
 * tab to) — never a page's own traffic: an app keeps fetching on its own (a
 * live socket, telemetry posts), and counting that kept every session that had
 * one of our apps open alive forever.
 *
 * Between calls a session's tabs are frozen (see {@link FREEZE_AFTER_MS}).
 */

/**
 * Longer than a build: the typical agent loop is look → change → build (~10
 * min, which restarts the backend) → look again, and the tabs must still be
 * there for the second look.
 */
export const SESSION_IDLE_MS = 10 * 60_000;
export const HOST_IDLE_MS = 5 * 60_000;
/**
 * A tab renders only while an agent uses it. A page that redraws forever (a
 * WebGL canvas on a ticker, a CSS spinner) costs the machine with nobody
 * looking: four idle Sonata tabs once held ~4.5 cores for hours, back when the
 * headless browser rasterized on the CPU (SwiftShader). It draws on the GPU
 * now (`launchChromium`), which makes a frame cheaper, not free. So once no
 * call has touched a session for this long, its tabs are frozen, and the next call thaws them before it runs. Long enough that an
 * agent reading a result and deciding its next step does not freeze and thaw
 * between calls.
 *
 * Frozen = the page's JavaScript paused in the debugger (`Debugger.pause`; a
 * thaw is `Debugger.disable`, which resumes it, or cancels a pause still
 * pending on a page that ran no JS since). No script runs, so no rAF draws a
 * frame: measured, an idle Sonata song's GPU process fell from ~60 % to 0.
 * `Page.setWebLifecycleState: frozen` is NOT it — headless pages are always
 * visible, and Chromium ignores a freeze of a visible page (scripts kept
 * running, the GPU cost was unchanged); a minimized window is ignored too.
 * The freeze and thaw themselves (and the Page Lifecycle events they keep)
 * are `freezeTab` / `thawTab` in `core`.
 */
export const FREEZE_AFTER_MS = 60_000;
/**
 * How long a `browser_attach` ticket keeps its session rendering and counts
 * its pages' traffic as use: an e2e script drives the tab without one MCP
 * call, and must be neither frozen nor idle-closed mid-run. Bounded, because
 * the host cannot see the script end — a session holds it at most this long
 * after its last attach.
 */
export const SCRIPT_HOLD_MS = 30 * 60_000;
const LOG_CAP = 500;
const BOUND_MS = 30_000;
/**
 * How long closing waits for a session's in-flight writes before reverting
 * anyway: a localhost write answers in milliseconds, so one still open after
 * this is stuck, and must not keep the user's data changed.
 */
const DRAIN_MS = 10_000;
/**
 * An action on an element that never becomes actionable (covered, hidden, a
 * stale ref) fails fast: the agent reads why and retries, rather than waiting
 * out a 30 s budget per attempt. Navigation keeps {@link BOUND_MS}.
 */
const ACTION_MS = 5_000;
export const DEFAULT_VIEWPORT = { width: 1400, height: 900 };

export interface ConsoleEntry {
  t: number;
  /** `log` / `warning` / `error` / … — plus `pageerror`, `dialog` and `download`. */
  type: string;
  text: string;
}

export interface NetworkEntry {
  t: number;
  method: string;
  url: string;
  status: number | null;
  /** Chromium's error text when the request never got a response. */
  failure: string | null;
}

export interface Tab {
  id: string;
  page: Page;
  /** The main frame's title as of its last navigation or load. */
  title: string;
  console: ConsoleEntry[];
  network: NetworkEntry[];
  /** Paused between calls ({@link FREEZE_AFTER_MS}); resumed by the next. */
  frozen: boolean;
  /** The page's own CDP session, opened on its first freeze. */
  cdp: Promise<CDPSession> | null;
  /** Its main frame has committed a document (not the initial empty one). */
  committed: boolean;
}

export interface Session {
  conversationId: string;
  /** Where routes resolve — the latest call's, so a build since takes effect. */
  target: HostTarget;
  /**
   * Every deploy a request of this session reached, stamped with its
   * agent-origin headers: where its writes may be, so what closing reverts.
   */
  origins: Set<string>;
  context: BrowserContext;
  /** Its writes still on the wire, which closing waits for before reverting. */
  writes: WriteDrain;
  tabs: Map<string, Tab>;
  /** The tab a call naming none acts on: the last one used. */
  current: string | null;
  /**
   * The tab the latest call picked (`findTab` / `openTab`). Unlike `current`,
   * a popup committing never moves it, so the tab a running script opens
   * windows from is never the one making room for them.
   */
  acting: string | null;
  nextTab: number;
  openedAt: Date;
  idleDeadline: Date;
  idle: ReturnType<typeof setTimeout> | null;
  /** Freezes the tabs {@link FREEZE_AFTER_MS} after the last call ended. */
  freeze: ReturnType<typeof setTimeout> | null;
  /** Set while a script attached through `browser_attach` may be driving a tab. */
  scriptHold: ReturnType<typeof setTimeout> | null;
}

/** A closed session: what its revert put back, one line per restored entry. */
export interface SessionClosed {
  reverted: string[];
}

let browser: Promise<Browser> | null = null;
const sessions = new Map<string, Session>();
const errors: AgentBrowserHostError[] = [];
let hostIdleExitAt: Date | null = null;
let hostIdle: ReturnType<typeof setTimeout> | null = null;
/** Each launched browser's `bind()` pipe, opened on the first attach ticket. */
const bound = new WeakMap<Browser, Promise<string>>();
/** The tab a page is, so the context's `page` event and `openTab` adopt it once. */
const tabOfPage = new WeakMap<Page, Tab>();

/**
 * Tool calls running per conversation — keyed by id, not session, because a
 * conversation's first call runs before its session exists.
 */
const callsInFlight = new Map<string, number>();
/**
 * One freeze or thaw at a time per conversation: a thaw racing a freeze still
 * in progress would skip the tab the freeze then marks frozen, and the call
 * would act on a page that runs nothing.
 */
const lifecycle = createKeyedMutex("mcp-browser.lifecycle");

/** Wired by the entry: publish the status file, exit when idle. */
let onChange: () => void = () => {};
let onIdle: () => void = () => {};

export function wireHost(hooks: {
  onChange: () => void;
  onIdle: () => void;
}): void {
  onChange = hooks.onChange;
  onIdle = hooks.onIdle;
  armHostIdle();
}

/**
 * Keep a failure the host hit on its own (an idle close, a revert, a dialog
 * dismissal) — nobody is waiting on those to read the error, so it goes into
 * the published status, where the health report shows it, and to stderr.
 */
export function recordHostError(during: string, err: unknown): void {
  const message =
    err instanceof Error ? (err.stack ?? err.message) : String(err);
  console.error(`[agent-browser] ${during}: ${message}`);
  errors.push({ at: new Date().toISOString(), during, message });
  if (errors.length > MAX_HOST_ERRORS) errors.shift();
  onChange();
}

/** Run a piece of background work, keeping its failure. */
function background(during: string, work: () => Promise<unknown>): void {
  work().catch((err: unknown) => recordHostError(during, err));
}

export function hostSnapshot(): {
  idleExitAt: string | null;
  sessions: AgentBrowserSession[];
  errors: AgentBrowserHostError[];
} {
  return {
    idleExitAt: hostIdleExitAt?.toISOString() ?? null,
    sessions: [...sessions.values()].map((s) => ({
      conversationId: s.conversationId,
      target: s.target.kind === "deploy" ? s.target.origin : null,
      origins: [...s.origins],
      openedAt: s.openedAt.toISOString(),
      idleDeadline: s.idleDeadline.toISOString(),
      tabs: [...s.tabs.values()].map((t) => ({
        id: t.id,
        url: t.page.url(),
        title: t.title,
        frozen: t.frozen,
      })),
    })),
    errors: [...errors],
  };
}

async function getBrowser(): Promise<Browser> {
  browser ??= launch();
  try {
    return await browser;
  } catch (err) {
    browser = null;
    throw err;
  }
}

async function launch(): Promise<Browser> {
  // The backend asked for the install before launching this host; reaching
  // here without it is a dependency removed since — say so.
  const installed = await readyNow(chromium);
  if (installed.kind !== "ready") {
    throw new Error(
      `Chromium is not installed (${installed.kind}). Run \`./equin deps install chromium\`.`,
    );
  }
  const launched = await launchChromium(installed.ready, {
    // No `audio`: an agent's pages play into a fake output, never the
    // machine's speakers (`launchChromium`'s audioArgs) — voice mode tested
    // here is asserted from its samples.
    // host.ts's own signal handler closes every session, then exits.
    signals: "process",
    timeout: BOUND_MS,
    args: [
      "--disable-background-networking",
      "--no-first-run",
      "--disable-sync",
      "--disable-component-update",
    ],
  });
  launched.on("disconnected", () => {
    // Crashed or closed: every session went with it. The next call relaunches
    // and a call naming a lost tab fails loudly with "no tab".
    browser = null;
    for (const s of sessions.values()) clearTimers(s);
    sessions.clear();
    armHostIdle();
    onChange();
  });
  return launched;
}

/**
 * The shared browser's pipe endpoint, for an e2e script to `chromium.connect`
 * to. `bind()` serves connections in Playwright's shared-browser mode: each one
 * sees every context and page, and leaves them open when it disconnects — so a
 * script drives a tab of this conversation's own session and the tab outlives
 * the script. Bound lazily (most browsers never see a script) and once per
 * launch; the pipe dies with the browser.
 */
export async function bindEndpoint(): Promise<string> {
  const b = await getBrowser();
  let endpoint = bound.get(b);
  if (!endpoint) {
    endpoint = b.bind(LEGACY_IDS.agentBrowserName).then((r) => r.endpoint);
    bound.set(b, endpoint);
  }
  try {
    return await endpoint;
  } catch (err) {
    bound.delete(b);
    throw err;
  }
}

function armHostIdle(): void {
  if (sessions.size > 0) {
    if (hostIdle) clearTimeout(hostIdle);
    hostIdle = null;
    hostIdleExitAt = null;
    return;
  }
  if (hostIdle) return;
  hostIdleExitAt = new Date(Date.now() + HOST_IDLE_MS);
  hostIdle = setTimeout(() => {
    hostIdle = null;
    if (sessions.size === 0) onIdle();
  }, HOST_IDLE_MS);
}

function clearTimers(session: Session): void {
  if (session.idle) clearTimeout(session.idle);
  if (session.freeze) clearTimeout(session.freeze);
  if (session.scriptHold) clearTimeout(session.scriptHold);
}

function touch(session: Session): void {
  // A closed session's late page events must not re-arm its deadline.
  if (sessions.get(session.conversationId) !== session) return;
  if (session.idle) clearTimeout(session.idle);
  session.idleDeadline = new Date(Date.now() + SESSION_IDLE_MS);
  session.idle = setTimeout(() => {
    background("close-idle-session", () =>
      closeSession(session.conversationId),
    );
  }, SESSION_IDLE_MS);
}

/**
 * A request to a deploy behind the gateway (`http://<namespace>.localhost:<port>`)
 * — this checkout's build, main, any other worktree. Those, and only those,
 * read the agent-origin headers and keep a write ledger to revert; anything
 * else (a CDN, a public website) never sees the headers.
 *
 * The port is any an equin gateway listens on — the per-account range, or the
 * legacy port a moved install still answers on — not one read port: the host
 * is one process per machine, started by whichever backend came first, and a
 * deploy origin is a property of the URL, not of who launched the host.
 */
function isDeployOrigin(url: URL): boolean {
  const port = Number(url.port);
  return (
    url.protocol === "http:" &&
    (isGatewayPort(port) || port === LEGACY_GATEWAY_PORT) &&
    namespaceFromHost(url.host) !== null
  );
}

/** The conversation's session, opened (and the browser launched) on first use. */
export async function getSession(
  conversationId: string,
  target: HostTarget,
): Promise<Session> {
  const existing = sessions.get(conversationId);
  if (existing) {
    existing.target = target;
    touch(existing);
    onChange();
    return existing;
  }
  if (sessions.size >= MAX_SESSIONS) {
    throw new Error(
      `The agent browser already holds ${MAX_SESSIONS} sessions — close one (browser_close) or wait for an idle one to expire.`,
    );
  }
  const b = await getBrowser();
  const source = browserSessionSource(conversationId);
  const context = await b.newContext({
    viewport: DEFAULT_VIEWPORT,
    serviceWorkers: "block",
  });
  // Every request is marked as THIS conversation's, so the durable writes a
  // drive makes are attributable and reverted alone when the session closes;
  // every page is marked too, so person-only recorders (app usage) skip it.
  await markAgentContext(context, source);
  context.setDefaultTimeout(ACTION_MS);
  context.setDefaultNavigationTimeout(BOUND_MS);
  // The headers belong to the deploys only; strip them from every other origin.
  await context.route(
    (url) => !isDeployOrigin(url),
    async (route) => {
      const headers = { ...route.request().headers() };
      for (const name of AGENT_MARK_HEADER_NAMES) delete headers[name];
      await route.continue({ headers });
    },
  );
  // A concurrent first call may have opened one meanwhile.
  const raced = sessions.get(conversationId);
  if (raced) {
    await context.close();
    raced.target = target;
    touch(raced);
    return raced;
  }
  // Other conversations' first calls may have filled the host meanwhile: the
  // check above ran before the awaits.
  if (sessions.size >= MAX_SESSIONS) {
    await context.close();
    throw new Error(
      `The agent browser already holds ${MAX_SESSIONS} sessions — close one (browser_close) or wait for an idle one to expire.`,
    );
  }
  const now = new Date();
  const session: Session = {
    conversationId,
    target,
    origins: new Set(),
    context,
    writes: trackWrites(context, isDeployOrigin),
    tabs: new Map(),
    current: null,
    acting: null,
    nextTab: 1,
    openedAt: now,
    idleDeadline: now,
    idle: null,
    freeze: null,
    scriptHold: null,
  };
  sessions.set(conversationId, session);
  // Every page of the context is a tab — the ones a script attached through
  // `bindEndpoint` opens (and popups) too, not only `openTab`'s.
  context.on("page", (page) => adoptPage(session, page));
  context.on("request", (req) => {
    const url = new URL(req.url());
    if (!isDeployOrigin(url) || session.origins.has(url.origin)) return;
    session.origins.add(url.origin);
    onChange();
  });
  touch(session);
  armHostIdle();
  onChange();
  return session;
}

/**
 * What a call of this conversation must say about the writes its session's
 * pages landed since the last call (`landedWritesNote`), or `null`.
 */
export function takeWritesNote(conversationId: string): string | null {
  const session = sessions.get(conversationId);
  if (!session) return null;
  return landedWritesNote(session.writes.takeLanded(), session.idleDeadline);
}

/** The longest one evaluation in a tab's page may take (a script, a title read). */
export const PAGE_EVAL_MS = BOUND_MS;

/**
 * Run `work` in a tab's page, bounded: Playwright's `evaluate` / `title` take
 * no timeout, and a page that never answers held the call — and the host-wide
 * drive slot under it — for ever (2026-11-30: a blob download's popup never
 * painted, so the recorder's settle script waited on a frame that never came;
 * two such calls held both e2e slots and starved every agent's browser and
 * every e2e script, task-1796058139-kjwp9h). Past the bound the call fails
 * naming the tab; the evaluation is left to the page.
 */
export async function inPage<T>(
  tab: Tab,
  what: string,
  work: (page: Page) => Promise<T>,
): Promise<T> {
  let cancel: () => void = () => {};
  const timedOut = new Promise<never>((_, reject) => {
    cancel = armAwakeDeadline(PAGE_EVAL_MS, () => {
      const url = tab.page.url();
      reject(
        new Error(
          `${what} in tab ${tab.id} (${url === "" ? "an empty page that never loaded — a download's popup?" : url}) did not finish within ${PAGE_EVAL_MS / 1000} s: its page does not answer, or the script never settles. ` +
            `Close the tab (browser_tabs action "close") or name another.`,
        ),
      );
    });
  });
  try {
    return await Promise.race([work(tab.page), timedOut]);
  } finally {
    cancel();
  }
}

/** Open a new tab, recording its console and network from the first request. */
export async function openTab(session: Session): Promise<Tab> {
  // At the cap, adopting the new page closes the oldest tab (`adoptPage`).
  const tab = adoptPage(session, await session.context.newPage());
  session.current = tab.id;
  session.acting = tab.id;
  return tab;
}

/**
 * Make a page of the session's context one of its tabs (once), recording its
 * console and network from then on. Its traffic keeps the session alive only
 * under a script hold ({@link SCRIPT_HOLD_MS}): a script driving a tab makes no
 * MCP call, and must not be idle-closed mid-run.
 */
function adoptPage(session: Session, page: Page): Tab {
  const known = tabOfPage.get(page);
  if (known) return known;
  // The cap holds where pages enter the session, whoever opened them: a tool,
  // a script, a throwaway capture or the page itself (`window.open`, a
  // popup). A page's own windows used to be adopted uncapped, so the host
  // published a status its own schema refuses (tabs ≤ MAX_TABS) and every
  // backend read it as unreadable — every browser call on the machine failed
  // (conv-1797675541-itatcn: six `window.open` from one `browser_javascript`).
  if (session.tabs.size >= MAX_TABS) evictOldestTab(session);
  const tab: Tab = {
    id: `t${session.nextTab++}`,
    page,
    title: "",
    console: [],
    network: [],
    frozen: false,
    cdp: null,
    committed: false,
  };
  const push = <T>(log: T[], entry: T) => {
    log.push(entry);
    if (log.length > LOG_CAP) log.shift();
  };
  page.on("console", (m) =>
    push(tab.console, { t: Date.now(), type: m.type(), text: m.text() }),
  );
  page.on("pageerror", (e) =>
    push(tab.console, {
      t: Date.now(),
      type: "pageerror",
      text: e.stack ?? e.message,
    }),
  );
  // A modal dialog blocks every later action; dismiss it and keep a record.
  page.on("dialog", (d) => {
    push(tab.console, {
      t: Date.now(),
      type: "dialog",
      text: `${d.type()}: ${d.message()} (dismissed)`,
    });
    background("dismiss-dialog", () => d.dismiss());
  });
  // A link that downloads (often into a popup left empty) is said where the
  // agent looks for what its action caused; the file itself is not kept.
  page.on("download", (d) => {
    push(tab.console, {
      t: Date.now(),
      type: "download",
      text: `${d.suggestedFilename()} (${d.url()})`,
    });
  });
  page.on("request", () => {
    if (session.scriptHold) touch(session);
  });
  page.on("requestfinished", (req) => {
    background("record-request", async () => {
      const res = await req.response();
      push(tab.network, {
        t: Date.now(),
        method: req.method(),
        url: req.url(),
        status: res?.status() ?? null,
        failure: null,
      });
    });
  });
  page.on("requestfailed", (req) => {
    // Chromium reports a beacon / 204 whose response already arrived as
    // ERR_ABORTED; it did not fail (same filter as the harness's capture).
    if (req.timing().responseStart >= 0) return;
    push(tab.network, {
      t: Date.now(),
      method: req.method(),
      url: req.url(),
      status: null,
      failure: req.failure()?.errorText ?? "failed",
    });
  });
  // The status names each tab's url and title; refresh them as the page moves.
  const retitle = () => {
    background("read-title", async () => {
      tab.title = await inPage(tab, "reading the title", (p) => p.title());
      onChange();
    });
  };
  page.on("framenavigated", (frame) => {
    if (frame !== page.mainFrame()) return;
    // A page the session did not open (a popup, a script's page) becomes the
    // current tab once it has a document: a link that turns into a download
    // leaves its popup empty for ever, and as the current tab it took every
    // later call (2026-11-30, task-1796058139-kjwp9h).
    // An evicted tab still loading is no tab of the session's any more.
    if (!session.tabs.has(tab.id)) return;
    if (!tab.committed && page.url() !== "" && page.url() !== "about:blank") {
      tab.committed = true;
      session.current = tab.id;
    }
    retitle();
  });
  page.on("load", retitle);
  page.on("close", () => {
    session.tabs.delete(tab.id);
    if (session.current === tab.id) {
      session.current = [...session.tabs.keys()].at(-1) ?? null;
    }
    onChange();
  });
  tabOfPage.set(page, tab);
  session.tabs.set(tab.id, tab);
  onChange();
  return tab;
}

/**
 * Make room for one more tab: close the oldest one that is neither the
 * current tab nor the one the latest call acts on. It leaves the
 * session's tabs at once, so the status never lists more than
 * {@link MAX_TABS}; its page closes in the background, its failure kept.
 */
function evictOldestTab(session: Session): void {
  const oldest = [...session.tabs.values()].find(
    (t) => t.id !== session.current && t.id !== session.acting,
  );
  if (!oldest) {
    throw new Error(
      `Session ${session.conversationId} is at ${MAX_TABS} tabs with none but the current and acting ones to close — MAX_TABS must be at least 3.`,
    );
  }
  session.tabs.delete(oldest.id);
  onChange();
  background(`close-oldest-tab ${oldest.id}`, () =>
    closeBounded(oldest.page.close(), `tab ${oldest.id}`),
  );
}

/** The named tab, else the current one; `null` when the session has none. */
export function findTab(session: Session, id?: string): Tab | null {
  const key = id ?? session.current;
  if (key === null) return null;
  const tab = session.tabs.get(key);
  if (!tab) {
    throw new Error(
      `No tab "${key}" in this session (open: ${[...session.tabs.keys()].join(", ") || "none"}). ` +
        "It was closed, or the browser restarted — open one with browser_navigate.",
    );
  }
  session.current = tab.id;
  session.acting = tab.id;
  return tab;
}

export async function closeTab(session: Session, id: string): Promise<void> {
  const tab = session.tabs.get(id);
  if (!tab) throw new Error(`No tab "${id}" in this session.`);
  await closeBounded(tab.page.close(), `tab ${id}`);
}

/**
 * Run `work` on a THROWAWAY page of the session's context, closed after it —
 * a capture the agent did not ask to see as a tab (`capturePair`). Every page
 * of the context is adopted as a tab ({@link adoptPage}), so it is listed
 * while it lives and takes a tab id; what this keeps is the agent's view:
 * the page is closed whatever `work` did, and the tab that was current is
 * current again. It counts against {@link MAX_TABS} like every page: at the
 * cap, it closes the agent's oldest tab that is not the current one.
 */
export async function withThrowawayPage<T>(
  session: Session,
  work: (page: Page) => Promise<T>,
): Promise<T> {
  const current = session.current;
  const page = await session.context.newPage();
  try {
    return await work(page);
  } finally {
    await closeBounded(page.close(), "throwaway page");
    if (current !== null && session.tabs.has(current)) {
      session.current = current;
      onChange();
    }
  }
}

/**
 * Close a conversation's session: stop it sending anything new, wait for the
 * writes it already sent to land, drop its context, then revert the durable
 * writes IT made on every deploy it reached — its own request-origin source only, so
 * another conversation's session or an e2e run on the same deploy keeps
 * theirs. Returns null when there was none, else what the revert put back.
 */
export async function closeSession(
  conversationId: string,
): Promise<SessionClosed | null> {
  const session = sessions.get(conversationId);
  if (!session) return null;
  sessions.delete(conversationId);
  clearTimers(session);
  try {
    const drained = await session.writes.drain(DRAIN_MS);
    if (drained.kind === "timeout") {
      recordHostError(
        `drain-writes ${conversationId}`,
        new Error(
          `${drained.pending.length} write(s) still unanswered after ${DRAIN_MS}ms, reverting anyway — if one lands later it is not reverted: ${drained.pending.join(", ")}`,
        ),
      );
    }
    await closeBounded(session.context.close(), "context");
    const reverted = await revertSessionWritesOn(
      [...session.origins],
      conversationId,
    );
    return { reverted };
  } finally {
    armHostIdle();
    onChange();
  }
}

/** Close every session (reverting each) and Chromium — the host is leaving. */
export async function closeAll(): Promise<void> {
  for (const id of [...sessions.keys()]) {
    await closeSession(id).catch((err: unknown) =>
      recordHostError(`close-session ${id}`, err),
    );
  }
  const closing = browser;
  browser = null;
  if (closing) await closeBounded((await closing).close(), "browser");
}

/**
 * A close that never waits forever: `browser.close()` once wedged main's job
 * queue (see prototypes/thumbnails `closeBrowser`). A timed-out close is
 * recorded and abandoned — the state is already dropped on this side.
 */
async function closeBounded(p: Promise<void>, what: string): Promise<void> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<"timeout">((resolve) => {
    timer = setTimeout(() => resolve("timeout"), BOUND_MS);
  });
  try {
    if ((await Promise.race([p, timeout])) === "timeout") {
      recordHostError(
        `close ${what}`,
        new Error(`did not return within ${BOUND_MS}ms`),
      );
    }
  } finally {
    clearTimeout(timer);
  }
}

// ── Calls, freezing, script holds ─────────────────────────────────────────

/**
 * Run one tool call of a conversation: its session's tabs are thawed before
 * the call and frozen {@link FREEZE_AFTER_MS} after the last running call ends
 * (unless a script hold says a script may be driving them).
 */
export async function inCall<T>(
  conversationId: string,
  work: () => Promise<T>,
): Promise<T> {
  callsInFlight.set(
    conversationId,
    (callsInFlight.get(conversationId) ?? 0) + 1,
  );
  try {
    const session = sessions.get(conversationId);
    if (session) {
      if (session.freeze) clearTimeout(session.freeze);
      session.freeze = null;
      await thaw(session);
    }
    return await work();
  } finally {
    const left = (callsInFlight.get(conversationId) ?? 1) - 1;
    if (left === 0) callsInFlight.delete(conversationId);
    else callsInFlight.set(conversationId, left);
    const session = sessions.get(conversationId);
    if (session && left === 0) armFreeze(session);
  }
}

/**
 * A script is about to drive one of this session's tabs (`browser_attach`):
 * keep every tab rendering, and count the pages' traffic as use, for
 * {@link SCRIPT_HOLD_MS} from now.
 */
export function holdForScript(session: Session): void {
  if (session.scriptHold) clearTimeout(session.scriptHold);
  session.scriptHold = setTimeout(() => {
    session.scriptHold = null;
    if (sessions.get(session.conversationId) === session) armFreeze(session);
  }, SCRIPT_HOLD_MS);
}

function armFreeze(session: Session): void {
  if (session.freeze) clearTimeout(session.freeze);
  session.freeze = setTimeout(() => {
    session.freeze = null;
    if (sessions.get(session.conversationId) !== session) return;
    if (session.scriptHold || callsInFlight.has(session.conversationId)) return;
    background("freeze-tabs", () => setFrozen(session, true));
  }, FREEZE_AFTER_MS);
}

function thaw(session: Session): Promise<void> {
  return setFrozen(session, false);
}

function setFrozen(session: Session, frozen: boolean): Promise<void> {
  return lifecycle.run(session.conversationId, () =>
    applyFrozen(session, frozen),
  );
}

async function applyFrozen(session: Session, frozen: boolean): Promise<void> {
  // Re-checked under the lock: a call may have begun since the timer fired.
  if (
    frozen &&
    (session.scriptHold !== null ||
      callsInFlight.has(session.conversationId) ||
      sessions.get(session.conversationId) !== session)
  ) {
    return;
  }
  let changed = false;
  for (const tab of session.tabs.values()) {
    if (tab.frozen === frozen || tab.page.isClosed()) continue;
    tab.cdp ??= session.context.newCDPSession(tab.page);
    const cdp = await tab.cdp;
    await (frozen ? freezeTab(cdp) : thawTab(cdp));
    tab.frozen = frozen;
    changed = true;
  }
  if (changed) onChange();
}
