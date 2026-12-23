import { flushSync } from "react-dom";
import { hasLayoutEngine } from "@plugins/primitives/plugins/dom/plugins/box-presence/web";
// Evaluated first: the painted-frame watch wraps the browser's ResizeObserver
// before the delivery watch below wraps it again.
import "./painted-frames";

/**
 * A layout read: runs once the frame is styled and laid out. It may set React
 * state (committed before paint, with every other read's) and may return a
 * WRITE — a DOM mutation that depends on what it read — which runs after every
 * read of the batch, so no write sits between two reads.
 */
export type AfterLayoutRead = () => void | (() => void);

interface Entry {
  read: AfterLayoutRead;
  /**
   * Where the read stands, every exit settled: `queued` until its pass runs
   * it, `writing` from its read to the end of the write it returned (in the
   * same pass), then `done`; `cancelled` by its owner; `dropped` when the
   * phase gave up on a loop ({@link MAX_PASSES}) — never left `queued`, so a
   * {@link layoutRead} handle never reads as queued for a read that will
   * never run.
   */
  state: EntryState;
  /** What the read is about — the elements it measures — named by the loop
   * error (see {@link AfterLayoutSubject}). */
  about: AfterLayoutSubject | undefined;
  /** Where the read was queued — the caller's frame, taken only in a phase's
   * last {@link TRACED_PASSES} passes (see {@link drain}), so the loop error
   * names who queued each read beside what it measures. */
  origin: string | null;
}

type EntryState = "queued" | "writing" | "done" | "cancelled" | "dropped";

/**
 * The elements a read measures, asked only when a phase loops: the loop error
 * names each by its `data-source` (the file:line that rendered it) or tag and
 * class — the observer a minified stack frame cannot name. A getter, because
 * what a read measures is often resolved inside it (a target getter, a ref
 * filled by the commit that queued it).
 */
export type AfterLayoutSubject = () =>
  Element | readonly Element[] | null | undefined;

/**
 * Passes one phase may take before it is a loop: each pass's commit may mount
 * readers that queue the next. Real trees settle in two or three; reaching the
 * cap means a read keeps re-queueing itself, which would otherwise freeze the
 * frame forever.
 */
export const MAX_PASSES = 50;

/**
 * The passes before {@link MAX_PASSES} whose queued reads record where they
 * were queued: enough for a loop of a few reads to show every one of them, and
 * nothing at all for a phase that settles (a stack costs microseconds, taken
 * for every read of a frame it would add up).
 */
const TRACED_PASSES = 3;

/** True while {@link drain} runs its traced passes: {@link afterLayout} then
 * records each read's origin. */
let tracing = false;

/**
 * Settle passes one phase may take before it is a loop (see {@link settle}).
 * A pass answers every observation the previous one resized, each answer a
 * commit of the observer's tree, so a loop costs passes × that commit with the
 * main thread frozen. Measured on equin.ai's demo (agents, tasks, places;
 * resizes, view switches, classic scrollbars): every one of ~5,000 phases
 * settled in its first pass. A two-state oscillation shows by the third, so
 * ten is ample margin — where fifty froze the frame for seconds before the
 * guard spoke.
 */
const MAX_SETTLE_PASSES = 10;

let pending: Entry[] = [];
let inPhase = false;
/**
 * The elements whose delivery opened the current phase (the root for the
 * trigger's), or null outside a phase. Their shallowest depth bounds what this
 * rendering step can still deliver — see {@link observeInPhase}. Kept as the
 * elements, and walked only when an observation is started, so a delivery that
 * starts none pays nothing.
 */
let phaseDelivered: readonly Element[] | null = null;
let armed = false;
/** A read queued during a delivery outside the phase, waiting for the
 * microtask that drains it (see {@link afterLayout}). */
let drainQueued = false;

/**
 * The targets of the `ResizeObserver` delivery running now — ANY observer's:
 * the app's own (element-size's, the root trigger) or a library's (floating-ui's
 * `autoUpdate`, inside every Base UI popup), which never goes through
 * {@link runAsAfterLayout} and commits React from a microtask of its callback
 * (`computePosition(...).then(() => flushSync(...))`). Set by the page's
 * `ResizeObserver` (see {@link installDeliveryWatch}) when a callback starts,
 * and kept until the rendering step ends — a callback's microtasks run inside
 * the step, before the browser gathers the next broadcast — so whatever runs
 * there knows the browser can no longer deliver a notification at or above
 * these targets in this step. Null outside a delivery.
 */
let delivery: readonly Element[] | null = null;
let deliveryEndScheduled = false;
let trigger: ResizeObserver | null = null;

/**
 * One observation on the page: started through {@link observeInPhase}, or a
 * library observer's own `observe()` (floating-ui's `autoUpdate`, inside every
 * popup), which the delivery watch routes here (see
 * {@link installDeliveryWatch}).
 */
