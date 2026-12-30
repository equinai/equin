import * as React from "react";
import { FocusBoundary } from "@plugins/primitives/plugins/dom/plugins/focus-group/plugins/boundary/web";
import { MenuSurfaceProvider } from "@plugins/primitives/plugins/css/plugins/ui-kit/web/theme/menu-surface";
import { Menu as MenuPrimitive } from "@base-ui/react/menu";

import { cn } from "@plugins/primitives/plugins/css/plugins/ui-kit/web/lib/utils";
import { usePortalForwardedAttrs } from "@plugins/primitives/plugins/css/plugins/ui-kit/web/components/portal-forward";
import {
  createPopupAnchorContext,
  usePopupAnchor,
  usePopupAnchorHost,
  usePopupTriggerRef,
} from "@plugins/primitives/plugins/css/plugins/ui-kit/web/components/popup-anchor";
import { usePopupOpenMirror } from "@plugins/primitives/plugins/css/plugins/ui-kit/web/components/popup-open-mirror";
import { useFrameFocusDismiss } from "@plugins/primitives/plugins/css/plugins/ui-kit/web/components/frame-focus-dismiss";
import { useHoldDragDismiss } from "@plugins/primitives/plugins/css/plugins/ui-kit/web/components/hold-drag-dismiss";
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
  MENU_LABEL,
  MENU_ROW,
  MENU_ROW_TRAIL,
  MENU_SEPARATOR,
  MENU_VALUE,
} from "@plugins/primitives/plugins/css/plugins/ui-kit/web/theme/menu-row";
import { ControlSizeProvider } from "@plugins/primitives/plugins/css/plugins/ui-kit/web/theme/control-size";
import { Button } from "@plugins/primitives/plugins/css/plugins/ui-kit/web/components/ui/button";
import { usePortalContainer } from "@plugins/primitives/plugins/overlay/plugins/portal-host/web";
import { symbol, type IconRef } from "@plugins/ui/plugins/icons/core";
import { Icon } from "@plugins/ui/plugins/icons/web";
import type { LinkTarget } from "@plugins/primitives/plugins/link-gesture/core";
import { activationProps } from "@plugins/primitives/plugins/link-gesture/web";
import { useActionDone } from "@plugins/primitives/plugins/action-presentation/plugins/action-form/web";

const chevronRightIcon = symbol("chevron-right");
const checkIcon = symbol("check");

/** What a menu or a submenu is placed against — see `popup-anchor.tsx`. */
const MenuAnchorContext = createPopupAnchorContext();

function DropdownMenu({
  open,
  defaultOpen,
  onOpenChange,
  ...props
}: Omit<MenuPrimitive.Root.Props, "actionsRef">) {
  // Picking an item closes the whole chain: a menu opened from a `⋯` panel
  // closes the panel too. Escape or an outside press closes this menu alone.
  const actionDone = useActionDone();
  // Publish open state to the enclosing PopupOpenScope, so chrome that must
  // hold itself visible while its menu is open (a hover-revealed row-action
  // cluster — the menu's own anchor) reads a typed boolean.
  const { onOpenChange: handleOpenChange, isOpen } = usePopupOpenMirror({
    open,
    defaultOpen,
    onOpenChange: (
      next: boolean,
      details: MenuPrimitive.Root.ChangeEventDetails,
    ) => {
      onOpenChange?.(next, details);
      if (!next && details.reason === "item-press") actionDone();
    },
  });
  // A click inside an iframe never reaches base-ui's outside-press listener.
  const actionsRef = useFrameFocusDismiss<MenuPrimitive.Root.Actions>(isOpen);
  // A long-press menu gives way when its hold becomes a drag.
  useHoldDragDismiss(isOpen, () => closeVia(actionsRef));
  // What a sheet-form content's grabber closes (see `sheet-form.tsx`).
  const sheetHost = React.useMemo(
    () => ({ open: isOpen, close: () => closeVia(actionsRef) }),
    [isOpen, actionsRef],
  );
  const anchorHost = usePopupAnchorHost({ open: isOpen, actionsRef });
  return (
    <SheetHostProvider value={sheetHost}>
      <MenuAnchorContext.Provider value={anchorHost}>
        <MenuPrimitive.Root
          data-slot="dropdown-menu"
          open={open}
          defaultOpen={defaultOpen}
          onOpenChange={handleOpenChange}
          actionsRef={actionsRef}
          {...props}
        />
      </MenuAnchorContext.Provider>
    </SheetHostProvider>
  );
}

