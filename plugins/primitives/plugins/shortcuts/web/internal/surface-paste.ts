import { useEffect } from "react";
import { useLatestRef } from "@plugins/primitives/plugins/latest-ref/web";
import { useSurfaceTabId } from "@plugins/primitives/plugins/scope/plugins/surface-id/web";
import { getFocusedSurfaceId } from "./focused-surface";
import { regionWinners } from "./region";
import type { ShortcutRegion } from "./types";

/** The paste that reached a surface, and where the user was (`when`'s `place`). */
export interface SurfacePasteEvent {
  event: ClipboardEvent;
  place: Node | null;
}

export interface SurfacePaste {
  /**
   * Whether this paste is the surface's to take: given the paste (its
   * `clipboardData`) and the place it landed. Saying no leaves the paste to
   * the browser.
   */
  when: (event: ClipboardEvent, place: Node | null) => boolean;
  /** Takes the paste; the manager has already `preventDefault`ed it. */
  handler: (paste: SurfacePasteEvent) => void;
  /**
   * The part of the surface the paste goes to, for a surface holding several
   * instances of one component — decided as a shortcut's region is
   * (`ShortcutRegion`): focus, else pointer, else the one alone.
   */
  region: ShortcutRegion;
}

interface Registration {
  surfaceId: string | undefined;
  paste: { current: SurfacePaste };
}

// Page-global registry of paste registrations, as the shortcut registry: each
// carries its own surfaceId, gated at dispatch. Read only at the paste event,
// so it holds no React state.
const registrations = new Set<Registration>();

/**
 * ⌘V on a surface, wherever on it the focus is — not only on the element
 * holding the listener. A paste event starts at the focused element; after a
 * navigation unmounted it, that is the body, which no element-level
 * `onPaste` ever hears. Registered here, a paste is the focused surface's,
 * given to the region holding the focus, else under the pointer (when it
 * claims so), else — only while no element holds the focus — the one region
 * alone on the surface. A text field (input, textarea, contenteditable)
 * keeps its own paste, and an element that handled it (`preventDefault`)
 * owns it.
 */
export function useSurfacePaste(paste: SurfacePaste): void {
  const surfaceId = useSurfaceTabId();
  const latest = useLatestRef(paste);
  useEffect(() => {
    const registration: Registration = { surfaceId, paste: latest };
    registrations.add(registration);
    return () => {
      registrations.delete(registration);
    };
  }, [surfaceId, latest]);
}

/** Whether the paste's target takes the paste itself: a text field. */
function targetTakesPaste(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  return (
    target.isContentEditable ||
    target instanceof HTMLTextAreaElement ||
    target instanceof HTMLInputElement
  );
}

/**
 * Hands one paste event to the registration that owns it (the manager's
 * window `paste` listener). `place` is where the user is (see
 * `ShortcutDescriptor.when`), `pointer` the element under the pointer.
 */
export function dispatchSurfacePaste(
  event: ClipboardEvent,
  place: Node | null,
  pointer: Node | null,
): void {
  if (event.defaultPrevented || targetTakesPaste(event.target)) return;
  const focused = getFocusedSurfaceId();
  const eligible = [...registrations].filter(
    (r) => r.surfaceId === undefined || r.surfaceId === focused,
  );
  const candidates = eligible.map((r) => ({
    r,
    region: r.paste.current.region,
  }));
  // A region alone on its surface takes a paste only while the focus is
  // nowhere (the body: a navigation unmounted the focused element) — never
  // one the user placed elsewhere (a conversation's transcript beside a
  // file listing), unless the pointer is over the region.
  if (
    !focusIsNowhere(place) &&
    !candidates.some((c) => holds(c.region, place, pointer))
  )
    return;
  const owners = regionWinners(candidates, { focus: place, pointer });
  // Two owners left (two instances both under one region): never a guess.
  if (owners.length !== 1) return;
  const { paste } = owners[0]!.r;
  if (!paste.current.when(event, place)) return;
  event.preventDefault();
  paste.current.handler({ event, place });
}

/** No element of the page holds the focus: the body (or nothing). */
function focusIsNowhere(place: Node | null): boolean {
  return (
    place === null ||
    place === document.body ||
    place === document.documentElement
  );
}

/** Whether `region` holds the paste by focus, or by pointer when it claims so. */
function holds(
  region: ShortcutRegion,
  place: Node | null,
  pointer: Node | null,
): boolean {
  const root = region.root.current;
  if (root === null) return false;
  if (place !== null && root.contains(place)) return true;
  return region.pointer && pointer !== null && root.contains(pointer);
}