interface Observation {
  observer: ResizeObserver;
  el: Element;
  options: ResizeObserverOptions | undefined;
  /** The observer's response to a resize, run in the phase that caused it when
   * the browser could no longer deliver it there (see {@link settle}). */
  onHeldBack: (() => void) | undefined;
  /** The animation frame that (re)starts it, while one is pending. */
  frame: number | null;
  released: boolean;
}

/** Every live observation on the page — the app's observers start here
 * (`no-raw-resize-observer`), a library's are routed here by the delivery
 * watch — so this is the whole set the browser's depth rule can hold back. */
const observations = new Set<Observation>();

/** A library observer's observations, by target: what its `unobserve` and
 * `disconnect` release. */
const libraryObservations = new WeakMap<
  ResizeObserver,
  Map<Element, Observation>
>();

/** The browser's own `observe` / `unobserve` on a delivery-watched observer,
 * past its overrides (which route a library's calls through {@link start}). */
const NATIVE = Symbol("after-layout.native");

interface NativeCalls {
  observe(el: Element, options?: ResizeObserverOptions): void;
  unobserve(el: Element): void;
}

function nativeCalls(observer: ResizeObserver): NativeCalls {
  const own = (observer as { [NATIVE]?: NativeCalls })[NATIVE];
  // An observer without the overrides (created before the watch, a test's
  // stand-in) is asked directly.
  return own ?? observer;
}

/** What this module starts an observation with. */
function observeNative(
  observer: ResizeObserver,
  el: Element,
  options?: ResizeObserverOptions,
): void {
  nativeCalls(observer).observe(el, options);
}

/** What this module stops an observation with. */
function unobserveNative(observer: ResizeObserver, el: Element): void {
  nativeCalls(observer).unobserve(el);
}

/**
 * The box of every observation at or above the running phase's delivery, as it
 * was before the phase's first commit — taken lazily by {@link commitInPhase},
 * so a phase that commits nothing reads nothing. Compared when the phase ends.
 */
let snapshot: Map<Observation, Box | null> | null = null;

/** Set by every {@link commitInPhase}: {@link settle} clears it before each
 * held-back response and reads it after, to tell which responses committed. */
let committed = false;

/**
 * What committed in the running {@link settle} pass, recorded only in a
 * settle's last {@link TRACED_PASSES} passes (null otherwise, so a frame that
 * settles records nothing): the observations whose response committed, and
 * the reads drained after them — those live when they ran (one its hook
 * cancels later still drove the pass). A read queued in such a pass records
 * where it was queued, as in {@link drain}'s own last passes. Named only if
 * the settle loops (see {@link describeDrivers}).
 */
let settleTrace: PassTrace | null = null;

interface PassTrace {
  responders: Observation[];
  reads: Entry[];
}

/**
 * A DOM without a layout engine (jsdom; its test setup declares it) has no
 * frame to wait for and nothing a read could force: its reads run at once,
 * where they are queued — the synchronous measure a test asserts right after
 * render. Not a fallback: there is no "after layout" in such a document.
 */
let atOnce = !hasLayoutEngine();

/** Set by {@link manualPhase}: reads queue, and only the test runs them. */
let manual = false;

/**
 * Under jsdom, queue reads as a browser does and run the phase on demand —
 * this module's own drain (passes, writes after reads, the loop guard and
 * what it drops), not a test's copy of it. For a test whose subject depends
 * on WHEN its reads run (two owners reading in one pass, a read dropped by a
 * loop). Returns the phase runner and the restore.
 */
export function manualPhase(): { runPhase: () => void; restore: () => void } {
  const was = atOnce;
  atOnce = false;
  manual = true;
  return {
    runPhase: () => runAsAfterLayout(noop, [document.documentElement]),
    restore: () => {
      atOnce = was;
      manual = false;
      // Settled, so a handle that outlives the test queues again.
      for (const e of pending) if (e.state === "queued") e.state = "cancelled";
      pending = [];
    },
  };
}

/**
 * Run `read` once the browser has styled and laid out the current frame, and
 * before it paints — where layout facts are already computed, so reading them
 * costs nothing.
 *
 * Called from a layout effect, a ref callback or anywhere else on React's
 * commit path, a direct read (`getBoundingClientRect`, `getComputedStyle`,
 * `offsetWidth`…) forces the browser to recompute style and layout for the
 * whole dirty document right there, and again for the next read after any
 * write. Deferred here, every read of the frame runs in ONE batch after the
 * browser's own style/layout pass: reads first, then the writes they returned,
 * all inside one `flushSync`, so their React updates commit before paint (no
 * first-paint flash) and pay one incremental restyle together.
 *
 * The phase is a `ResizeObserver` delivery (the rendering step's one callback
 * point between layout and paint), armed by observing the root element afresh.
 * Readers mounted by the phase's own commit run in the same phase. Returns a
 * cancel (for an effect's cleanup).
 */
export function afterLayout(
  read: AfterLayoutRead,
  about?: AfterLayoutSubject,
): () => void {
  if (atOnce) {
    read()?.();
    return noop;
  }
  const entry = enqueue(read, about, traceStack());
  return () => {
    if (entry.state === "queued") entry.state = "cancelled";
  };
}

