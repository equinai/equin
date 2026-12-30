import * as React from "react";
import { FocusBoundary } from "@plugins/primitives/plugins/dom/plugins/focus-group/plugins/boundary/web";
import { MenuSurfaceProvider } from "@plugins/primitives/plugins/css/plugins/ui-kit/web/theme/menu-surface";
import { Popover as PopoverPrimitive } from "@base-ui/react/popover";

import { usePortalForwardedAttrs } from "@plugins/primitives/plugins/css/plugins/ui-kit/web/components/portal-forward";
import { usePopupOpenMirror } from "@plugins/primitives/plugins/css/plugins/ui-kit/web/components/popup-open-mirror";
import { useFrameFocusDismiss } from "@plugins/primitives/plugins/css/plugins/ui-kit/web/components/frame-focus-dismiss";
import { useHoldDragDismiss } from "@plugins/primitives/plugins/css/plugins/ui-kit/web/components/hold-drag-dismiss";
import { OverlayPanel } from "@plugins/primitives/plugins/css/plugins/ui-kit/web/components/overlay-panel";
import {
  POPOVER_LAYOUT_SURFACE,
  type PopoverWidth,
  type PopoverBody,
  type PopoverMaxHeight,
} from "@plugins/primitives/plugins/css/plugins/ui-kit/web/theme/popover-width";
import { usePortalContainer } from "@plugins/primitives/plugins/overlay/plugins/portal-host/web";
import { usePopupAnchorAtRest } from "@plugins/primitives/plugins/overlay/plugins/popup-open/web";
import {
  createPopupAnchorContext,
  usePopupAnchor,
  usePopupAnchorHost,
  usePopupTriggerRef,
} from "@plugins/primitives/plugins/css/plugins/ui-kit/web/components/popup-anchor";
import { useTransient } from "@plugins/primitives/plugins/kept-state/web";
import { cn } from "@plugins/primitives/plugins/css/plugins/ui-kit/web/lib/utils";
import {
  SHEET_POSITIONER,
  SHEET_SCRIM,
  SheetHostProvider,
  closeVia,
  useSheetForm,
  type PhoneForm,
} from "@plugins/primitives/plugins/css/plugins/ui-kit/web/components/sheet-form";

/**
 * Whether this popover has ever been open. Once it has, its content stays
 * mounted (hidden) across closes — see `PopoverContent`'s `resetOnClose`.
 */
const PopoverEverOpenedContext = React.createContext(false);

/**
 * Registers a hold on the enclosing popover, returning its release: while any
 * hold is registered, a request to close (an outside press, a focus moving out)
 * is refused. `null` outside a popover.
 */
const PopoverHoldContext = React.createContext<(() => () => void) | null>(null);

/** What the popover is placed against — see `popup-anchor.tsx`. */
const PopoverAnchorContext = createPopupAnchorContext();

/**
 * Keep the enclosing popover open while `active` — for content that hands the
 * pointer to the rest of the page for a while (an element picker inside the
 * popover, whose pass-through clicks land outside it) and must still be there
 * afterwards. A no-op outside a popover. The popover still closes when its
 * owner closes it (a controlled `open` set to false).
 */
function useHoldPopoverOpen(active: boolean): void {
  const hold = React.useContext(PopoverHoldContext);
  React.useEffect(() => {
    if (!active || !hold) return;
    return hold();
  }, [active, hold]);
}

