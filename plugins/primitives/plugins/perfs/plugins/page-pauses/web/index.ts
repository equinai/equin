import {
  Core,
  type PluginDefinition,
} from "@plugins/framework/plugins/web-sdk/core";
import { PageBeat } from "./components/page-beat";

export type { PagePauses } from "./internal/pauses";
export {
  pausesDuring,
  SILENCE_MIN_MS,
  STALL_MIN_MS,
  stallsKnownThrough,
} from "./internal/pauses";

export default {
  description:
    "Was this page paused during a span of wall-clock time? pausesDuring(start, end): how long it was hidden or frozen inside it (visibilitychange, Page Lifecycle freeze), and how long its main thread was stalled outside that (long animation frames ≥ 1 s, the bar main-thread-stall files its own slow-op at, or ≥ 5 s in which its thread ran nothing, as when the browser suspends a page without telling it) — the one record every client latency consumer reads instead of tracking visibility itself; stallsKnownThrough(end) resolves once that record holds every long frame that ended by `end` (an entry reaches the page late, after its frame), which is when a span ending there may be judged.",
  contributions: [Core.Root({ component: PageBeat, scope: "page" })],
} satisfies PluginDefinition;
