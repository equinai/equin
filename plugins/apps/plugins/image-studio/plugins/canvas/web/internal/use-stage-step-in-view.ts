import { useRef, type RefObject } from "react";
import { useResizeObserver } from "@plugins/primitives/plugins/dom/plugins/element-size/web";
import { revealElement } from "@plugins/primitives/plugins/dom/plugins/scroll-reveal/web";

/**
 * Whether the strip still stands where the hook left it. A strip that got wider
 * is moved by the browser itself, which lowers an offset past the new end: that
 * is no one's scroll. Within a pixel: the end is read rounded, the offset not.
 */
function standsAt(box: HTMLElement, left: number): boolean {
  const end = Math.max(0, box.scrollWidth - box.clientWidth);
  return Math.abs(box.scrollLeft - Math.min(left, end)) <= 1;
}

/**
 * Keeps the step on stage visible in the history strip: centred when the strip
 * mounts (the canvas opened, or mounted anew for a request it had to load),
 * then moved by as little as it takes when another step takes the stage. The
 * steps widen as their thumbnails load, each on its own, so the strip is placed
 * again on each resize — only while no one else moved it: once the user
 * scrolled it, or focused another of its steps, nothing moves it until another
 * step takes the stage.
 */
export function useStageStepInView(
  strip: RefObject<HTMLElement | null>,
  stageStep: RefObject<HTMLElement | null>,
  stageId: string,
): void {
  const placed = useRef<{
    stageId: string;
    inline: "center" | "nearest";
    left: number;
  } | null>(null);
  useResizeObserver(
    () =>
      strip.current === null
        ? null
        : [strip.current, ...strip.current.children],
    () => {
      const box = strip.current;
      const last = placed.current;
      if (box === null) return;
      const held = last !== null && last.stageId === stageId;
      if (held && !standsAt(box, last.left)) return;
      const focused = document.activeElement;
      if (
        held &&
        box.contains(focused) &&
        stageStep.current?.contains(focused) !== true
      )
        return;
      const inline = held ? last.inline : last === null ? "center" : "nearest";
      return () => {
        revealElement(stageStep.current, { inline, scope: "nearest" });
        placed.current = { stageId, inline, left: box.scrollLeft };
      };
    },
    { deps: [stageId] },
  );
}
