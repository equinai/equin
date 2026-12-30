import * as React from "react";
import type { Popover as PopoverPrimitive } from "@base-ui/react/popover";

import { generatesBox } from "@plugins/primitives/plugins/dom/plugins/box-presence/web";
import { useLatestRef } from "@plugins/primitives/plugins/latest-ref/web";
import { attachRef } from "@plugins/primitives/plugins/css/plugins/ui-kit/web/components/ui/deferred-trigger";
import {
  popoverAnchorLostSink,
  useSteadyAnchor,
  type PopoverAnchorLostFault,
} from "@plugins/primitives/plugins/css/plugins/ui-kit/web/components/steady-anchor";

/**
 * What every ui-kit popup (popover, menu, submenu, listbox, tooltip) is placed
 * against. They share one positioner upstream, which measures the trigger again
 * whenever it moves, resizes or vanishes — also while the popup plays its exit,
 * and an element without a box measures as an empty rect at the viewport's
 * origin. So a menu picked from a `⋯` panel, which hides the menu's trigger in
 * the same commit, was drawn in the screen's corner for a frame.
 *
 * Each root provides a `PopupAnchorHost`, its trigger reports itself with
 * `usePopupTriggerRef`, and its content positions with `usePopupAnchor`: see
 * `steadyAnchor` for the two rules (a closing popup never moves; an open one
 * never follows an anchor that lost its box).
 */
interface PopupAnchorHost {
  trigger: Element | null;
  setTrigger: (el: Element | null) => void;
  /** Whether the popup is open NOW — false from the start of its exit. */
  isOpen: () => boolean;
  onLost: (fault: PopoverAnchorLostFault) => void;
}

/** One context per kind of popup: a trigger may sit inside another kind's root
 *  (a menu's trigger inside a tooltip's), and must report to its own. */
export type PopupAnchorContext = React.Context<PopupAnchorHost | null>;

export function createPopupAnchorContext(): PopupAnchorContext {
  return React.createContext<PopupAnchorHost | null>(null);
}

const alwaysOpen = (): boolean => true;
const fileAnchorLost = (fault: PopoverAnchorLostFault): void => {
  popoverAnchorLostSink.emit(fault);
};
const ignoreTrigger = (): void => {};

/**
 * The root's half. The anchor-lost rule: an open popup whose anchor is HIDDEN —
 * still in the document, drawn as nothing (`display: none` on it or an
 * ancestor) — closes. Whatever hid it took the button away from the user: a
 * parent popover or dialog closing over the button that opened this one (the
 * app launcher's grid hiding its DataView's View options), its tab going to the
 * background, a bar folding away. The panel must not float on for a button that
 * is no longer there. Re-checked a microtask later (the measurement runs inside
 * Floating UI's layout pass), so a box that comes straight back closes nothing.
 *
 * A held popup (`isHeld`) cannot close, and an anchor that LEFT the document
 * may be a trigger being remounted, its replacement on its way: both stay where
 * the steady anchor keeps them and are filed — the bug of whoever hid or
 * removed the anchor.
 */
export function usePopupAnchorHost({
  open,
  actionsRef,
  isHeld,
}: {
  open: boolean;
  actionsRef: { readonly current: { close(): void } | null };
  isHeld?: () => boolean;
}): PopupAnchorHost {
  const [trigger, setTrigger] = React.useState<Element | null>(null);
  const openRef = useLatestRef(open);
  const heldRef = useLatestRef(isHeld);
  const isOpen = React.useCallback(() => openRef.current, [openRef]);
  const onLost = React.useCallback(
    (fault: PopoverAnchorLostFault) => {
      if (fault.cause !== "no-box" || heldRef.current?.()) {
        fileAnchorLost(fault);
        return;
      }
      queueMicrotask(() => {
        const { anchor } = fault;
        if (openRef.current && anchor.isConnected && !generatesBox(anchor))
          actionsRef.current?.close();
      });
    },
    [actionsRef, openRef, heldRef],
  );
  return React.useMemo(
    () => ({ trigger, setTrigger, isOpen, onLost }),
    [trigger, isOpen, onLost],
  );
}

/** The trigger's half: the ref to hand base-ui, which also feeds the caller's. */
export function usePopupTriggerRef<E extends Element>(
  context: PopupAnchorContext,
  ref: React.Ref<E> | undefined,
): React.RefCallback<E> {
  const setTrigger = React.useContext(context)?.setTrigger ?? ignoreTrigger;
  return React.useCallback(
    (el: E | null) => {
      // Returning a cleanup, React 19 never calls this with null.
      if (!el) return;
      // Never withdrawn on unmount: a popup still drawn holds the place it
      // measured there, where no trigger at all would hand the anchor back to
      // base-ui, which measures the detached element.
      setTrigger(el);
      return attachRef(ref, el);
    },
    [ref, setTrigger],
  );
}

/** The content's half: the `anchor` its positioner takes, beside the `ref` given here. */
export function usePopupAnchor(
  context: PopupAnchorContext,
  positionerRef: React.RefObject<Element | null>,
  anchor?: PopoverPrimitive.Positioner.Props["anchor"],
): PopoverPrimitive.Positioner.Props["anchor"] {
  const host = React.useContext(context);
  return useSteadyAnchor(
    anchor,
    host?.trigger ?? null,
    positionerRef,
    host?.isOpen ?? alwaysOpen,
    host?.onLost ?? fileAnchorLost,
  );
}
