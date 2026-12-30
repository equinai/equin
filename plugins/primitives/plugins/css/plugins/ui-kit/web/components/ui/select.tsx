import * as React from "react";
import { FocusBoundary } from "@plugins/primitives/plugins/dom/plugins/focus-group/plugins/boundary/web";
import { MenuSurfaceProvider } from "@plugins/primitives/plugins/css/plugins/ui-kit/web/theme/menu-surface";
import { Select as SelectPrimitive } from "@base-ui/react/select";

import {
  MENU_LABEL,
  MENU_ROW,
  MENU_SEPARATOR,
} from "@plugins/primitives/plugins/css/plugins/ui-kit/web/theme/menu-row";
import { cn } from "@plugins/primitives/plugins/css/plugins/ui-kit/web/lib/utils";
import { useUnownedScroller } from "@plugins/primitives/plugins/dom/plugins/auto-scroll/web";
import { usePortalForwardedAttrs } from "@plugins/primitives/plugins/css/plugins/ui-kit/web/components/portal-forward";
import {
  createPopupAnchorContext,
  usePopupAnchor,
  usePopupAnchorHost,
  usePopupTriggerRef,
} from "@plugins/primitives/plugins/css/plugins/ui-kit/web/components/popup-anchor";
import { usePopupOpenMirror } from "@plugins/primitives/plugins/css/plugins/ui-kit/web/components/popup-open-mirror";
import { OverlayPanel } from "@plugins/primitives/plugins/css/plugins/ui-kit/web/components/overlay-panel";
import {
  SHEET_POSITIONER,
  SHEET_SCRIM,
  SheetHostProvider,
  closeVia,
  useSheetForm,
  type PhoneForm,
} from "@plugins/primitives/plugins/css/plugins/ui-kit/web/components/sheet-form";
import type {
  PopoverWidth,
  PopoverMaxHeight,
} from "@plugins/primitives/plugins/css/plugins/ui-kit/web/theme/popover-width";
import {
  fieldSizeClassFor,
  useControlSize,
  type DensityControlled,
} from "@plugins/primitives/plugins/css/plugins/ui-kit/web/theme/control-size";
import { usePortalContainer } from "@plugins/primitives/plugins/overlay/plugins/portal-host/web";
import { symbol } from "@plugins/ui/plugins/icons/core";
import { Icon } from "@plugins/ui/plugins/icons/web";

const keyboardArrowDownIcon = symbol("keyboard-arrow-down");
const checkIcon = symbol("check");
const keyboardArrowUpIcon = symbol("keyboard-arrow-up");

/** What a listbox is placed against — see `popup-anchor.tsx`. */
const SelectAnchorContext = createPopupAnchorContext();

// Kept generic over base-ui's own `<Value, Multiple>` params: this was a bare
// `const Select = SelectPrimitive.Root` alias, and a non-generic wrapper would
// silently erase value inference for every consumer selecting object values.
function Select<Value, Multiple extends boolean | undefined = false>({
  open,
  defaultOpen,
  onOpenChange,
  ...props
}: Omit<SelectPrimitive.Root.Props<Value, Multiple>, "actionsRef">) {
  // See `usePopupOpenMirror`: the enclosing PopupOpenScope reads this instead of
  // a CSS selector over base-ui's own open-state attribute.
  const { onOpenChange: handleOpenChange, isOpen } = usePopupOpenMirror({
    open,
    defaultOpen,
    onOpenChange,
  });
  // What a sheet-form content's grabber closes (see `sheet-form.tsx`).
  const actionsRef = React.useRef<SelectPrimitive.Root.Actions | null>(null);
  const sheetHost = React.useMemo(
    () => ({ open: isOpen, close: () => closeVia(actionsRef) }),
    [isOpen],
  );
  const anchorHost = usePopupAnchorHost({ open: isOpen, actionsRef });
  return (
    <SheetHostProvider value={sheetHost}>
      <SelectAnchorContext.Provider value={anchorHost}>
      <SelectPrimitive.Root<Value, Multiple>
        open={open}
        defaultOpen={defaultOpen}
        onOpenChange={handleOpenChange}
        actionsRef={actionsRef}
        {...props}
      />
      </SelectAnchorContext.Provider>
    </SheetHostProvider>
  );
}

