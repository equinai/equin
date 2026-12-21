import {
  Core,
  type PluginDefinition,
} from "@plugins/framework/plugins/web-sdk/core";
import { BrowserHoldRelease } from "./browser-hold-release";
import { PressedWatch } from "./pressed-watch";
import { UnownedScrollWatch } from "./unowned-scroll-watch";

export { useStickyScroll } from "./use-sticky-scroll";
export type {
  StickyScrollHandle,
  StickyScrollPersist,
  UseStickyScrollOptions,
} from "./use-sticky-scroll";
export { scrollToBottom, scrollToTop } from "./scroll-to-bottom";
export type { ScrollToBottomOptions } from "./scroll-to-bottom";
export { scrollChildIntoView } from "./scroll-child-into-view";
export { scrollChainBy } from "./scroll-chain-by";
export type {
  ScrollAlign,
  ScrollChildIntoViewOptions,
} from "./scroll-child-into-view";
export { useEdgeAutoScroll } from "./use-edge-auto-scroll";
export type {
  EdgeAutoScroll,
  EdgeScrollSurface,
  UseEdgeAutoScrollOptions,
} from "./use-edge-auto-scroll";
export { OwnerAnchored } from "./owner-anchored";
export type { OwnerAnchoredProps } from "./owner-anchored";
export {
  actOn,
  declareLayoutMotion,
  OwnedScrollRoom,
  PIN_HEAD_ATTR,
  scrollOwnerOf,
  useScrollOwner,
  watchScrollOwner,
} from "./scroll-owner";
export type {
  FollowHandle,
  FollowOptions,
  LayoutMotion,
  LocatedRegion,
  ScrollOwner,
  WindowedRegion,
} from "./scroll-owner";
export { cloneWithScroll } from "./clone-with-scroll";
export type { CloneWithScrollOptions } from "./clone-with-scroll";
export { restoreScrollLeft } from "./restore-scroll-left";
export { unownedScroller, useUnownedScroller } from "./unowned-scroller";
export { glideScroll } from "./glide-scroll";
export type { CubicBezier, GlideScrollOptions } from "./glide-scroll";
export type { KeptInstances } from "./use-scroll-across-reload";
export { KeptScrollContent } from "./kept-scroll-content";
export { SCROLLER_ATTR, scrollerKeep } from "./scroller-marks";
export type { ScrollerKeep } from "./scroller-marks";
export { announceNavigation } from "./announce-navigation";
export { pressedMovedSink } from "./pressed-watch";
export type { PressedMovedFault } from "./internal/pressed-watch";
export type { PressFrame, PressMove } from "./internal/press-trace";
export {
  findScrollParent,
  ScrollParentUnknownError,
} from "./internal/find-scroll-parent";
export type { FindScrollParentOptions } from "./internal/find-scroll-parent";

export default {
  description:
    "The scroll-owning primitive: the one sanctioned home for driving a scroll container. The scroll owner (every vertical <Scroll> renders OwnedScrollRoom unless declared unowned (its unowned prop, a reason from a closed set); a scroller not drawn by <Scroll> calls useScrollOwner or is declared with unownedScroller): one writer per scroller — its position is state (start / end / anchor / offset) that only reader input and declared navigations change, reconciled once per frame after layout against the anchor's wanted top (what the reader pressed does not move), never written past the content's edges (an anchor the content cannot keep moves by what is missing, as the browser's clamp moves it), the browser's scroll anchoring off only while it holds a claim; scrollOwnerOf(el) → reveal / actOn / locate / follow / restore, actOn(el) to hand an element to its scroll parent's owner to keep where it is, declareLayoutMotion(box) for a tween no event announces, and OwnerAnchored for a region whose rows the owner keeps (out of the browser's anchoring). No function takes a delta, a snapshot or an anchor to keep, so a second vertical writer has no spelling. Stick-to-bottom streaming (useStickyScroll: the scroll owner's end mode on an owned <Scroll>; its JumpToBottomButton is the jump-button child, drawn with ui-kit, which this plugin never imports so ui-kit's own scrollers can be owned), container-scoped scrollToBottom / scrollChildIntoView, a scroll glided frame by frame on a given CSS curve so it moves in step with a transition beside it (glideScroll), gesture-agnostic edge auto-scroll (useEdgeAutoScroll), the horizontal offset put back across a swap (restoreScrollLeft), a deep copy that keeps its scroll offsets (cloneWithScroll), an owned scroller's offset kept as view state of its place (OwnedScrollRoom's keep — <Scroll keep>: kept-state's view tier under the ambient KeepScope — the pane instance — and what KeptScrollContent says the place shows, so it is dropped when the place closes; handed to the owner's offset mode whenever the scroller mounts again: a reload, an unloaded tab shown again, a pane returned to), each scroller's keep as DOM marks the dev loss detector reads (scrollerKeep), the shared findScrollParent discovery (throwing while the page's stylesheet has not applied), and — mounted once at Core.Root — the browser's hold on a fragment target released at the reader's first input (BrowserHoldRelease), the pressed-element watch (PressedWatch: a pressed element moving in its scroller with no reader scroll input emitted into pressedMovedSink) and the unowned-scroller watch (UnownedScrollWatch: a vertical scroller that moves while neither owned nor declared is reported once). The checks auto-scroll:unowned-listed and auto-scroll:vertical-scrollers hold every vertical scroller to the owner or a listed declaration.",
  contributions: [
    Core.Root({ component: BrowserHoldRelease, scope: "page" }),
    Core.Root({ component: PressedWatch, scope: "page" }),
    Core.Root({ component: UnownedScrollWatch, scope: "page" }),
  ],
} satisfies PluginDefinition;
