/**
 * Waiting for the page to stop SAYING it is loading.
 *
 * Network idle measures the page's own requests, not whether the app has what
 * it needs: work a page waits on can run where no page listener sees it — on
 * /demo the whole host boots in a SharedWorker, fetching its modules and then
 * building its database, while the page shows `Loading…` with nothing in
 * flight (see `network-idle.ts`). What the app does say is which regions are
 * still loading: every `Loading` (`primitives/loading`) is `aria-busy`, and a
 * surface without its data yet renders one ("not known yet is a state to
 * render"). So "settled" is: no visible `aria-busy` region left.
 *
 * A section the app deliberately has not mounted because it is off screen
 * (`MountWhenNear`), or a list page whose rows it released for the same reason
 * (both marked `DEFERRED_ATTR`), is not loading and is not waited
 * for. On screen it is about to mount, and is: the app hears of a scroll a
 * frame or more after it, and the mark stays until React has committed.
 */
import type { Locator, Page } from "playwright";
import { DEFERRED_ATTR } from "@plugins/primitives/plugins/dom/plugins/in-view/core";
import { waitFor, type Settled } from "./wait";

/**
 * How long the page may take to draw the frame that says which deferred
 * sections are on screen — for a page that runs but draws nothing.
 */
const SIGHT_MS = 1_000;

/**
 * The regions of `scope` (a page, or one region of it) still loading: the
 * visible `aria-busy` ones, each named by its label or text — a hidden one (a
 * kept-alive tab in the background) is not what the page shows — and the
 * deferred sections on screen, which are about to mount: clipped by their
 * scrollers, as the app's own observer sees them. When the page does not say
 * which are on screen, that is a region of its own, never read as "none".
 *
 * Both sets are taken in one tick: read one after the other, a region that
 * settled in between could bring a deferred section on screen unseen.
 */
export async function busyRegions(scope: Page | Locator): Promise<string[]> {
  return scope.locator(`[aria-busy="true"], [${DEFERRED_ATTR}]`).evaluateAll(
    async (els, { deferredAttr, sightMs }) => {
      const busy = els
        .filter((el) => el.getAttribute("aria-busy") === "true")
        // checkVisibility is Safari 17.4+; a browser without it shows any
        // element that has a box.
        .filter((el) =>
          typeof el.checkVisibility === "function"
            ? el.checkVisibility()
            : el.getClientRects().length > 0,
        )
        .map((el) => {
          const label =
            el.getAttribute("aria-label") ?? (el.textContent || el.tagName);
          const text = label.replace(/\s+/g, " ").trim();
          return text.length > 60 ? `${text.slice(0, 60)}…` : text;
        });
      const deferred = els.filter((el) => el.hasAttribute(deferredAttr));
      if (deferred.length === 0) return busy;
      const mounting = await new Promise<string[]>((resolve) => {
        const done = (regions: string[]) => {
          clearTimeout(timer);
          observer.disconnect();
          resolve(regions);
        };
        // One delivery holds every target's first observation.
        const observer = new IntersectionObserver((entries) =>
          done(
            entries
              .filter((e) => e.isIntersecting)
              .map(() => "a deferred part on screen, not drawn yet"),
          ),
        );
        const timer = setTimeout(
          () => done(["deferred sections (on screen or not: no answer)"]),
          sightMs,
        );
        for (const el of deferred) observer.observe(el);
      });
      return [...busy, ...mounting];
    },
    { deferredAttr: DEFERRED_ATTR, sightMs: SIGHT_MS },
  );
}

/**
 * Re-read until no region of `scope` is loading ({@link busyRegions}). Never throws
 * on timeout: the result says whether it settled and which regions were still
 * loading, for the caller to report.
 */
export async function waitForNotBusy(
  scope: Page | Locator,
  opts: { timeoutMs?: number } = {},
): Promise<Settled<string[]>> {
  return waitFor(
    () => busyRegions(scope),
    (busy) => busy.length === 0,
    { timeoutMs: opts.timeoutMs },
  );
}