/**
 * One reader's read, queued at most once at a time: {@link afterLayout} with
 * the "is my read queued?" bookkeeping kept HERE, where the read's fate is
 * known — so no caller keeps a flag of its own. A caller's flag outlived a
 * read the phase dropped on a loop: set when queued, cleared only by the read
 * running, it stayed set and its owner never queued again (a scroll owner
 * that never corrected its scroller again, a mutation watch that never
 * delivered again; task-1797581097-hmd0wf).
 *
 * - `queue()` queues the read unless it is queued already (one read per
 *   pass, however many triggers). Called from the read itself, it queues the
 *   read again for the next pass.
 * - `state`: `queued` (it will run), `writing` (it ran and the write it
 *   returned has not run yet — later in the same pass), else `idle`: never
 *   queued, ran, cancelled, or dropped by a phase that gave up — every exit
 *   settles it, so the next `queue()` always queues.
 * - `cancel()`: a queued read does not run (an effect's cleanup); the handle
 *   stays usable.
 */
export interface LayoutRead {
  queue(): void;
  cancel(): void;
  readonly state: "idle" | "queued" | "writing";
}

export function layoutRead(
  read: AfterLayoutRead,
  about?: AfterLayoutSubject,
): LayoutRead {
  let current: Entry | null = null;
  return {
    queue() {
      if (current?.state === "queued") return;
      if (atOnce) {
        current = { read, state: "writing", about, origin: null };
        const entry = current;
        try {
          read()?.();
        } finally {
          if (entry.state === "writing") entry.state = "done";
        }
        return;
      }
      current = enqueue(read, about, traceStack());
    },
    cancel() {
      if (current?.state === "queued") current.state = "cancelled";
    },
    get state() {
      const s = current?.state;
      return s === "queued" || s === "writing" ? s : "idle";
    },
  };
}

/** The stack of a public entry point, taken only while the phase records
 * where reads were queued (see {@link queuedAt}). */
function traceStack(): string | undefined | null {
  return tracing || settleTrace !== null ? new Error().stack : null;
}

function enqueue(
  read: AfterLayoutRead,
  about: AfterLayoutSubject | undefined,
  stack: string | undefined | null,
): Entry {
  const entry: Entry = {
    read,
    state: "queued",
    about,
    origin: stack === null ? null : queuedAt(stack),
  };
  pending.push(entry);
  if (!inPhase) schedulePhase();
  return entry;
}

/**
 * Run `fn` as part of the after-layout phase: a `ResizeObserver` callback
 * (element-size's) is already past layout, so reads queued by what it does —
 * a `flushSync` commit mounting new readers — run at its end, in the same
 * frame, rather than arming a fresh observation mid-delivery (which the browser
 * would defer to the next frame with a "loop completed" error).
 */
export function runAsAfterLayout(
  fn: () => void,
  delivered: readonly Element[],
): void {
  if (inPhase) {
    fn();
    return;
  }
  inPhase = true;
  phaseDelivered = delivered;
  try {
    fn();
    drain();
    settle();
  } finally {
    inPhase = false;
    phaseDelivered = null;
    snapshot = null;
    // Reads a throw left queued (the callback's own, or a held-back
    // response's, before its drain): run at the next frame, never stranded
    // in a queue no phase is scheduled for — and never in this step, where
    // a throw each phase would spin microtasks forever.
    if (pending.length > 0) scheduleStranded();
  }
}

let strandedFrame = false;
function scheduleStranded(): void {
  if (strandedFrame) return;
  strandedFrame = true;
  requestAnimationFrame(() => {
    strandedFrame = false;
    if (pending.length > 0 && !inPhase) schedulePhase();
  });
}

/**
 * Commit React updates (`flushSync`) as part of the phase: the one way an
 * observer callback, or a read the phase drains, commits before paint.
 *
 * A commit inside a delivery can resize any element — the chrome above the
 * measured box, a fixed band, the box itself. The browser delivers, in this
 * rendering step, only resizes of elements DEEPER than the delivery's
 * shallowest target; anything at or above it would be held back to the next
 * frame, painted stale meanwhile, and reported as "ResizeObserver loop
 * completed with undelivered notifications". So before the phase's first
 * commit, the box of every observation at or above the delivery is recorded;
 * when the phase ends, every one the phase resized is answered in the phase
 * itself (its observer's `onHeldBack`, which may commit in turn) and its
 * browser observation restarted at the next frame, where it can be delivered —
 * nothing is left for the browser to hold back. Outside a phase (an ordinary
 * React commit, before layout) it is a plain `flushSync`.
 */
export function commitInPhase(update: () => void): void {
  if (inPhase && snapshot === null) snapshot = snapshotObservations();
  committed = true;
  flushSync(update);
}