function DropdownMenuPortal({
  children,
  ...props
}: MenuPrimitive.Portal.Props) {
  const container = usePortalContainer();
  return (
    <MenuPrimitive.Portal
      data-slot="dropdown-menu-portal"
      container={container}
      {...props}
    >
      <FocusBoundary>{children}</FocusBoundary>
    </MenuPrimitive.Portal>
  );
}

function DropdownMenuTrigger({ ref, ...props }: MenuPrimitive.Trigger.Props) {
  const triggerRef = usePopupTriggerRef(MenuAnchorContext, ref, props.render);
  return (
    <MenuPrimitive.Trigger
      data-slot="dropdown-menu-trigger"
      {...props}
      ref={triggerRef}
    />
  );
}

function DropdownMenuContent({
  align = "start",
  alignOffset = 0,
  side = "bottom",
  sideOffset = 4,
  width = "menu-fit",
  maxHeight = "viewport",
  phone = "sheet",
  className,
  header,
  children,
  ...props
}: Omit<MenuPrimitive.Popup.Props, "render" | "className"> &
  Pick<
    MenuPrimitive.Positioner.Props,
    "align" | "alignOffset" | "side" | "sideOffset"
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
     * Closed width role; default `menu-fit` — sized to the items, between
     * the theme's menu bounds (`popoverWidthMenuMin` / `popoverWidthMenuMax`),
     * and never the trigger's width (a menu hung off a wide trigger is still a menu). A
     * picker standing in for a field passes `anchor-min` to keep at least its
     * trigger's width.
     */
    width?: PopoverWidth;
    /**
     * Max-height COMFORT CAP on top of the unconditional viewport fit; default
     * `viewport` (fit the space Floating UI measured, and nothing tighter).
     */
    maxHeight?: PopoverMaxHeight;
    /** Optional sticky header rendered above the items (skipped by keyboard nav — not an Item). */
    header?: React.ReactNode;
    /**
     * Its form on a phone: a bottom sheet (default; a submenu is a sheet
     * over its menu's), or `anchored` beside its trigger (see `PhoneForm`).
     */
    phone?: PhoneForm;
  }) {
  const forwarded = usePortalForwardedAttrs();
  const sheet = useSheetForm(phone);
  // Inside a PortalHost (a fullscreen region), draw there: under `body` the
  // popup would be invisible.
  const container = usePortalContainer();
  const positionerRef = React.useRef<HTMLDivElement>(null);
  const steadyAnchor = usePopupAnchor(MenuAnchorContext, positionerRef);
  return (
    <MenuSurfaceProvider value={true}>
      <MenuPrimitive.Portal container={container}>
        <FocusBoundary>
          {sheet && (
            <MenuPrimitive.Backdrop {...forwarded} className={SHEET_SCRIM} />
          )}
          <MenuPrimitive.Positioner
            ref={positionerRef}
            anchor={steadyAnchor}
            {...forwarded}
            className={cn(
              "isolate z-popover outline-none",
              sheet && SHEET_POSITIONER,
            )}
            align={align}
            alignOffset={alignOffset}
            side={side}
            sideOffset={sideOffset}
          >
            {/* The popup IS the shared panel: base-ui owns the state machine, and
            `render` hands it `OverlayPanel` as the element to clone its merged
            props onto (`{...props}` stays BEFORE `render`, and `render` is
            `Omit`ed from the public prop type, so a caller can never replace the
            panel). Chrome, geometry, viewport fit and the content-context resets
            all live in one place — see `overlay-panel.tsx`. */}
            <MenuPrimitive.Popup
              data-slot="dropdown-menu-content"
              {...props}
              render={
                <OverlayPanel
                  width={width}
                  // The menu part: the body stands on the menu's fill edge and
                  // owes nothing, so the rows (`px-row` is their own pad), the
                  // header and every separator find their edge through the edge
                  // protocol.
                  // No `padding`: a menu's inset is the part's.
                  surface="menu"
                  maxHeight={maxHeight}
                  header={header}
                  {...(sheet ? { sheet: "popup" as const } : {})}
                  className={className}
                >
                  {children}
                </OverlayPanel>
              }
            />
          </MenuPrimitive.Positioner>
        </FocusBoundary>
      </MenuPrimitive.Portal>
    </MenuSurfaceProvider>
  );
}