function Popover({
  open,
  defaultOpen,
  onOpenChange,
  ...props
}: Omit<PopoverPrimitive.Root.Props, "actionsRef">) {
  // See `usePopupOpenMirror`: the enclosing PopupOpenScope reads this instead of
  // a CSS selector over base-ui's own open-state attribute.
  const { onOpenChange: handleOpenChange, isOpen } = usePopupOpenMirror({
    open,
    defaultOpen,
    onOpenChange,
  });
  // Requested is not yet drawn: opened from a region still moving into place
  // (a floating bar morphing open), the popup waits until it is at rest, so it
  // is laid out against where its trigger ends up — never against a trigger
  // sliding under it, which Floating UI would only catch up with a second
  // later. Once drawn it stays drawn for this open. The request is still
  // reported to the enclosing scope at once (the mirror above): that is what
  // opens the bar. See `popup-open`'s `PopupAnchorRest`.
  const anchorAtRest = usePopupAnchorAtRest();
  const [drawn, setDrawn] = React.useState(isOpen && anchorAtRest);
  if (!isOpen && drawn) setDrawn(false);
  if (isOpen && anchorAtRest && !drawn) setDrawn(true);
  // A click inside an iframe never reaches base-ui's outside-press listener.
  const actionsRef = useFrameFocusDismiss<PopoverPrimitive.Root.Actions>(drawn);
  // A long-press menu gives way when its hold becomes a drag — held from the
  // request on, not from the draw (which may wait for its anchor to rest).
  useHoldDragDismiss(isOpen, () => closeVia(actionsRef));
  // Latched on first open (the render-phase "adjust state on prop change"
  // pattern): a popover never opened mounts nothing, one opened once keeps its
  // content — so whatever the user typed in it survives closing it.
  // Transient: a remount mounts the content again on its next open, and what
  // the content holds is judged (kept or not) where it lives.
  const [everOpened, setEverOpened] = useTransient(
    "mount-on-first-open latch: a remount mounts the content on its next open",
    drawn,
  );
  if (drawn && !everOpened) setEverOpened(true);
  // See `useHoldPopoverOpen`: a refused close is cancelled before the mirror or
  // the caller hears of it, so neither ever sees the popover as closed.
  const holds = React.useRef(0);
  const hold = React.useCallback(() => {
    holds.current += 1;
    return () => {
      holds.current -= 1;
    };
  }, []);
  const guardedOpenChange: NonNullable<
    PopoverPrimitive.Root.Props["onOpenChange"]
  > = (next, details) => {
    if (!next && holds.current > 0) {
      details.cancel();
      return;
    }
    handleOpenChange(next, details);
  };
  // A held popover (`useHoldPopoverOpen`) cannot close when its anchor is lost.
  const anchorHost = usePopupAnchorHost({
    open: drawn,
    actionsRef,
    isHeld: () => holds.current > 0,
  });
  // What a sheet-form content's grabber closes (see `sheet-form.tsx`).
  const sheetHost = React.useMemo(
    () => ({ open: drawn, close: () => closeVia(actionsRef) }),
    [drawn, actionsRef],
  );
  // Outside the Root: its children may be a payload render function.
  return (
    <SheetHostProvider value={sheetHost}>
    <PopoverEverOpenedContext.Provider value={everOpened}>
        <PopoverAnchorContext.Provider value={anchorHost}>
      <PopoverHoldContext.Provider value={hold}>
        {/* Always controlled by `drawn`: the mirror holds the requested
            state (`defaultOpen` included), so base-ui never keeps its own. */}
        <PopoverPrimitive.Root
          open={drawn}
          onOpenChange={guardedOpenChange}
          actionsRef={actionsRef}
          {...props}
        />
      </PopoverHoldContext.Provider>
        </PopoverAnchorContext.Provider>
    </PopoverEverOpenedContext.Provider>
    </SheetHostProvider>
  );
}

function PopoverTrigger({ ref, ...props }: PopoverPrimitive.Trigger.Props) {
  const triggerRef = usePopupTriggerRef(
    PopoverAnchorContext,
    ref,
    props.render,
  );
  return (
    <PopoverPrimitive.Trigger
      data-slot="popover-trigger"
      {...props}
      ref={triggerRef}
    />
  );
}