/**
 * Start observing `el`, where the browser can deliver its notifications, and
 * keep it there. Returns the release (unobserves, cancels a pending start) —
 * call it instead of `unobserve`, so the observation leaves the phase's set.
 *
 * Inside a phase, the rendering step is mid-delivery: the browser delivers a
 * new observation in this step only when its target is DEEPER than the
 * shallowest element of the broadcast running now; a shallower one (a portal
 * at the body, a fixed band) is held back to the next frame and the step ends
 * with "ResizeObserver loop completed with undelivered notifications". Such a
 * target is observed at the start of the next frame instead (an animation
 * frame callback runs before that frame's observers are gathered), so its first
 * notification arrives exactly when the browser would have delivered it — with
 * no loop. Every caller has already taken its first measure directly, so
 * nothing is late. Outside a phase, and for a deeper target, it observes now.
 *
 * `onHeldBack` is the observer's response to a resize of `el`, run when a
 * commit inside a phase resizes `el` at or above that phase's delivery — a
 * resize the browser could not deliver in this frame (see
 * {@link commitInPhase}). An observer whose response needs the browser's
 * entry passes none: its notification then comes with the restarted
 * observation, at the next frame.
 */
export function observeInPhase(
  observer: ResizeObserver,
  el: Element,
  onHeldBack?: () => void,
): () => void {
  const obs: Observation = {
    observer,
    el,
    options: undefined,
    onHeldBack,
    frame: null,
    released: false,
  };
  observations.add(obs);
  start(obs);
  return () => {
    stop(obs);
    unobserveNative(observer, el);
  };
}

/** Leave the set and cancel a pending start; the caller unobserves. */
function stop(obs: Observation): void {
  obs.released = true;
  observations.delete(obs);
  if (obs.frame !== null) cancelAnimationFrame(obs.frame);
  obs.frame = null;
}

/**
 * A library observer's `observe(el)`, kept as {@link observeInPhase} keeps the
 * app's: started where the browser can deliver it, and — resized by a commit
 * inside a phase where the browser no longer can — stopped and restarted at
 * the next frame, whose first notification brings the library its new size
 * (it has no answer to run in the phase). Observing an observed target again
 * replaces its options, as the browser does.
 */
function observeLibrary(
  observer: ResizeObserver,
  el: Element,
  options: ResizeObserverOptions | undefined,
): void {
  let byTarget = libraryObservations.get(observer);
  if (byTarget === undefined) {
    byTarget = new Map();
    libraryObservations.set(observer, byTarget);
  }
  const previous = byTarget.get(el);
  if (previous !== undefined) stop(previous);
  const obs: Observation = {
    observer,
    el,
    options,
    onHeldBack: undefined,
    frame: null,
    released: false,
  };
  byTarget.set(el, obs);
  observations.add(obs);
  start(obs);
}

function unobserveLibrary(observer: ResizeObserver, el: Element): void {
  const byTarget = libraryObservations.get(observer);
  const obs = byTarget?.get(el);
  if (obs === undefined) return;
  byTarget!.delete(el);
  stop(obs);
}

function forgetLibrary(obs: Observation): void {
  const byTarget = libraryObservations.get(obs.observer);
  if (byTarget?.get(obs.el) !== obs) return;
  byTarget.delete(obs.el);
  observations.delete(obs);
}

function disconnectLibrary(observer: ResizeObserver): void {
  const byTarget = libraryObservations.get(observer);
  if (byTarget === undefined) return;
  for (const obs of byTarget.values()) stop(obs);
  libraryObservations.delete(observer);
}

function start(obs: Observation): void {
  // A delivery outside the phase (a library's observer committing from its
  // callback's microtasks) bounds what this step can deliver just the same.
  const delivered = phaseDelivered ?? delivery;
  if (delivered === null) {
    observeNative(obs.observer, obs.el, obs.options);
    // Delivered in the next step's FIRST broadcast: armed with it, the root
    // trigger shares that broadcast, so its shallowest depth is the root's and
    // a callback committing there may change layout at any depth.
    if (!atOnce) arm();
    return;
  }
  if (depthOf(obs.el) > shallowestDepth(delivered)) {
    observeNative(obs.observer, obs.el, obs.options);
    return;
  }
  startNextFrame(obs);
}

function startNextFrame(obs: Observation): void {
  if (obs.frame !== null) return;
  obs.frame = requestAnimationFrame(() => {
    obs.frame = null;
    if (!obs.released) start(obs);
  });
}

/**
 * What the browser compares an observation by, read the way it reads it: the
 * element's own LAYOUT size — its used width and height (computed style:
 * fractional, untransformed, wherever the box sits) — and its scrollbar
 * gutters (offset minus client size on each axis: a scrollbar appearing
 * narrows the content box without the used size). Never the rendered rect:
 * under a scaled ancestor (a desktop window opens from scale(0.96)) its size
 * comes out of float math on the box's position, so a commit that only MOVED
 * an element "resized" it by 1e-5 px — a resize no ResizeObserver reports,
 * answered here, and when the answer moved anything again, answered again
 * until the loop guard threw (report-1795041429-7egg5c: a sticky header and
 * every table row, identical to 0.1 px across ten passes).
 */