function DropdownMenuGroup({ ...props }: MenuPrimitive.Group.Props) {
  return <MenuPrimitive.Group data-slot="dropdown-menu-group" {...props} />;
}

function DropdownMenuLabel({
  className,
  inset,
  ...props
}: MenuPrimitive.GroupLabel.Props & {
  inset?: boolean;
}) {
  return (
    <MenuPrimitive.GroupLabel
      data-slot="dropdown-menu-label"
      data-inset={inset}
      className={cn(MENU_LABEL, "data-inset:pl-xl", className)}
      {...props}
    />
  );
}

/**
 * A labelled menu section: the `Group` + `GroupLabel` pair rendered together as
 * one unit. Base-ui's `Menu.GroupLabel` (our `DropdownMenuLabel`) requires an
 * ancestor `Menu.Group` context — a groupless label throws a hard runtime error
 * (#31 `useMenuGroupRootContext`) that white-screens the menu. This composed
 * primitive makes that coupling structurally impossible: the label always sits
 * inside its group, alongside the section's items (so `aria-labelledby` is
 * correct). Prefer this over a hand-rolled `DropdownMenuGroup` + `DropdownMenuLabel`
 * for any labelled section; the `no-groupless-dropdown-menu-label` lint rule
 * enforces it.
 */
function DropdownMenuSection({
  label,
  inset,
  action,
  children,
  ...props
}: MenuPrimitive.Group.Props & {
  /** The section heading, rendered as the group's `GroupLabel`. */
  label: React.ReactNode;
  /** Indent the label to align with inset items. */
  inset?: boolean;
  /**
   * A section-wide action pinned to the heading's trailing edge — "configure
   * where these rows come from". Always visible (a row's action reveals on
   * highlight; a heading is never highlighted), and kept OUTSIDE the
   * `GroupLabel` so the group's accessible name stays the heading text alone.
   */
  action?: MenuRowAction;
}) {
  return (
    <DropdownMenuGroup {...props}>
      {action ? (
        <span className="flex items-center gap-sm pr-2xs">
          <DropdownMenuLabel inset={inset} className="min-w-0 flex-1">
            {label}
          </DropdownMenuLabel>
          <MenuSectionAction action={action} />
        </span>
      ) : (
        <DropdownMenuLabel inset={inset}>{label}</DropdownMenuLabel>
      )}
      {children}
    </DropdownMenuGroup>
  );
}

/**
 * A section heading's trailing action: the menu row action's look, always
 * shown. It is a menu ITEM rendered as that button, so the arrow keys reach it
 * and activating it closes the menu like any other command — the action
 * usually navigates away (to the settings behind the rows), and a menu left
 * hanging over its destination would hide it.
 */
function MenuSectionAction({ action }: { action: MenuRowAction }) {
  return (
    <ControlSizeProvider size="xs">
      <MenuPrimitive.Item
        aria-label={action.label}
        title={action.label}
        data-slot="dropdown-menu-section-action"
        {...menuRowActionProps(action, { isolate: false })}
        render={
          // Keyboard highlight moves focus onto it, so the Button's own focus
          // ring marks it — no menu-row paint for a heading's icon button.
          <Button variant="ghost" aspect="icon" />
        }
      >
        <Icon icon={action.icon} />
      </MenuPrimitive.Item>
    </ControlSizeProvider>
  );
}