function SelectGroup({ className, ...props }: SelectPrimitive.Group.Props) {
  return (
    <SelectPrimitive.Group
      data-slot="select-group"
      // No inset of its own: the panel opens the region (see `SelectContent`),
      // so a group lives in it and its items land on the panel's edge by doing nothing.
      className={cn("scroll-my-1", className)}
      {...props}
    />
  );
}

function SelectValue({ className, ...props }: SelectPrimitive.Value.Props) {
  return (
    <SelectPrimitive.Value
      data-slot="select-value"
      className={cn("flex flex-1 text-left", className)}
      {...props}
    />
  );
}

function SelectTrigger({
  className,
  children,
  ref,
  ...props
}: SelectPrimitive.Trigger.Props & DensityControlled) {
  const triggerRef = usePopupTriggerRef(SelectAnchorContext, ref, props.render);
  // The same ambient field bundle as `Input` (`fieldSizeClassFor`): height,
  // inline padding, gap and text follow the control density, so a select sits
  // level with the buttons and inputs in its row. The compact sizes clamp their
  // corner like `Button`'s xs/sm do.
  const density = useControlSize();
  const compact = density === "xs" || density === "sm";
  return (
    <SelectPrimitive.Trigger
      data-slot="select-trigger"
      // eslint-disable-next-line radius/no-adhoc-radius -- intentional min() clamp pins the compact corner so it never exceeds 10px regardless of Shape preset
      className={cn(
        "focus-ring flex w-fit items-center justify-between rounded-lg border border-input bg-transparent whitespace-nowrap transition-colors select-none disabled:cursor-not-allowed disabled:opacity-50 aria-invalid:border-destructive aria-invalid:inset-ring-2 aria-invalid:inset-ring-destructive/20 data-placeholder:text-faint-foreground *:data-[slot=select-value]:line-clamp-1 *:data-[slot=select-value]:flex *:data-[slot=select-value]:items-center *:data-[slot=select-value]:gap-inherit dark:bg-input/30 dark:hover:bg-input/50 dark:aria-invalid:border-destructive/50 dark:aria-invalid:inset-ring-destructive/40 [&_svg]:pointer-events-none [&_svg]:shrink-0 [&_svg:not([class*='size-'])]:size-4",
        fieldSizeClassFor(density),
        compact && "rounded-[min(var(--radius-md),10px)]",
        className,
      )}
      {...props}
      ref={triggerRef}
    >
      {children}
      <SelectPrimitive.Icon
        render={
          <Icon
            icon={keyboardArrowDownIcon}
            className="pointer-events-none size-4 text-muted-foreground"
          />
        }
      />
    </SelectPrimitive.Trigger>
  );
}

