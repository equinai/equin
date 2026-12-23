import type { ScopedStore } from "@plugins/primitives/plugins/scope/plugins/scoped-store/web";
import {
  createPanZoom,
  wheelZoomFactor,
} from "@plugins/primitives/plugins/dom/plugins/gestures/core";
import type { View } from "../../core";
import type { ViewController } from "./view-controller";
import type { ViewState } from "./view-store";

/** Stage pixel under a client point. */
function toStage(stage: HTMLElement, clientX: number, clientY: number) {
  const r = stage.getBoundingClientRect();
  return { x: clientX - r.left, y: clientY - r.top };
}

/**
 * Pointer and wheel input on the stage, turned into controller calls. Which
 * gesture is happening is the shared recogniser's (`primitives/dom/gestures`'
 * createPanZoom); what each does to the view is this viewer's:
 *
 * - a tap (on the image or the backdrop, not zoomed) goes to `onPlainClick` —
 *   the viewer closes, or in the slideshow advances; zoomed, a tap on the
 *   image returns to fit and one on the backdrop is just a miss;
 * - a drag pans (only when zoomed: at fit there is nothing to pan to);
 * - two pointers pinch-zoom around their midpoint;
 * - the wheel zooms around the pointer.
 *
 * Created once per viewer: none of this renders anything, and it runs on
 * every pointer move. The stage it reads is the one the last press went down
 * on (pointerDown hands it over).
 */
export function createStageGestures(
  ctl: ViewController,
  store: ScopedStore<ViewState>,
  onPlainClick: () => void,
) {
  let stage: HTMLElement | null = null;
  let image: Element | null = null;
  /** The view when the pan began, which every pan step is relative to. */
  let panFrom: View | null = null;
  /** The zoom when the pinch began, which the pinch's ratio scales. */
  let pinchFrom = 1;

  const interactive = () => store.getState().phase === "open";

  const recogniser = createPanZoom({
    onTap({ target }) {
      ctl.setDragging(false);
      const onImage =
        image !== null && target instanceof Node && image.contains(target);
      if (!ctl.isZoomed()) onPlainClick();
      else if (onImage) ctl.toFit(true);
    },
    onPanStart() {
      panFrom = store.getState().view;
      if (ctl.isZoomed()) ctl.setDragging(true);
    },
    onPan(dx, dy) {
      if (panFrom && ctl.isZoomed()) ctl.pan(panFrom, dx, dy);
    },
    onPanEnd() {
      panFrom = null;
      ctl.setDragging(false);
    },
    onPinchStart() {
      panFrom = null;
      pinchFrom = store.getState().view.scale;
    },
    onPinch(ratio, mid) {
      if (!stage) return;
      const at = toStage(stage, mid.x, mid.y);
      ctl.zoomTo(pinchFrom * ratio, at.x, at.y, false);
    },
    onPinchEnd() {
      ctl.setDragging(false);
    },
  });

  return {
    pointerDown(e: PointerEvent, el: HTMLElement, img: Element | null) {
      if (e.button !== 0 || !interactive()) return;
      el.setPointerCapture(e.pointerId);
      stage = el;
      image = img;
      recogniser.down(e);
    },

    pointerMove(e: PointerEvent) {
      recogniser.move(e);
    },

    pointerUp(e: PointerEvent) {
      recogniser.up(e);
    },

    pointerCancel(e: PointerEvent) {
      recogniser.cancel(e);
    },

    /** Registered non-passive by the caller, so this may `preventDefault` —
     *  otherwise the wheel would scroll (or, pinched, zoom) the page below. */
    wheel(e: WheelEvent, el: HTMLElement) {
      e.preventDefault();
      if (!interactive()) return;
      const at = toStage(el, e.clientX, e.clientY);
      ctl.zoomBy(wheelZoomFactor(e), at.x, at.y);
    },
  };
}

export type StageGestures = ReturnType<typeof createStageGestures>;