/**
 * A row's own action, revealed while the row is highlighted (pointer OR
 * keyboard): a one-time variant of what the row does — the model picker's
 * "launch this model now" beside "make it the default". The row draws it, at
 * the `xs` control density, so it fits inside the row's height and every
 * menu's action looks the same; a click on it never selects the row.
 *
 * Either a command (`onAction`) or a LINK (`activation`): an action that
 * navigates — a gear to the settings behind the rows — hands over its
 * destination as data, so ⌘/Ctrl- and middle-click open it in a new browser
 * tab like any other link (`link-gesture`). A navigating `onAction` cannot.
 */
export type MenuRowAction = {
  icon: IconRef;
  /** The action's name: its aria-label and hover title. */
  label: string;
} & (
  | {
      /** May return a promise: the button shows its pending state until it settles. */
      onAction: (e: React.MouseEvent) => unknown;
      activation?: never;
    }
  | {
      /** Where the action goes: plain click opens it here, ⌘/middle-click in a new tab. */
      activation: LinkTarget;
      onAction?: never;
    }
);

/**
 * The handler props of a {@link MenuRowAction}: a link's full gestures, or a
 * command's click. `isolate` keeps the click (and a link's aux click) from
 * reaching the row the action sits in.
 */
function menuRowActionProps(
  action: MenuRowAction,
  { isolate }: { isolate: boolean },
) {
  if (action.activation !== undefined)
    return activationProps(action.activation, { isolate });
  const onAction = action.onAction;
  return {
    onClick(e: React.MouseEvent) {
      if (isolate) e.stopPropagation();
      return onAction(e);
    },
  };
}

/**
 * The trailing parts a row may carry, shared by every item kind: a hover
 * action, then a keyboard shortcut (plain faint text — the menu's value style,
 * never a keycap). The check mark of a checkbox / radio item follows them.
 */
interface MenuRowTrailProps {
  /** A keyboard shortcut label, already formatted (`formatShortcutLabel`). */
  shortcut?: string;
  action?: MenuRowAction;
}

function MenuRowTrailParts({ shortcut, action }: MenuRowTrailProps) {
  return (
    <>
      {action && (
        // A zero-height box centred on the row's line: the button overflows it
        // evenly, so a row with an action is exactly as tall as one without
        // (the `xs` box is shorter than `--panel-row-h`, but not than the
        // row's content box once its block pad is counted).
        <span className="flex h-0 items-center">
          <ControlSizeProvider size="xs">
            {/* eslint-disable-next-line icon-button/prefer-icon-button -- ui-kit sits below the icon-button primitive; the menu row owns its action's one look */}
            <Button
              variant="ghost"
              aspect="icon"
              tabIndex={-1}
              aria-label={action.label}
              tooltip={action.label}
              data-slot="dropdown-menu-item-action"
              // `transition-colors` only: the action's `visibility` must not
              // transition, or it keeps showing on a row the highlight has
              // already left.
              // On touch nothing highlights a row before the tap that picks
              // it, so the action is simply shown there.
              className="invisible transition-colors group-data-highlighted/menu-row:visible touch:visible"
              {...menuRowActionProps(action, { isolate: true })}
            >
              <Icon icon={action.icon} />
            </Button>
          </ControlSizeProvider>
        </span>
      )}
      {shortcut && (
        // A phone has no keys to press: no shortcut on touch.
        <span
          data-slot="dropdown-menu-shortcut"
          className={cn(MENU_VALUE, "touch:hidden")}
        >
          {shortcut}
        </span>
      )}
    </>
  );
}