interface Box {
  width: string;
  height: string;
  gutterX: number;
  gutterY: number;
}

function boxOf(el: Element): Box {
  const style = getComputedStyle(el);
  const sized = el as Partial<HTMLElement>;
  return {
    width: style.width,
    height: style.height,
    gutterX: (sized.offsetWidth ?? 0) - el.clientWidth,
    gutterY: (sized.offsetHeight ?? 0) - el.clientHeight,
  };
}

function sameBox(a: Box, b: Box): boolean {
  return (
    a.width === b.width &&
    a.height === b.height &&
    a.gutterX === b.gutterX &&
    a.gutterY === b.gutterY
  );
}

/**
 * The observations a settle loop kept resizing, most-resized first: each named
 * by its element's source (`data-source`, the file:line that rendered it) or
 * tag and class, with its last boxes — `w×h` (layout size) and its scrollbar
 * gutters when it has any. Short:
 * a visitor's report keeps one line of 300 characters.
 */
function describeTrail(trail: ReadonlyMap<Observation, Box[]>): string {
  const ranked = [...trail].sort((a, b) => b[1].length - a[1].length);
  const named = ranked.slice(0, 2).map(([obs, boxes]) => {
    const last = boxes.slice(-3).map(formatBox).join("→");
    return `${elementLabel(obs.el)} ${last}`;
  });
  const more = ranked.length - named.length;
  return named.join("; ") + (more > 0 ? ` (+${more} more)` : "");
}

/**
 * An element by its `data-source` (the file:line that rendered it); else by
 * tag and class, and the nearest ancestor that has one — the component whose
 * markup holds it (a bare `div.sticky` names nothing a reader can open).
 */
function elementLabel(el: Element): string {
  const own = sourceOf(el);
  if (own !== null) return own;
  const cls = el.classList[0];
  const tag = el.tagName.toLowerCase() + (cls === undefined ? "" : `.${cls}`);
  const holder = el.parentElement?.closest("[data-source]");
  const within = holder ? sourceOf(holder) : null;
  return within === null ? tag : `${tag} in ${within}`;
}

function sourceOf(el: Element): string | null {
  const source = el.getAttribute("data-source");
  return source === null || source === "" ? null : source.split("/").pop()!;
}

/**
 * What drove a settle loop, over its last traced passes: the observations
 * whose held-back response committed (`commitInPhase`) — named by their
 * observed element, which the observer's component rendered or measures —
 * and the reads those commits queued (by their subject and where they were
 * queued). Each label counted once per pass it committed in, most first. The
 * resized boxes say what moved; this says whose answer moved them. Short,
 * like {@link describeTrail}.
 */
function describeDrivers(passes: readonly PassTrace[]): string {
  const counts = new Map<string, number>();
  for (const pass of passes) {
    const labels = new Set<string>();
    for (const obs of pass.responders) labels.add(elementLabel(obs.el));
    for (const e of pass.reads) labels.add(`read ${readLabel(e)}`);
    for (const l of labels) counts.set(l, (counts.get(l) ?? 0) + 1);
  }
  if (counts.size === 0) return "none named";
  const ranked = [...counts].sort((a, b) => b[1] - a[1]);
  const named = ranked.slice(0, 2).map(([l, n]) => (n > 1 ? `${l} ×${n}` : l));
  const more = ranked.length - named.length;
  return named.join("; ") + (more > 0 ? ` (+${more} more)` : "");
}

function formatBox(b: Box): string {
  const px = (v: string) => {
    const n = parseFloat(v);
    return Number.isNaN(n) ? v : String(Math.round(n * 10) / 10);
  };
  const layout = `${px(b.width)}×${px(b.height)}`;
  return b.gutterX === 0 && b.gutterY === 0
    ? layout
    : `${layout} gutter ${b.gutterX}×${b.gutterY}`;
}

/**
 * Every connected observation, before the phase's first commit: with its box
 * when the running delivery can no longer reach it (at or above its shallowest
 * target), else null — a deeper one is held back only if the commit DETACHES
 * it (see {@link settle}), which needs no layout read to tell.
 */
function snapshotObservations(): Map<Observation, Box | null> {
  const boxes = new Map<Observation, Box | null>();
  const depth = shallowestDepth(phaseDelivered ?? []);
  // Every observation's depth from one walk of the tree they share: the
  // observed boxes of a page sit in a few subtrees (a list's rows), so a walk
  // per observation re-read the same ancestors once each — ~0.8 ms of every
  // deep delivery's commit on a windowed list (Jukebox, a wheel notch).
  const depths = new Map<Element, number>();
  for (const obs of observations) {
    if (!obs.el.isConnected) {
      // A library observer that drops a detached target without unobserving
      // it must not have it kept alive here: the browser still observes it,
      // only the bookkeeping lets go (a reattached target is observed as
      // before, just no longer settled).
      if (obs.onHeldBack === undefined && obs.frame === null)
        forgetLibrary(obs);
      continue;
    }
    // The root's broadcast reaches every connected depth below it.
    boxes.set(
      obs,
      depth > 0 && depthIn(obs.el, depths) <= depth ? boxOf(obs.el) : null,
    );
  }
  return boxes;
}

