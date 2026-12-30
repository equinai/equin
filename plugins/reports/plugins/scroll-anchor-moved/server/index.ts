import type { ServerPluginDefinition } from "@plugins/framework/plugins/server-core/core";
import { ReportKind } from "@plugins/reports/server";
import {
  ScrollAnchorMovedPayloadSchema,
  scrollAnchorMovedFingerprint,
} from "../core";
import {
  renderScrollAnchorMovedTask,
  SCROLL_ANCHOR_MOVED_NOTIF_COOLDOWN_MS,
} from "./internal/scroll-anchor-moved-task";

export default {
  description:
    "Scroll-anchor-moved report kind: validates auto-scroll's pressed-element faults (the element the reader pressed in a scroller moved, with no scroll input from them, before the motion the press started settled), fingerprints by the scroller's owner alone (one report per scroller, whatever was pressed in it), and renders a task with the per-frame trace (the element's top, scrollTop, scrollHeight, clientHeight, the drawn height, the inline overflow-anchor). Re-arms every 6h.",
  contributions: [
    ReportKind({
      kind: "scroll-anchor-moved",
      schema: ScrollAnchorMovedPayloadSchema,
      fingerprint: scrollAnchorMovedFingerprint,
      meta: {
        tag: "[scroll-anchor-moved]",
        notif: "What you pressed moved without you scrolling",
        // `warning`: the page stays usable; the reader lost their place.
        variant: "warning",
        category: "error",
        notifCooldownMs: SCROLL_ANCHOR_MOVED_NOTIF_COOLDOWN_MS,
      },
      renderTask: renderScrollAnchorMovedTask,
    }),
  ],
} satisfies ServerPluginDefinition;