function DropdownMenuItem({
  className,
  inset,
  variant = "default",
  shortcut,
  action,
  children,
  ...props
}: MenuPrimitive.Item.Props &
  MenuRowTrailProps & {
    inset?: boolean;
    variant?: "default" | "destructive";
  }) {
  return (
    <MenuPrimitive.Item
      data-slot="dropdown-menu-item"
      data-inset={inset}
      data-variant={variant}
      className={cn(
        // The shared menu row (`theme/menu-row.ts`): geometry, paint, the
        // destructive tone (keyed on `data-variant`) and disabled. Only the
        // layout and the highlight's state model are this component's.
        MENU_ROW,
        "relative flex items-center data-highlighted:menu-row-lit data-inset:pl-xl",
        className,
      )}
      {...props}
    >
      {children}
      {(shortcut || action) && (
        <span className={MENU_ROW_TRAIL}>
          <MenuRowTrailParts shortcut={shortcut} action={action} />
        </span>
      )}
    </MenuPrimitive.Item>
  );
}

function DropdownMenuSub({
  open,
  defaultOpen,
  onOpenChange,
  ...props
}: Omit<MenuPrimitive.SubmenuRoot.Props, "actionsRef">) {
  // A submenu's sheet (on a phone) is its own: its drag closes the submenu,
  // back to the menu under it, and a reopen rests it in place.
  const [ownOpen, setOwnOpen] = React.useState(defaultOpen ?? false);
  const isOpen = open ?? ownOpen;
  const actionsRef = React.useRef<MenuPrimitive.Root.Actions | null>(null);
  const sheetHost = React.useMemo(
    () => ({ open: isOpen, close: () => closeVia(actionsRef) }),
    [isOpen],
  );
  const anchorHost = usePopupAnchorHost({ open: isOpen, actionsRef });
  return (
    <SheetHostProvider value={sheetHost}>
      <MenuAnchorContext.Provider value={anchorHost}>
        <MenuPrimitive.SubmenuRoot
          data-slot="dropdown-menu-sub"
          open={open}
          defaultOpen={defaultOpen}
          onOpenChange={(next, details) => {
            setOwnOpen(next);
            onOpenChange?.(next, details);
          }}
          actionsRef={actionsRef}
          {...props}
        />
      </MenuAnchorContext.Provider>
    </SheetHostProvider>
  );
}

function DropdownMenuSubTrigger({
  className,
  inset,
  children,
  ref,
  ...props
}: MenuPrimitive.SubmenuTrigger.Props & {
  inset?: boolean;
}) {
  const triggerRef = usePopupTriggerRef(MenuAnchorContext, ref, props.render);
  return (
    <MenuPrimitive.SubmenuTrigger
      data-slot="dropdown-menu-sub-trigger"
      data-inset={inset}
      className={cn(
        // An open submenu keeps its trigger lit while the pointer is inside it.
        MENU_ROW,
        "flex items-center data-highlighted:menu-row-lit data-popup-open:menu-row-lit data-inset:pl-xl",
        className,
      )}
      {...props}
      ref={triggerRef}
    >
      {children}
      <span className={MENU_ROW_TRAIL}>
        <Icon icon={chevronRightIcon} />
      </span>
    </MenuPrimitive.SubmenuTrigger>
  );
}

function DropdownMenuSubContent({
  align = "start",
  alignOffset = -3,
  side = "right",
  sideOffset = 0,
  // Same role as the menu it opened from, so a submenu sizes like every
  // other menu (its "anchor" is one row of the parent, never a width to match).
  width = "menu-fit",
  className,
  ...props
}: React.ComponentProps<typeof DropdownMenuContent>) {
  return (
    <DropdownMenuContent
      data-slot="dropdown-menu-sub-content"
      width={width}
      // The surface bundle (fill, border, the theme's `shadow-popover`,
      // animation, padding) is the shared panel's: a submenu is a menu. A
      // `shadow-lg` override here once replaced the popover role with a
      // light-tuned tier, which on a dark theme left the submenu no visible
      // edge against the menu it opened from.
      className={className}
      align={align}
      alignOffset={alignOffset}
      side={side}
      sideOffset={sideOffset}
      {...props}
    />
  );
}

