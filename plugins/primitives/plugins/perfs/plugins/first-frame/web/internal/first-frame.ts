import {
  firstPaintRecord,
  markBootInstant,
  subscribeBootTrace,
} from "@plugins/primitives/plugins/perfs/plugins/boot-trace/web";

/**
 * The page's first app frame: what may keep it from being painted, and when it
 * was. Both live here so neither can be known without the other — a page
 * hidden for its icons used to look "committed" to the boot, which then
 * started every background download beside the few KB the paint was waiting on.
 */

const hides = new Set<symbol>();
const shown = new Set<() => void>();

/**
 * Hide the document (laid out, focusable, not painted) until the returned
 * function is called; safe to call twice. Call it from a layout effect of the
 * commit it hides. The only way to hold a committed frame back:
 * {@link whenFramePainted} waits for every one.
 *
 * A sheet of its own, not an inline style on <html>. `opacity`, not
 * `visibility`: nothing inherits it (taking it away restyles nothing else) and
 * a field focusing itself in the hidden commit keeps its focus.
 */
export function hideFrame(): () => void {
  const hide = Symbol("hidden frame");
  const sheet = new CSSStyleSheet();
  sheet.replaceSync("html { opacity: 0; }");
  document.adoptedStyleSheets = [...document.adoptedStyleSheets, sheet];
  hides.add(hide);
  return () => {
    if (!hides.delete(hide)) return;
    document.adoptedStyleSheets = document.adoptedStyleSheets.filter(
      (s) => s !== sheet,
    );
    if (hides.size > 0) return;
    for (const l of [...shown]) l();
  };
}

/**
 * How long a shown document may take to be painted before the wait ends
 * anyway: a bound around the browser, which says nothing when it withholds
 * frames from a page it still calls visible (a covered window, an iframe
 * scrolled out of view) or never records a paint (a frame with nothing in it).
 */
export const PAINT_BOUND_MS = 5000;

/**
 * Resolves once what is committed now has been painted: nothing hides the
 * document, the browser has drawn a frame since, and the page's first paint is
 * on record. Called from an effect, it names that commit's frame.
 *
 * - Two frame callbacks: the first runs BEFORE its frame is drawn, the second
 *   once the browser is ready to draw another.
 * - Then the browser's record: on a slow device a drawn frame reaches the
 *   screen well after both callbacks (up to 160 ms measured at a 12× slower
 *   CPU). The record is of the page's FIRST paint: on a load slow enough to
 *   have shown the boot screen it is already in, and the two callbacks are
 *   all there is.
 *
 * It always resolves: at once in a page nobody sees (a background tab, a
 * prerender: no frame there to compete with) or one that gets hidden while
 * waiting, and {@link PAINT_BOUND_MS} after the document was shown otherwise
 * (`first-frame-unpainted` on the boot trace).
 */
export function whenFramePainted(): Promise<void> {
  return new Promise((resolve) => {
    /** Ends the attempt under way: its frame, its bound, its subscription. */
    let abandon = (): void => {};
    const settle = () => {
      abandon();
      shown.delete(look);
      document.removeEventListener("visibilitychange", look);
      resolve();
    };
    const attempt = () => {
      let frame = 0;
      let unsubscribe = (): void => {};
      const bound = setTimeout(() => {
        // Hidden again meanwhile: the last hide's release starts over.
        if (hides.size > 0) return;
        markBootInstant(
          "first-frame-unpainted",
          "paint",
          "No paint seen: background loads start anyway",
        );
        settle();
      }, PAINT_BOUND_MS);
      abandon = () => {
        cancelAnimationFrame(frame);
        clearTimeout(bound);
        unsubscribe();
      };
      const settleIfRecorded = () => {
        if (hides.size === 0 && firstPaintRecord() !== "awaited") settle();
      };
      frame = requestAnimationFrame(() => {
        // Hidden again: that frame showed nothing.
        if (hides.size > 0) return;
        frame = requestAnimationFrame(() => {
          if (hides.size > 0) return;
          unsubscribe = subscribeBootTrace(settleIfRecorded);
          settleIfRecorded();
        });
      });
    };
    function look() {
      if (document.visibilityState !== "visible") return settle();
      abandon();
      if (hides.size === 0) attempt();
    }
    shown.add(look);
    document.addEventListener("visibilitychange", look);
    look();
  });
}