/**
 * Answer, in the phase, every resize its commits made where the browser can no
 * longer deliver it (see {@link commitInPhase}): the observation is stopped now
 * (so nothing is held back into a loop error) and restarted at the next frame,
 * and its observer's response runs here — before paint, as an in-time delivery
 * would have. That response may commit and resize more; it is settled the same
 * way, until nothing changes.
 */
function settle(): void {
  // Each observation's boxes across the passes that resized it: what the
  // loop error names, so a report says WHICH observer kept resizing.
  const trail = new Map<Observation, Box[]>();
  // What committed in each traced pass: what the loop error names as its
  // driver.
  const traced: PassTrace[] = [];
  for (let pass = 0; snapshot !== null; pass++) {
    if (pass >= MAX_SETTLE_PASSES) {
      snapshot = null;
      // The driver first: a visitor's report keeps the head of a message
      // (its one line is cut at 300 characters), and the driver is what it
      // must keep.
      throw new Error(
        `afterLayout: still resizing observed elements above the delivery after ${MAX_SETTLE_PASSES} passes in one frame, in its last ${TRACED_PASSES} committed by ${describeDrivers(traced)}; resized ${describeTrail(trail)}`,
      );
    }
    const before = snapshot;
    snapshot = null;
    const resized: Observation[] = [];
    for (const [obs, box] of before) {
      if (obs.released) continue;
      // Detached by the commit while still observed (a component kept its
      // observer on an element React replaced): the browser reports it as a
      // 0×0 box with no depth to speak of, which no delivery in this step can
      // reach — held back, whatever depth it was observed at.
      const detached = !obs.el.isConnected;
      if (!detached && box === null) continue;
      const now = boxOf(obs.el);
      if (!detached && sameBox(box!, now)) continue;
      resized.push(obs);
      if (box === null) {
        trail.set(obs, [...(trail.get(obs) ?? []), now]);
        continue;
      }
      const boxes = trail.get(obs);
      if (boxes === undefined) trail.set(obs, [box, now]);
      else if (!sameBox(boxes[boxes.length - 1]!, box)) boxes.push(box, now);
      else boxes.push(now);
    }
    if (resized.length === 0) return;
    for (const obs of resized) {
      unobserveNative(obs.observer, obs.el);
      startNextFrame(obs);
    }
    if (pass >= MAX_SETTLE_PASSES - TRACED_PASSES) {
      settleTrace = { responders: [], reads: [] };
      traced.push(settleTrace);
    }
    try {
      for (const obs of resized) {
        if (obs.onHeldBack === undefined) continue;
        committed = false;
        obs.onHeldBack();
        if (committed) settleTrace?.responders.push(obs);
      }
      drain();
    } finally {
      settleTrace = null;
    }
  }
}

/** The last delivery's shallowest depth, kept for as long as that delivery is
 * the one asked about: a delivery that starts no observation walks nothing. */
let depthMemo: { of: readonly Element[]; depth: number } | null = null;

function shallowestDepth(delivered: readonly Element[]): number {
  if (depthMemo?.of !== delivered) {
    let min = Infinity;
    for (const el of delivered) min = Math.min(min, depthOf(el));
    depthMemo = { of: delivered, depth: min };
  }
  return depthMemo.depth;
}

/** The element's depth in the flat tree (the root is 0), shadow hosts included
 * — the measure the browser compares observations by. */
function depthOf(el: Element): number {
  let depth = 0;
  let node: Element | null = el;
  while (node !== null && node !== document.documentElement) {
    depth++;
    const parent: Element | null = node.parentElement;
    if (parent !== null) {
      node = parent;
      continue;
    }
    const root = node.getRootNode();
    node = root instanceof ShadowRoot ? root.host : null;
  }
  return depth;
}

/**
 * {@link depthOf}, sharing `known` — the depths found so far in this one read
 * of the tree (never kept past it: the tree changes with every commit). The
 * walk stops at the first ancestor already known, and every element it
 * passed is recorded.
 */
function depthIn(el: Element, known: Map<Element, number>): number {
  const path: Element[] = [];
  let node: Element | null = el;
  let base = 0;
  while (node !== null && node !== document.documentElement) {
    const at = known.get(node);
    if (at !== undefined) {
      base = at;
      break;
    }
    path.push(node);
    const parent: Element | null = node.parentElement;
    if (parent !== null) {
      node = parent;
      continue;
    }
    const root = node.getRootNode();
    node = root instanceof ShadowRoot ? root.host : null;
  }
  // `path` runs from `el` up: its last element is one below `base`.
  for (let i = path.length - 1; i >= 0; i--)
    known.set(path[i]!, base + (path.length - i));
  return base + path.length;
}

