// ── Does this host lay anything out? ─────────────────────────────────────────
//
// Every browser does; a DOM without a layout engine (jsdom, happy-dom) does
// not: no boxes, no rendering step, no ResizeObserver delivery. Such a host
// says so once, at its entry (`declareNoLayoutEngine`, web/testing), and
// everything that depends on it asks `hasLayoutEngine()`. Never told from the
// user agent: that names one DOM library, and every other one silently took
// the browser's path.

/**
 * On the global, not in this module: it is a fact about the host, and a test
 * that resets the module registry still runs on the same host.
 */
const DECLARED: unique symbol = Symbol.for(
  "@plugins/box-presence:no-layout-engine",
);
const host = globalThis as { [DECLARED]?: true };

let read = false;

/**
 * Declare this process a host with no layout engine (jsdom, happy-dom). Called
 * ONCE, by the test setup, before any test renders. Throws on a second
 * declaration, and after {@link hasLayoutEngine} was already asked (the two
 * answers would disagree inside one run).
 */
export function declareNoLayoutEngine(): void {
  if (host[DECLARED])
    throw new Error(
      "[box-presence] declareNoLayoutEngine called twice — declare it once, at the host's entry.",
    );
  if (read)
    throw new Error(
      "[box-presence] declareNoLayoutEngine called after hasLayoutEngine() was already answered — declare it at the host's entry, before anything that lays out is imported or rendered.",
    );
  host[DECLARED] = true;
}

/** Whether this host has a layout engine: true unless it declared otherwise. */
export function hasLayoutEngine(): boolean {
  read = true;
  return host[DECLARED] !== true;
}