function SelectContent({
  className,
  children,
  header,
  side = "bottom",
  sideOffset = 4,
  align = "center",
  alignOffset = 0,
  alignItemWithTrigger = true,
  width = "anchor-min",
  maxHeight = "viewport",
  phone = "sheet",
  ...props
}: Omit<SelectPrimitive.Popup.Props, "render" | "className"> &
  Pick<
    SelectPrimitive.Positioner.Props,
    "align" | "alignOffset" | "side" | "sideOffset" | "alignItemWithTrigger"
  > & {
    /**
     * Plain override class landing LAST on the panel. Narrower than base-ui's
     * `className`, which also accepts a `(state) => string` form: the panel is
     * composed by `OverlayPanel`, which has no access to the popup's state, and
     * the state-driven variants are already expressed as `data-*` selectors in
     * the panel's own class bundle.
     */
    className?: string;
    /**
     * Closed width role; default `anchor-min` — at least the trigger's width
     * (the list opens over the value it lists) and at least a menu's minimum
     * (`popoverWidthMenuMin`), so a listbox under a narrow trigger is still as
     * wide as any other menu.
     */
    width?: PopoverWidth;
    /**
     * Max-height COMFORT CAP on top of the unconditional viewport fit; default
     * `viewport` (fit the space Floating UI measured, and nothing tighter).
     */
    maxHeight?: PopoverMaxHeight;
    /** Optional sticky header rendered above the item list (not a focusable item). */
    header?: React.ReactNode;
    /** Its form on a phone: a bottom sheet (default) or `anchored` (see `PhoneForm`). */
    phone?: PhoneForm;
  }) {
  // The list is the one scroller ui-kit draws that the scroll owner does not
  // own: base-ui writes its offset itself — the selected option laid over the
  // trigger on open, the hover scroll arrows — from no reader input the owner
  // hears, and owned, every such write was put back (the list opened at its
  // end, the arrows moved nothing).
  const [list, setList] = React.useState<HTMLDivElement | null>(null);
  useUnownedScroller(list, { why: "third-party-writer" });
  const forwarded = usePortalForwardedAttrs();
  // On a phone the list is a sheet: never laid over its trigger (that
  // placement measures the popup into the trigger's place), and its header
  // joins the sheet's top strip, under the grabber.
  const sheet = useSheetForm(phone);
  const alignOverTrigger = alignItemWithTrigger && !sheet;
  // Inside a PortalHost (a fullscreen region), draw there: under `body` the
  // popup would be invisible.
  const container = usePortalContainer();
  const positionerRef = React.useRef<HTMLDivElement>(null);
  const steadyAnchor = usePopupAnchor(SelectAnchorContext, positionerRef);
  return (
    <MenuSurfaceProvider value={true}>
      <SelectPrimitive.Portal container={container}>
        <FocusBoundary>
        {sheet && (
          <SelectPrimitive.Backdrop {...forwarded} className={SHEET_SCRIM} />
        )}
        <SelectPrimitive.Positioner
            ref={positionerRef}
            anchor={steadyAnchor}
          {...forwarded}
          side={side}
          sideOffset={sideOffset}
          align={align}
          alignOffset={alignOffset}
          alignItemWithTrigger={alignOverTrigger}
          className={cn("isolate z-popover", sheet && SHEET_POSITIONER)}
        >
          {/* The popup IS the shared panel (see `overlay-panel.tsx`); `{...props}`
            stays BEFORE `render` and `render` is `Omit`ed from the public prop
            type, so a caller can never replace it.

            The arrows and the list stay DIRECT children of the panel, and the
            header stays a plain child rather than `OverlayPanel`'s `header` prop:
            with `alignItemWithTrigger` (the default) `SelectPopup` writes
            `height: 100%` onto the popup and `max-height: 100%` onto the list, so
            any intervening auto-height box would break that percentage chain,
            and the arrows are `position: absolute` against the panel's own
            `relative` — pinned to both inline edges (`inset-x-0`), never
            `w-full` from their static position: that starts them at the
            panel's padding and pushes them out past its far edge, a sideways
            scroll range (`scroll-fade-verify.ts` asserts there is none). It carries `part-at-edge-pad` instead of the `header` prop's
            fixed negative margins, so its rule spans the panel through the
            edge protocol. */}
            <SelectPrimitive.Popup
              data-slot="select-content"
              data-align-trigger={alignOverTrigger}
              {...props}
              render={
                <OverlayPanel
                  width={width}
                  // The menu part (see `DropdownMenuContent`): a listbox is a
                  // menu of rows, and its inset is the part's. `listbox`: no
                  // text indent, so its sheet strip stays where it stood.
                  surface="listbox"
                  maxHeight={maxHeight}
                  {...(sheet ? { sheet: "popup" as const, header } : {})}
                  className={cn(
                    // `relative` is the arrows' containing block; `isolate` keeps the
                    // sticky header / arrows stacking inside the panel. The
                    // animate-none is genuinely Select-specific: with
                    // `alignItemWithTrigger` base-ui places the popup by measuring it,
                    // so a zoom/slide entrance would fight its own measurement.
                    "relative isolate data-[align-trigger=true]:animate-none",
                    className,
                  )}
                >
                  <SelectScrollUpButton />
                  {!sheet && header != null && (
                    <div className="sticky top-0 z-raised border-b bg-popover part-at-edge-pad py-xs">
                      {header}
                    </div>
                  )}
                  {/* The list is the scroller (the panel around it only clamps),
                      declared unowned: see `useUnownedScroller` above. */}
                  <SelectPrimitive.List ref={setList}>
                    {children}
                  </SelectPrimitive.List>
                  <SelectScrollDownButton />
                </OverlayPanel>
              }
            />
          </SelectPrimitive.Positioner>
        </FocusBoundary>
      </SelectPrimitive.Portal>
    </MenuSurfaceProvider>
  );
}

