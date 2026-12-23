import { useCallback, useState } from "react";
import type { RefCallback } from "react";
import { useLongPressOpen } from "./use-long-press-open";

/** What takes the focus around a trigger that cannot take it itself. */
const CONTROL = "[tabindex], a[href], button";

/**
 * Opens a ui-kit `Tooltip` when the CONTROL its trigger sits in takes the
 * keyboard focus. A mark inside a table row is no stop of its own — the row is
 * — so a tooltip on the mark would otherwise be out of the keyboard's reach.
 * Focus from a click opens nothing (`:focus-visible`), nor does focus landing
 * on something else inside the control.
 *
 * On top of what `useLongPressOpen` does (hover, touch, the dismissals; Esc
 * closes it until the control is focused again). Spread `root` on the
 * `Tooltip` and `trigger` on its `TooltipTrigger`. `enabled: false` leaves the
 * keyboard to another tooltip of the same control.
 */
export function useControlFocusOpen({ enabled }: { enabled: boolean }) {
  const press = useLongPressOpen();
  const [focused, setFocused] = useState(false);
  const ref = useCallback<RefCallback<HTMLElement>>(
    (el) => {
      const control = enabled ? el?.parentElement?.closest(CONTROL) : null;
      if (!control) return;
      const onFocusIn = (e: Event) =>
        setFocused(e.target === control && control.matches(":focus-visible"));
      const onFocusOut = () => setFocused(false);
      control.addEventListener("focusin", onFocusIn);
      control.addEventListener("focusout", onFocusOut);
      return () => {
        control.removeEventListener("focusin", onFocusIn);
        control.removeEventListener("focusout", onFocusOut);
      };
    },
    [enabled],
  );
  return {
    root: {
      open: press.root.open || focused,
      onOpenChange: (next: boolean, { reason }: { reason: string }) => {
        press.root.onOpenChange(next);
        // The pointer leaving the mark says nothing about the focus.
        if (!next && reason !== "trigger-hover") setFocused(false);
      },
    },
    trigger: { ...press.trigger, ref },
  };
}