function PopoverContent({
  align = "start",
  alignOffset = 0,
  side = "bottom",
  sideOffset = 4,
  anchor,
  collisionAvoidance,
  width = "content",
  layout = "flow",
  maxHeight = "viewport",
  header,
  footer,
  scroll,
  resetOnClose = false,
  phone = "sheet",
  className,
  children,
  ...props
}: Omit<PopoverPrimitive.Popup.Props, "render" | "className"> &
  Pick<
    PopoverPrimitive.Positioner.Props,
    | "align"
    | "alignOffset"
    | "side"
    | "sideOffset"
    | "anchor"
    | "collisionAvoidance"
  > & {
    /**
     * Plain override class landing LAST on the panel. Narrower than base-ui's
     * `className`, which also accepts a `(state) => string` form: the panel is
     * composed by `OverlayPanel`, which has no access to the popup's state, and
     * the state-driven variants are already expressed as `data-*` selectors in
     * the panel's own class bundle.
     */
    className?: string;
    /** Closed width role; default size-to-content. */
    width?: PopoverWidth;
    /**
     * Max-height COMFORT CAP on top of the unconditional viewport fit; default
     * `viewport` (fit the space Floating UI measured, and nothing tighter).
     */
    maxHeight?: PopoverMaxHeight;
    /** Optional sticky header strip above the content (see `OverlayPanel`). */
    header?: React.ReactNode;
    /** Optional sticky footer strip under the content (see `OverlayPanel`). */
    footer?: React.ReactNode;
    /**
     * `"content"`: the content is a surface part that brings its own inset,
     * strips and scroller (see `OverlayPanel`'s `scroll`). For a host that
     * draws the part (`InlinePopover layout`), never feature code.
     */
    scroll?: "content";
    /**
     * Unmount the content on close, so every open starts from fresh state.
     *
     * Default `false`: once opened, the content stays mounted (hidden) while
     * closed, so a draft typed into it — a launch prompt, a filter value, a
     * half-written link — is never lost to dismissing the popover. Opt in only
     * where fresh state is the point: content that seeds its state once from a
     * value that may change while closed, or that runs live work (streams,
     * subscriptions) that must stop while hidden. A draft that must also
     * survive the HOST unmounting (reload, navigation) belongs in
     * `kept-state`, not here.
     */
    resetOnClose?: boolean;
    /**
     * Its form on a phone: a bottom sheet (default), or `anchored` beside
     * its anchor for a panel that must stay attached to a field that keeps
     * the focus (see `PhoneForm`).
     */
    phone?: PhoneForm;
  } & PopoverBody) {
  // Portaled content escapes the originating window's DOM subtree to
  // document.body, so it no longer matches that window's [data-theme-scope]
  // block. Re-stamp the scope here (flowing through React context, which
  // crosses portals) so the popup adopts the launching window's scoped theme
  // instead of the global :root chrome theme. Undefined → no attribute → default.
  const forwarded = usePortalForwardedAttrs();
  // Inside a PortalHost (a fullscreen region), draw there: under `body` the
  // popup would be invisible.
  const container = usePortalContainer();
  const everOpened = React.useContext(PopoverEverOpenedContext);
  const positionerRef = React.useRef<HTMLDivElement>(null);
  const steadyAnchor = usePopupAnchor(
    PopoverAnchorContext,
    positionerRef,
    anchor,
  );
  const sheet = useSheetForm(phone);
  return (
    <MenuSurfaceProvider value={true}>
      <PopoverPrimitive.Portal
        container={container}
        keepMounted={everOpened && !resetOnClose}
      >
        <FocusBoundary>
          {sheet && (
            <PopoverPrimitive.Backdrop {...forwarded} className={SHEET_SCRIM} />
          )}
          <PopoverPrimitive.Positioner
            ref={positionerRef}
            {...forwarded}
            className={cn(
              "isolate z-popover outline-none",
              sheet && SHEET_POSITIONER,
            )}
            align={align}
            alignOffset={alignOffset}
            side={side}
            sideOffset={sideOffset}
            anchor={steadyAnchor}
            // Never fall back to the perpendicular axis. base-ui's default
            // (`fallbackAxisSide: "end"`) re-flips a panel clamped to its
            // `--available-height` whenever its content grows (a row expanding),
            // and a bottom popover under a top-bar trigger then jumps beside the
            // trigger at full viewport height. The panel always fits and scrolls
            // (`OverlayPanel`), so it keeps its side and scrolls instead.
            collisionAvoidance={{
              fallbackAxisSide: "none",
              ...collisionAvoidance,
            }}
          >
            {/* The popup IS the shared panel: base-ui owns the state machine, and
            `render` hands it `OverlayPanel` as the element to clone its merged
            props onto (`{...props}` stays BEFORE `render`, and `render` is
            `Omit`ed from the public prop type, so a caller can never replace the
            panel). Chrome, geometry, viewport fit and the content-context resets
            all live in one place — see `overlay-panel.tsx`. */}
          <PopoverPrimitive.Popup
            data-slot="popover-content"
            {...props}
            render={
              <OverlayPanel
                width={width}
                maxHeight={maxHeight}
                header={header}
                footer={footer}
                  // On a part by what the content is (`layout`).
                  surface={POPOVER_LAYOUT_SURFACE[layout]}
                {...(scroll ? { scroll } : {})}
                {...(sheet ? { sheet: "popup" as const } : {})}
                className={className}
              >
                {children}
              </OverlayPanel>
            }
          />
        </PopoverPrimitive.Positioner>
        </FocusBoundary>
      </PopoverPrimitive.Portal>
    </MenuSurfaceProvider>
  );
}

export { Popover, PopoverTrigger, PopoverContent, useHoldPopoverOpen };