function SelectLabel({
  className,
  ...props
}: SelectPrimitive.GroupLabel.Props) {
  return (
    <SelectPrimitive.GroupLabel
      data-slot="select-label"
      className={cn(MENU_LABEL, className)}
      {...props}
    />
  );
}

function SelectItem({
  className,
  children,
  ...props
}: SelectPrimitive.Item.Props) {
  return (
    <SelectPrimitive.Item
      data-slot="select-item"
      className={cn(
        // The shared menu row (`theme/menu-row.ts`); only the grid and the
        // highlight's state model are the select's own.
        MENU_ROW,
        "grid grid-cols-[minmax(0,1fr)_auto] items-center data-highlighted:menu-row-lit *:[span]:last:flex *:[span]:last:items-center *:[span]:last:gap-sm",
        className,
      )}
      {...props}
    >
      <SelectPrimitive.ItemText className="min-w-0 truncate lead-icon-sm [&>svg]:inline-block [&>svg]:shrink-0 [&>svg]:align-middle">
        {children}
      </SelectPrimitive.ItemText>
      <SelectPrimitive.ItemIndicator
        render={
          <span className="pointer-events-none flex size-4 items-center justify-center" />
        }
      >
        <Icon
          icon={checkIcon}
          className="pointer-events-none text-primary-text"
        />
      </SelectPrimitive.ItemIndicator>
    </SelectPrimitive.Item>
  );
}

function SelectSeparator({
  className,
  ...props
}: SelectPrimitive.Separator.Props) {
  return (
    <SelectPrimitive.Separator
      data-slot="select-separator"
      className={cn(MENU_SEPARATOR, "pointer-events-none", className)}
      {...props}
    />
  );
}

function SelectScrollUpButton({
  className,
  ...props
}: React.ComponentProps<typeof SelectPrimitive.ScrollUpArrow>) {
  return (
    <SelectPrimitive.ScrollUpArrow
      data-slot="select-scroll-up-button"
      className={cn(
        "top-0 inset-x-0 z-raised flex cursor-default items-center justify-center bg-popover py-xs [&_svg:not([class*='size-'])]:size-4",
        className,
      )}
      {...props}
    >
      <Icon icon={keyboardArrowUpIcon} />
    </SelectPrimitive.ScrollUpArrow>
  );
}

function SelectScrollDownButton({
  className,
  ...props
}: React.ComponentProps<typeof SelectPrimitive.ScrollDownArrow>) {
  return (
    <SelectPrimitive.ScrollDownArrow
      data-slot="select-scroll-down-button"
      className={cn(
        "bottom-0 inset-x-0 z-raised flex cursor-default items-center justify-center bg-popover py-xs [&_svg:not([class*='size-'])]:size-4",
        className,
      )}
      {...props}
    >
      <Icon icon={keyboardArrowDownIcon} />
    </SelectPrimitive.ScrollDownArrow>
  );
}

export {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectLabel,
  SelectScrollDownButton,
  SelectScrollUpButton,
  SelectSeparator,
  SelectTrigger,
  SelectValue,
};