function drain(): void {
  if (armed && trigger) {
    unobserveNative(trigger, document.documentElement);
    armed = false;
  }
  // A read's throw neither ends the drain nor strands the reads its pass's
  // commit queued: every pass runs, then the failures are rethrown together.
  const errors: unknown[] = [];
  try {
    for (let pass = 0; pending.length > 0; pass++) {
      if (pass >= MAX_PASSES) {
        const looping = pending;
        pending = [];
        const named = describeOrigins(looping);
        // Settled as dropped: a handle reads idle and queues again at its
        // owner's next trigger, instead of waiting for a read that never runs.
        for (const e of looping) if (e.state === "queued") e.state = "dropped";
        errors.unshift(
          new Error(
            `afterLayout: still queueing reads after ${MAX_PASSES} passes in one frame — a read re-queues itself through the commit it causes; still queued, dropped: ${named}`,
          ),
        );
        break;
      }
      tracing = pass >= MAX_PASSES - TRACED_PASSES;
      errors.push(...drainPass());
    }
  } finally {
    tracing = false;
  }
  if (errors.length === 1) throw errors[0];
  if (errors.length > 1)
    // Headed by the first (the loop error when there is one): a report keeps
    // the head of a message, and a generic one would name nothing.
    throw new AggregateError(
      errors,
      `${messageOf(errors[0])} (+${errors.length - 1} more thrown in the same phase)`,
    );
}

function messageOf(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}

/** Run one batch of the queued reads (see {@link drain}); returns what they
 * threw. */
function drainPass(): unknown[] {
  const batch = pending;
  pending = [];
  if (settleTrace !== null)
    for (const entry of batch)
      if (entry.state === "queued") settleTrace.reads.push(entry);
  // One reader's throw must not cost every other reader of the frame its
  // measure: each runs on its own, and the failures are rethrown after the
  // drain — loudly, as an uncaught error naming them all.
  const errors: unknown[] = [];
  const attempt = (fn: () => void): void => {
    try {
      fn();
    } catch (err) {
      errors.push(err);
    }
  };
  commitInPhase(() => {
    const writes: [Entry, () => void][] = [];
    for (const entry of batch) {
      if (entry.state !== "queued") continue;
      entry.state = "writing";
      attempt(() => {
        try {
          const write = entry.read();
          if (write) writes.push([entry, write]);
        } finally {
          if (writes[writes.length - 1]?.[0] !== entry) entry.state = "done";
        }
      });
    }
    for (const [entry, write] of writes)
      attempt(() => {
        try {
          write();
        } finally {
          entry.state = "done";
        }
      });
  });
  return errors;
}

/**
 * The caller's frame of a stack taken by {@link traceStack}: the first line
 * past this module's own frames — the hook or effect that queued the read.
 */
