import type { PressedMovedFault } from "@plugins/primitives/plugins/dom/plugins/auto-scroll/web";
import { isScrollOwned } from "@plugins/primitives/plugins/dom/plugins/auto-scroll/plugins/owned-mark/core";
import { collectMeta } from "@plugins/primitives/plugins/ui-context/web";
import { report } from "@plugins/reports/web";
import {
  scrollAnchorMovedPlace,
  type ScrollAnchorMovedPayload,
} from "@plugins/reports/plugins/scroll-anchor-moved/core";

type ElementInfo = ScrollAnchorMovedPayload["pressed"];

function infoOf(el: Element): ElementInfo {
  const meta = collectMeta(el);
  return {
    element: meta.element,
    path: meta.path,
    source: meta.source,
    owner: meta.owner,
    selector: meta.selector,
  };
}

// One filing per scroller per page: every press on the same bug repeats it,
// and the server already counts occurrences by fingerprint (the scroller's
// place, `scrollAnchorMovedFingerprint`).
const filed = new Set<string>();

// The handler of auto-scroll's `pressedMovedSink`, drained through a
// `ReportSinks.Collector` keyed by `primitives.dom.auto-scroll`: auto-scroll
// must not import `reports` (nor ui-context), so it emits the ELEMENTS and
// the trace, and this reads them — while they are live — into a
// `kind: "scroll-anchor-moved"` report.
export function collectScrollAnchorMoved(f: PressedMovedFault): void {
  const scroller = infoOf(f.scroller);
  const pressed = infoOf(f.pressed);
  const key = scrollAnchorMovedPlace(scroller);
  if (filed.has(key)) return;
  filed.add(key);
  const owned = isScrollOwned(f.scroller);
  const data = {
    scroller,
    pressed,
    peakBy: f.peak.by,
    peakAt: f.peak.at,
    finalBy: f.finalBy,
    devicePixelRatio: f.devicePixelRatio,
    releasedAt: f.releasedAt,
    ended: f.ended,
    framesWatched: f.framesWatched,
    truncated: f.truncated,
    frames: f.frames,
    message: `${pressed.element} moved ${f.peak.by} px, with scroll left to prevent it, in ${scroller.element} ${f.peak.at} ms after it was pressed (${f.finalBy} px where it ended${owned ? "; the scroller is owned" : "; the scroller is not owned"}).`,
  } satisfies ScrollAnchorMovedPayload;
  void report({
    kind: "scroll-anchor-moved",
    source: "client-scroll-anchor-moved",
    message: `Pressed element moved: ${data.message}`,
    url: window.location.href,
    userAgent: navigator.userAgent,
    data,
  });
}
