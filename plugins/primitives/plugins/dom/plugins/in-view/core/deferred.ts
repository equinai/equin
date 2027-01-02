/**
 * On the box of a section deliberately not mounted because it is off screen
 * (`MountWhenNear`), or of a list page whose rows were released for the same
 * reason (data-view's page placeholders). Deferred is not loading: nothing is
 * in flight and nothing will be until the box comes near, so the box is never
 * `aria-busy`. Readers: the e2e harness (`page-ready`) and the agent browser's
 * recordings (`infra/mcp/browser`), for which a deferred box that IS on screen
 * is about to be drawn and holds the wait; the scroll owner (`auto-scroll`) and
 * `css/motion`'s size motion, which treat it as a stand-in for content.
 */
export const DEFERRED_ATTR = "data-deferred";