function queuedAt(stack: string | undefined): string {
  const frames = (stack ?? "")
    .split("\n")
    .map((l) => l.trim())
    .filter((l) => l.startsWith("at ") || l.includes("@"));
  // Frame 0 is traceStack, 1 the public entry point (afterLayout, a
  // handle's queue); the queuer is the next.
  const caller = frames[2] ?? frames[1] ?? "unknown";
  // A page's own origin says nothing (the chunk path after it is the build's
  // artifact, which does); a file path keeps only its file name.
  return caller
    .replace(/^at /, "")
    .replace(/https?:\/\/[^/]+\//, "")
    .replace(/(\(|^)\/(?:[^/()\s]+\/)+/, "$1");
}

/**
 * One read as a loop error names it: what it measures AND where it was queued.
 * Both, because neither says it alone: one element is the subject of many
 * readers (a slot's item box is measured by the adaptive bar's structure
 * watch, a nested slot's axis read, a size hook…), and a minified frame names
 * the hook but not which of its thousand instances. report-1796430664-d5vkzl
 * named only `render-slot.tsx:158` — every slot item box in the app — and
 * the reader driving the loop could not be told from it. A read queued before
 * the traced passes has no frame; one without a subject, only its frame.
 */
function readLabel(entry: Entry): string {
  const subject = subjectOf(entry);
  if (subject === null) return entry.origin ?? "unknown";
  return entry.origin === null
    ? subject
    : `${subject} queued by ${entry.origin}`;
}

/** The elements a read is about, labelled; null when it names none. */
function subjectOf(entry: Entry): string | null {
  if (entry.about === undefined) return null;
  let subject: ReturnType<AfterLayoutSubject>;
  try {
    subject = entry.about();
  } catch (err) {
    // Asked while the loop error is being built: a getter's own failure is
    // named in it, never thrown in its place (which would hide the loop).
    return `(its subject threw: ${err instanceof Error ? err.message : String(err)})`;
  }
  if (subject === null || subject === undefined) return null;
  const els = Array.isArray(subject) ? subject : [subject as Element];
  if (els.length === 0) return null;
  return els.slice(0, 2).map(elementLabel).join("+");
}

/** The distinct places the still-pending reads were queued from, most
 * frequent first — short: a report keeps one line of 300 characters. */
function describeOrigins(entries: readonly Entry[]): string {
  const counts = new Map<string, number>();
  for (const e of entries) {
    if (e.state !== "queued") continue;
    const o = readLabel(e);
    counts.set(o, (counts.get(o) ?? 0) + 1);
  }
  if (counts.size === 0) return "only reads cancelled before they ran";
  const ranked = [...counts].sort((a, b) => b[1] - a[1]);
  const named = ranked.slice(0, 2).map(([o, n]) => (n > 1 ? `${o} ×${n}` : o));
  const more = ranked.length - named.length;
  return named.join("; ") + (more > 0 ? ` (+${more} more)` : "");
}

/**
 * Get queued reads run. Normally that is the root trigger's delivery at the
 * next rendering step. But inside a delivery the phase did not open — a
 * library observer's callback, or a commit in its microtasks (floating-ui
 * positioning a popup mounts the readers of what it shows) — observing the
 * root now is exactly what the browser holds back: the root is at or above
 * every delivery, so the step would end with "ResizeObserver loop completed
 * with undelivered notifications" and the reads would wait a frame. Layout is
 * already computed there, so the reads run as a phase of that delivery
 * instead, in a microtask: after the commit that queued them returns, still
 * inside the step.
 */
function schedulePhase(): void {
  if (manual) return;
  if (delivery === null) {
    arm();
    return;
  }
  if (drainQueued) return;
  drainQueued = true;
  const delivered = delivery;
  queueMicrotask(() => {
    drainQueued = false;
    if (pending.length > 0) runAsAfterLayout(noop, delivered);
  });
}

function arm(): void {
  if (armed || manual) return;
  armed = true;
  trigger ??= new ResizeObserver(() =>
    runAsAfterLayout(noop, [document.documentElement]),
  );
  // A new observation of a box with a size is delivered at the next rendering
  // step, after its layout: the root always has one.
  observeNative(trigger, document.documentElement);
}

function noop(): void {}

/**
 * Make the page's `ResizeObserver` part of the phase, whoever creates it. The
 * app's observers all start through {@link observeInPhase}, but a library
 * creates its own — floating-ui's `autoUpdate` in every popup — and the browser
 * holds back its notifications just the same:
 *
 * - each callback opens {@link delivery} with its targets before it runs, and
 *   the step's end (the first task after it) closes it — a delivery the phase
 *   cannot see is one whose commits arm the root trigger and start shallow
 *   observations where the browser holds them back;
 * - each `observe()` is kept as the app's are ({@link observeLibrary}): a
 *   popup mounted by a commit inside a deep delivery starts its shallow
 *   observations at the next frame, and a popup a phase's commit resizes (its
 *   content changed with the commit) is restarted there instead of held back
 *   into "ResizeObserver loop completed with undelivered notifications".
 *
 * Installed once when this module evaluates, so whatever uses after-layout has
 * it — there is no install step to forget. Returns the uninstall (tests).
 */
export function installDeliveryWatch(): () => void {
  const Native = globalThis.ResizeObserver;
  class DeliveryWatchedResizeObserver extends Native {
    readonly [NATIVE]: NativeCalls = {
      observe: (el, options) => super.observe(el, options),
      unobserve: (el) => super.unobserve(el),
    };
    constructor(callback: ResizeObserverCallback) {
      super((entries, observer) => {
        openDelivery(entries);
        callback.call(observer, entries, observer);
      });
    }
    override observe(el: Element, options?: ResizeObserverOptions): void {
      observeLibrary(this, el, options);
    }
    override unobserve(el: Element): void {
      unobserveLibrary(this, el);
      super.unobserve(el);
    }
    override disconnect(): void {
      disconnectLibrary(this);
      super.disconnect();
    }
  }
  globalThis.ResizeObserver = DeliveryWatchedResizeObserver;
  return () => {
    globalThis.ResizeObserver = Native;
    endDelivery();
  };
}

function openDelivery(entries: readonly ResizeObserverEntry[]): void {
  delivery = entries.map((e) => e.target);
  if (deliveryEndScheduled) return;
  deliveryEndScheduled = true;
  // Every callback of a rendering step, and their microtasks, run inside one
  // task: the step ends with the next task, or at the latest with the next
  // frame's animation callbacks — this one runs before any a delivery
  // scheduled (observeInPhase's next-frame start), so they see no delivery.
  const timer = setTimeout(closeDelivery, 0);
  const frame = requestAnimationFrame(closeDelivery);
  function closeDelivery(): void {
    clearTimeout(timer);
    cancelAnimationFrame(frame);
    endDelivery();
  }
}

function endDelivery(): void {
  deliveryEndScheduled = false;
  delivery = null;
}

if (!atOnce && typeof globalThis.ResizeObserver === "function") {
  installDeliveryWatch();
}
