import { useEffect, useState } from "react";
import type { FocusEvent } from "react";
import { cn } from "@plugins/primitives/plugins/css/plugins/ui-kit/web";
import { watchMutations } from "@plugins/primitives/plugins/dom/plugins/after-layout/web";
import { shownOnTouch } from "./group-reveal";

/**
 * Hover/focus reveal state for trailing affordances (per-row action buttons, a
 * group's remove control, …).
 *
 * The defect this exists to kill: a reveal written as bare
 * `opacity-0 group-hover:opacity-100` leaves the hidden control **invisible yet
 * fully clickable** — an `opacity-0` element keeps `pointer-events`, so the
 * blank strip beside the visible content becomes a live hit-target and a click
 * there silently fires an unseen Remove/Group action. `hoverRevealClass()` owns
 * the `opacity ⇄ pointer-events` coupling so the half-correct state can't be
 * expressed: hidden is always BOTH `opacity-0` AND `pointer-events-none`.
 *
 * Co-located use: spread `groupProps` onto the element whose hover/focus should
 * reveal (the row), and feed `revealed` to `hoverRevealClass()` on the target
 * (the actions). The focus half is **keyboard-only** — see `onFocus` below.
 * Each call owns independent local state, so nested reveal groups (a group's own
 * action sitting around a list of per-row actions) scope by construction — no
 * shared Tailwind `group/<name>` to cross-fire across nesting.
 */
export function useHoverReveal(): {
  revealed: boolean;
  groupProps: {
    onPointerEnter: () => void;
    onPointerLeave: () => void;
    onFocus: (e: FocusEvent) => void;
    onBlur: (e: FocusEvent) => void;
  };
} {
  const [revealed, setRevealed] = useState(false);
  // The group while keyboard focus is inside it. A focused control that is
  // removed (Enter on a tab's own ×) leaves without an `onBlur`: React mutes
  // its events while it commits. So while focus is inside, a removal that took
  // it away ends the reveal, unless the pointer still holds it.
  const [focusedGroup, setFocusedGroup] = useState<Element | null>(null);
  useEffect(() => {
    if (!focusedGroup) return;
    return watchMutations(
      focusedGroup,
      { childList: true, subtree: true },
      () => {
        if (focusedGroup.contains(document.activeElement)) return;
        const hovered = focusedGroup.matches(":hover");
        return () => {
          setFocusedGroup(null);
          if (!hovered) setRevealed(false);
        };
      },
    );
  }, [focusedGroup]);
  return {
    revealed,
    groupProps: {
      onPointerEnter: () => setRevealed(true),
      onPointerLeave: () => setRevealed(false),
      // Keyboard focus only, for the reason the row-actions cluster keys on
      // `:focus-visible`: React's `onFocus` bubbles, so this fires for ANY
      // descendant, and a plain click inside the container would otherwise pin
      // the affordance open once the pointer left.
      onFocus: (e: FocusEvent) => {
        if (!(e.target as Element).matches(":focus-visible")) return;
        setRevealed(true);
        setFocusedGroup(e.currentTarget);
      },
      onBlur: (e: FocusEvent) => {
        // Keep revealed while focus moves between controls inside the group.
        if (e.currentTarget.contains(e.relatedTarget as Node | null)) return;
        setRevealed(false);
        setFocusedGroup(null);
      },
    },
  };
}

/**
 * The canonical class for a hover-reveal target. Owns the opacity↔pointer-events
 * coupling so a hidden control is never left as a live click-target. `select-none`
 * is unconditional: a revealed affordance is chrome, never selectable content, so
 * it stays out of any text-selection range (Ctrl+A or drag) over the row. Pass
 * `alwaysVisible` to opt a target out of hiding (e.g. a pinned row action).
 * On touch the target is shown at rest (`shownOnTouch`): nothing hovers there.
 */
export function hoverRevealClass(
  revealed: boolean,
  opts?: { alwaysVisible?: boolean },
): string {
  return cn(
    "transition-opacity select-none",
    revealed || opts?.alwaysVisible
      ? "opacity-100"
      : cn("pointer-events-none opacity-0", shownOnTouch),
  );
}