function DropdownMenuCheckboxItem({
  className,
  children,
  checked,
  inset,
  shortcut,
  action,
  ...props
}: MenuPrimitive.CheckboxItem.Props &
  MenuRowTrailProps & {
    inset?: boolean;
  }) {
  return (
    <MenuPrimitive.CheckboxItem
      data-slot="dropdown-menu-checkbox-item"
      data-inset={inset}
      className={cn(
        MENU_ROW,
        "grid grid-cols-[minmax(0,1fr)_auto] items-center data-highlighted:menu-row-lit data-inset:pl-xl",
        className,
      )}
      checked={checked}
      {...props}
    >
      <span className="min-w-0 truncate lead-icon-sm [&>svg]:inline-block [&>svg]:shrink-0 [&>svg]:align-middle">
        {children}
      </span>
      <span className={MENU_ROW_TRAIL}>
        <MenuRowTrailParts shortcut={shortcut} action={action} />
        <span
          className="pointer-events-none flex size-4 items-center justify-center"
          data-slot="dropdown-menu-checkbox-item-indicator"
        >
          <MenuPrimitive.CheckboxItemIndicator>
            <Icon icon={checkIcon} className="text-primary-text" />
          </MenuPrimitive.CheckboxItemIndicator>
        </span>
      </span>
    </MenuPrimitive.CheckboxItem>
  );
}

function DropdownMenuRadioGroup({ ...props }: MenuPrimitive.RadioGroup.Props) {
  return (
    <MenuPrimitive.RadioGroup
      data-slot="dropdown-menu-radio-group"
      {...props}
    />
  );
}

/**
 * One choice of a `DropdownMenuRadioGroup`. Picking one is the whole job, so it
 * closes the menu, as an item does (base-ui keeps it open). A checkbox item
 * stays open instead: several may be toggled in one visit. A list where only
 * one row can be checked is therefore a radio group, never checkbox items.
 */
function DropdownMenuRadioItem({
  className,
  children,
  inset,
  shortcut,
  action,
  closeOnClick = true,
  ...props
}: MenuPrimitive.RadioItem.Props &
  MenuRowTrailProps & {
    inset?: boolean;
  }) {
  return (
    <MenuPrimitive.RadioItem
      data-slot="dropdown-menu-radio-item"
      data-inset={inset}
      closeOnClick={closeOnClick}
      className={cn(
        MENU_ROW,
        "grid grid-cols-[minmax(0,1fr)_auto] items-center data-highlighted:menu-row-lit data-inset:pl-xl",
        className,
      )}
      {...props}
    >
      <span className="min-w-0 truncate lead-icon-sm [&>svg]:inline-block [&>svg]:shrink-0 [&>svg]:align-middle">
        {children}
      </span>
      <span className={MENU_ROW_TRAIL}>
        <MenuRowTrailParts shortcut={shortcut} action={action} />
        <span
          className="pointer-events-none flex size-4 items-center justify-center"
          data-slot="dropdown-menu-radio-item-indicator"
        >
          <MenuPrimitive.RadioItemIndicator>
            <Icon icon={checkIcon} className="text-primary-text" />
          </MenuPrimitive.RadioItemIndicator>
        </span>
      </span>
    </MenuPrimitive.RadioItem>
  );
}

function DropdownMenuSeparator({
  className,
  ...props
}: MenuPrimitive.Separator.Props) {
  return (
    <MenuPrimitive.Separator
      data-slot="dropdown-menu-separator"
      className={cn(MENU_SEPARATOR, className)}
      {...props}
    />
  );
}

function DropdownMenuShortcut({
  className,
  ...props
}: React.ComponentProps<"span">) {
  return (
    <span
      data-slot="dropdown-menu-shortcut"
      className={cn(MENU_VALUE, "ml-auto touch:hidden", className)}
      {...props}
    />
  );
}

export {
  DropdownMenu,
  DropdownMenuPortal,
  DropdownMenuTrigger,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuLabel,
  DropdownMenuSection,
  DropdownMenuItem,
  DropdownMenuCheckboxItem,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuShortcut,
  DropdownMenuSub,
  DropdownMenuSubTrigger,
  DropdownMenuSubContent,
};
