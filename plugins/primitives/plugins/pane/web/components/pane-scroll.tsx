import { Scroll, type ScrollProps } from "@plugins/primitives/plugins/css/plugins/scroll/web";
import { cn } from "@plugins/primitives/plugins/css/plugins/ui-kit/web";
import { KeptScrollContent } from "@plugins/primitives/plugins/dom/plugins/auto-scroll/web";
import { usePaneContentKey } from "../pane";

/**
 * `PaneScroll` props mirror `Scroll` minus the two axes the pane body fixes:
 * `axis` (always `"y"`) and `fill` (always on, so the viewport claims the pane's
 * leftover height and the overflow engages), and `keep` (the pane body is kept
 * under its own name). Everything else — `hideScrollbar`, `isolate`, `as`,
 * `ref`, `className`, `children` — forwards straight through.
 */
export type PaneScrollProps = Omit<ScrollProps, "axis" | "fill" | "keep">;

/**
 * The pane-body vertical scroll viewport of a body that is not a surface
 * part — a dead-thin `<Scroll axis="y" fill h-full>`: `PaneChrome`'s two
 * header exceptions (the floating header, the card header) and a pane with no
 * chrome that opens its own scroll (Mail's threads list). A pane that states
 * `layout` never writes it: its one scroll is the part's, kept under the same
 * name. Every header inside it is a `<Sticky>`.
 *
 * It names what the pane instance shows (auto-scroll's `KeptScrollContent`:
 * the pane, its address and views) and keeps its own offset under it, as view
 * state of the instance's place (`KeepScope`) — so a reloaded page, or a pane
 * returned to, opens where the reader left it. A body that scrolls in a box
 * of its own instead (a file preview, a code listing) keeps that box by
 * naming it: `<Scroll keep="…">` under the same content.
 *
 * It forwards `ref` (consumers may need the scroll-container element), `as`,
 * `hideScrollbar`, `isolate`, and composes `className` last.
 */
export function PaneScroll({ className, ...rest }: PaneScrollProps) {
  return (
    <KeptScrollContent content={usePaneContentKey()}>
      <Scroll
        axis="y"
        fill
        keep="pane"
        className={cn("h-full", className)}
        {...rest}
      />
    </KeptScrollContent>
  );
}
