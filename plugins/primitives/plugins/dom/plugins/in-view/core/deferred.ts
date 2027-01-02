/**
 * On the box of a section deliberately not mounted because it is off screen
 * (`MountWhenNear`). Deferred is not loading: nothing is in flight and nothing
 * will be until the box comes near, so the box is never `aria-busy`. Read by
 * the e2e harness (`page-ready`), which cannot import a web barrel: a deferred
 * box that IS on screen is about to mount, and holds its wait.
 */
export const DEFERRED_ATTR = "data-deferred";
