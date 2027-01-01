"use client";

import { useClaimBack } from "@plugins/primitives/plugins/pane/plugins/back-claim/web";
import * as React from "react";
import { defineScriptVar } from "@plugins/primitives/plugins/css/plugins/script-var/web";
import { mergeProps } from "@base-ui/react/merge-props";
import { useRender } from "@base-ui/react/use-render";
import { cva, type VariantProps } from "class-variance-authority";

import { useIsPhone } from "@plugins/primitives/plugins/dom/plugins/input-mode/web";
import { cn } from "@plugins/primitives/plugins/css/plugins/ui-kit/web/lib/utils";
import { Button } from "@plugins/primitives/plugins/css/plugins/ui-kit/web/components/ui/button";
import { Input } from "@plugins/primitives/plugins/css/plugins/ui-kit/web/components/ui/input";
import { Separator } from "@plugins/primitives/plugins/css/plugins/ui-kit/web/components/ui/separator";
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from "@plugins/primitives/plugins/css/plugins/ui-kit/web/components/ui/sheet";
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@plugins/primitives/plugins/css/plugins/ui-kit/web/components/ui/tooltip";
import { useLatestRef } from "@plugins/primitives/plugins/latest-ref/web";
import { useElementSize } from "@plugins/primitives/plugins/dom/plugins/element-size/web";
import { PopupOpenScope } from "@plugins/primitives/plugins/overlay/plugins/popup-open/web";
import {
  sidebarFormFor,
  useRailPeek,
  type RailPeek,
  type SidebarForm,
} from "@plugins/primitives/plugins/css/plugins/ui-kit/web/components/sidebar-rail";
import {
  railCellProps,
  useIconRail,
} from "@plugins/primitives/plugins/css/plugins/ui-kit/web/components/sidebar-rail-cell";
import { onLinkFollowed } from "@plugins/primitives/plugins/link-gesture/web";
import {
  useSurfaceShortcuts,
  type ShortcutDescriptor,
} from "@plugins/primitives/plugins/shortcuts/web";
import { symbol, type IconRef } from "@plugins/ui/plugins/icons/core";
import { Icon } from "@plugins/ui/plugins/icons/web";

const leftPanelOpenIcon = symbol("left-panel-open");
const leftPanelCloseIcon = symbol("left-panel-close");

// Local shimmer atom (was components/ui/skeleton.tsx — deleted; feature code
// uses the `loading` primitive's <Loading> variants instead).
function Skeleton({ className, ...props }: React.ComponentProps<"div">) {
  return (
    <div
      data-slot="skeleton"
      className={cn("animate-pulse rounded-md bg-muted", className)}
      {...props}
    />
  );
}

/** The sidebar's width, written on the wrapper (and on the mobile sheet):
 *  the panel, its gap and its rail below read it. */
const sidebarWidthVar = defineScriptVar({
  name: "--sidebar-width",
  reach: "subtree",
  why: "written on the sidebar wrapper / mobile sheet, read by the sidebar gap, container and panel inside it (w-(--sidebar-width) and the offcanvas offsets)",
});
const sidebarWidthIconVar = defineScriptVar({
  name: "--sidebar-width-icon",
  reach: "subtree",
  why: "written on the sidebar wrapper, read by the gap and the container inside it in the collapsed icon form",
});
/** A menu skeleton's text width: its own `max-w-(--skeleton-width)`. */
const skeletonWidthVar = defineScriptVar({
  name: "--skeleton-width",
  reach: "self",
});

const SIDEBAR_COOKIE_NAME = "sidebar_state";
const SIDEBAR_COOKIE_MAX_AGE = 60 * 60 * 24 * 7;
// The desktop panel's width is a theme token (sidebar-metrics'
// `--sidebar-panel-width`, 16rem by default), republished here as the
// `--sidebar-width` every rule below reads — so the mobile sheet can still
// swap in its own width by overriding the one var.
const SIDEBAR_WIDTH = "var(--sidebar-panel-width)";
const SIDEBAR_WIDTH_MOBILE = "18rem";
const SIDEBAR_WIDTH_ICON = "3rem";
const SIDEBAR_KEYBOARD_SHORTCUT = "mod+b";

type SidebarContextProps = {
  state: "expanded" | "collapsed";
  /**
   * What the desktop sidebar is drawn as (`sidebar-rail.ts`): the full
   * `panel`, or an icon `rail` (its surface under 800px wide) whose full
   * sidebar peeks open over the content. Not read on a phone (the drawer).
   */
  form: SidebarForm;
  /** The rail's peek — `open` false whenever the form is the panel. */
  rail: Pick<
    RailPeek,
    | "open"
    | "peekNow"
    | "close"
    | "setPopupHeld"
    | "containerProps"
    | "triggerProps"
  >;
  open: boolean;
  setOpen: (open: boolean) => void;
  openMobile: boolean;
  setOpenMobile: (open: boolean) => void;
  isMobile: boolean;
  toggleSidebar: () => void;
};

const SidebarContext = React.createContext<SidebarContextProps | null>(null);

function useSidebar() {
  const context = React.useContext(SidebarContext);
  if (!context) {
    throw new Error("useSidebar must be used within a SidebarProvider.");
  }

  return context;
}

/**
 * True below a {@link Sidebar} panel (not merely below a `SidebarProvider`,
 * which also wraps the main area): a generic part drawn into a sidebar — a
 * reorder group, say — reads it to wear the sidebar's own row look instead of
 * its standalone one.
 */
const InSidebarPanelContext = React.createContext(false);

function useInSidebarPanel(): boolean {
  return React.useContext(InSidebarPanelContext);
}

/**
 * Whether this is drawn in a sidebar panel that is an icon rail — at rest or
 * peeking; false anywhere else, a host painting sidebar content outside a
 * sidebar included. For BEHAVIOUR the rail form needs (what mounts only for
 * it: a row's per-record avatar, the shell's rail guard); the look is `rail:`
 * CSS, from the first frame. It does not flip on a peek, so a hover never
 * tears down and remounts what it gates.
 */
function useSidebarRailForm(): boolean {
  const inPanel = React.useContext(InSidebarPanelContext);
  const sidebar = React.useContext(SidebarContext);
  return inPanel && sidebar !== null && sidebar.form === "rail";
}

function SidebarProvider({
  defaultOpen = true,
  open: openProp,
  onOpenChange: setOpenProp,
  className,
  style,
  children,
  ...props
}: React.ComponentProps<"div"> & {
  defaultOpen?: boolean;
  open?: boolean;
  onOpenChange?: (open: boolean) => void;
}) {
  const isMobile = useIsPhone();
  const [openMobile, setOpenMobile] = React.useState(false);
  // The rail is chosen by the room this sidebar's own surface has, never by
  // the viewport: a desktop window or a split view narrows the surface alone.
  const [measureRef, measuredForm] = useElementSize((size) =>
    sidebarFormFor(size.width),
  );
  const form: SidebarForm = isMobile ? "panel" : measuredForm;
  const railPeek = useRailPeek(form === "rail");

  // This is the internal state of the sidebar.
  // We use openProp and setOpenProp for control from outside the component.
  const [_open, _setOpen] = React.useState(defaultOpen);
  const open = openProp ?? _open;
  const setOpen = React.useCallback(
    (value: boolean | ((value: boolean) => boolean)) => {
      const openState = typeof value === "function" ? value(open) : value;
      if (setOpenProp) {
        setOpenProp(openState);
      } else {
        _setOpen(openState);
      }

      // This sets the cookie to keep the sidebar state.
      document.cookie = `${SIDEBAR_COOKIE_NAME}=${openState}; path=/; max-age=${SIDEBAR_COOKIE_MAX_AGE}`;
    },
    [setOpenProp, open],
  );

  // Helper to toggle the sidebar.
  // In the rail form the toggle peeks the full sidebar open (and shut): the
  // rail itself is always drawn, whatever the panel's own open state.
  const railToggle = railPeek.toggle;
  const toggleSidebar = React.useCallback(() => {
    if (isMobile) return setOpenMobile((open) => !open);
    if (form === "rail") return railToggle();
    return setOpen((open) => !open);
  }, [isMobile, form, railToggle, setOpen, setOpenMobile]);

  // Adds a keyboard shortcut to toggle the sidebar. Registered per surface, so
  // it fires only in the focused one: every open tab keeps its app shell
  // mounted, and a page-wide listener here toggled every mounted sidebar at once.
  const toggleSidebarRef = useLatestRef(toggleSidebar);
  const shortcuts = React.useMemo<Omit<ShortcutDescriptor, "surfaceId">[]>(
    () => [
      {
        id: "sidebar:toggle",
        keys: SIDEBAR_KEYBOARD_SHORTCUT,
        label: "Toggle sidebar",
        group: "View",
        handler: () => toggleSidebarRef.current(),
      },
    ],
    [toggleSidebarRef],
  );
  useSurfaceShortcuts(shortcuts);

  // We add a state so that we can do data-state="expanded" or "collapsed".
  // This makes it easier to style the sidebar with Tailwind classes.
  const state = open ? "expanded" : "collapsed";

  const {
    open: railOpen,
    peekNow,
    close,
    setPopupHeld,
    containerProps,
    triggerProps,
  } = railPeek;
  const rail = React.useMemo(
    () => ({
      open: railOpen,
      peekNow,
      close,
      setPopupHeld,
      containerProps,
      triggerProps,
    }),
    [railOpen, peekNow, close, setPopupHeld, containerProps, triggerProps],
  );
  const contextValue = React.useMemo<SidebarContextProps>(
    () => ({
      state,
      form,
      rail,
      open,
      setOpen,
      isMobile,
      openMobile,
      setOpenMobile,
      toggleSidebar,
    }),
    [
      state,
      form,
      rail,
      open,
      setOpen,
      isMobile,
      openMobile,
      setOpenMobile,
      toggleSidebar,
    ],
  );

  return (
    <SidebarContext.Provider value={contextValue}>
      <div
        data-slot="sidebar-wrapper"
        style={{
          ...sidebarWidthVar.style(SIDEBAR_WIDTH),
          ...sidebarWidthIconVar.style(SIDEBAR_WIDTH_ICON),
          ...style,
        }}
        className={cn(
          // The surface the rail form is chosen by (`sidebar-surface`): its
          // geometry is a container query on this box, so the first paint of
          // a narrow surface is already the rail (sidebar-rail.ts).
          "group/sidebar-wrapper @container/sidebar-surface relative flex min-h-svh w-full has-data-[variant=inset]:bg-sidebar",
          className,
        )}
        {...props}
        ref={measureRef}
      >
        {children}
      </div>
    </SidebarContext.Provider>
  );
}

function Sidebar({
  side = "left",
  variant = "sidebar",
  collapsible = "offcanvas",
  className,
  children,
  dir,
  ...props
}: React.ComponentProps<"div"> & {
  side?: "left" | "right";
  variant?: "sidebar" | "floating" | "inset";
  collapsible?: "offcanvas" | "icon" | "none";
}) {
  const { isMobile, state, openMobile, setOpenMobile, form, rail } =
    useSidebar();
  // The phone drawer closes on Back, as an Android navigation drawer does.
  useClaimBack(collapsible !== "none" && isMobile && openMobile, () =>
    setOpenMobile(false),
  );

  if (collapsible === "none") {
    return (
      <div
        data-slot="sidebar"
        className={cn(
          "flex h-full w-(--sidebar-width) flex-col bg-sidebar text-sidebar-foreground",
          className,
        )}
        {...props}
      >
        <InSidebarPanelContext.Provider value>
          {children}
        </InSidebarPanelContext.Provider>
      </div>
    );
  }

  if (isMobile) {
    return (
      <Sheet open={openMobile} onOpenChange={setOpenMobile} {...props}>
        <SheetContent
          dir={dir}
          data-sidebar="sidebar"
          data-slot="sidebar"
          data-mobile="true"
          className="w-(--sidebar-width) bg-sidebar p-none text-sidebar-foreground [&>button]:hidden"
          style={sidebarWidthVar.style(SIDEBAR_WIDTH_MOBILE)}
          side={side}
        >
          <SheetHeader className="sr-only">
            <SheetTitle>Sidebar</SheetTitle>
            <SheetDescription>Displays the mobile sidebar.</SheetDescription>
          </SheetHeader>
          {/* A drawer is done once its user picks somewhere to go: a link
              followed in it closes it — the entry already open, or one in
              another app, too (neither changes this surface's route). */}
          <div
            className="flex h-full w-full flex-col"
            ref={(el) =>
              el ? onLinkFollowed(el, () => setOpenMobile(false)) : undefined
            }
          >
            <InSidebarPanelContext.Provider value>
              {children}
            </InSidebarPanelContext.Provider>
          </div>
        </SheetContent>
      </Sheet>
    );
  }

  // The rail (`sidebar-rail.ts`). Its GEOMETRY is CSS, a container query on
  // the provider's box (`@max-[800px]/sidebar-surface:` below — the literal
  // of SIDEBAR_RAIL_BELOW_PX, pinned by sidebar-rail.test.ts): at rest the gap
  // and the container are a glyph wide, whatever the panel's own open state,
  // so a narrow surface paints the rail from its first frame. Each glyph is a
  // rail cell, placed by the rail (`sidebar-rail-cell.tsx`; the inner box is
  // the `nav-rail` container).
  // JS only adds the PEEK (`data-rail="peek"`: the container widens over the
  // content while the gap stays a rail wide) and the behaviour — never the
  // resting geometry, which a late measurement would move after paint.
  const isRail = form === "rail";
  const railRest = isRail && !rail.open;
  return (
    <SidebarDesktop
      state={state}
      collapsible={collapsible}
      variant={variant}
      side={side}
      isRail={isRail}
      railRest={railRest}
      rail={rail}
      className={className}
      props={props}
    >
      {children}
    </SidebarDesktop>
  );
}

/** The desktop sidebar (the panel, or the icon rail and its peek). */
function SidebarDesktop({
  state,
  collapsible,
  variant,
  side,
  isRail,
  railRest,
  rail,
  className,
  props,
  children,
}: {
  state: "expanded" | "collapsed";
  collapsible: "offcanvas" | "icon" | "none";
  variant: "sidebar" | "floating" | "inset";
  side: "left" | "right";
  isRail: boolean;
  railRest: boolean;
  rail: SidebarContextProps["rail"];
  className: string | undefined;
  props: React.ComponentProps<"div">;
  children: React.ReactNode;
}) {
  // The rail's own box: at rest it draws its cells alone, each holder
  // stacking them on its axis (`sidebar-rail-cell.tsx`); a check files any
  // glyph still off it.
  const [railBox, setRailBox] = React.useState<HTMLDivElement | null>(null);
  useIconRail(railBox, railRest);
  // Resting as the rail, peeking or full, a region's list shows from the
  // same row: its scroller is owned (`SidebarContent`, every `<Scroll>`), and
  // the scroll owner keeps the row on screen across the width change.
  return (
    <div
      className="group peer block text-sidebar-foreground"
      data-state={state}
      data-collapsible={!isRail && state === "collapsed" ? collapsible : ""}
      data-rail={isRail ? (railRest ? "rest" : "peek") : undefined}
      data-variant={variant}
      data-side={side}
      data-slot="sidebar"
    >
      {/* This is what handles the sidebar gap on desktop */}
      <div
        data-slot="sidebar-gap"
        className={cn(
          "relative w-(--sidebar-width) bg-transparent transition-[width] duration-200 ease-linear",
          "group-data-[collapsible=offcanvas]:w-0",
          "group-data-[side=right]:rotate-180",
          variant === "floating" || variant === "inset"
            ? "group-data-[collapsible=icon]:w-[calc(var(--sidebar-width-icon)+(--spacing(4)))] @max-[800px]/sidebar-surface:w-[calc(var(--sidebar-width-icon)+(--spacing(4)))]!"
            : "group-data-[collapsible=icon]:w-(--sidebar-width-icon) @max-[800px]/sidebar-surface:w-(--sidebar-width-icon)!",
        )}
      />
      {/*
        Divergence from stock shadcn: the container is placed in the
        provider's own box (`absolute` + `inset-y-0`, the provider `relative`),
        NOT the viewport (`fixed` + `h-svh`). The sidebar spans exactly the
        provider: chrome above it (the app tab bar) or a row the app shell lays
        under it (an app's bottom bar, `AppShellLayout`'s `bottomBarSlot`) is
        outside that box, so it is never covered. A `fixed` container sized to
        whatever transformed ancestor happened to be its containing block, and
        ran under such a row. If a shadcn regen reverts this, keep `absolute`
        and the provider `relative`.
      */}
      <div
        data-slot="sidebar-container"
        data-side={side}
        className={cn(
          "absolute inset-y-0 z-nav flex h-full w-(--sidebar-width) transition-[left,right,width] duration-200 ease-linear data-[side=left]:left-0 data-[side=left]:group-data-[collapsible=offcanvas]:left-[calc(var(--sidebar-width)*-1)] data-[side=right]:right-0 data-[side=right]:group-data-[collapsible=offcanvas]:right-[calc(var(--sidebar-width)*-1)]",
          // Peeking, the full sidebar stands over the content: lifted, and
          // above the content's own sticky chrome (a pane header or a list's
          // band is `z-nav` too, and later in the tree). On the whole rail,
          // not only the peek, so it stays on top while it closes.
          "group-data-[rail=peek]:shadow-lg @max-[800px]/sidebar-surface:z-overlay @max-[800px]/sidebar-surface:data-[side=left]:left-0! @max-[800px]/sidebar-surface:data-[side=right]:right-0!",
          // Adjust the padding for floating and inset variants.
          variant === "floating" || variant === "inset"
            ? "p-sm group-data-[collapsible=icon]:w-[calc(var(--sidebar-width-icon)+(--spacing(4))+2px)] @max-[800px]/sidebar-surface:w-[calc(var(--sidebar-width-icon)+(--spacing(4))+2px)]!"
            : "group-data-[collapsible=icon]:w-(--sidebar-width-icon) @max-[800px]/sidebar-surface:w-(--sidebar-width-icon)! group-data-[side=left]:border-r group-data-[side=right]:border-l",
          // Peeking: the full sidebar, over the content.
          "group-data-[rail=peek]:w-(--sidebar-width)!",
          className,
        )}
        // The peek's handlers merged with the caller's: neither replaces
        // the other.
        {...mergeProps<"div">(props, isRail ? rail.containerProps : {})}
      >
        {/* The `nav-rail` container every `rail:` style queries: narrower
            than a rail is wide, its glyphs are rail cells (the rail at
            rest); peeking, it is the full width and they draw in full —
            one tree, restyled, never remounted. */}
        <div
          data-sidebar="sidebar"
          data-slot="sidebar-inner"
          // The rail's geometry (app.css, "THE ICON RAIL'S GEOMETRY") is
          // scoped to this box: at rest its glyphs are rail cells, centred.
          data-nav-rail=""
          className="@container/nav-rail flex size-full flex-col bg-sidebar group-data-[variant=floating]:rounded-lg group-data-[variant=floating]:shadow-sm group-data-[variant=floating]:inset-ring group-data-[variant=floating]:inset-ring-sidebar-border"
          ref={(el) => {
            setRailBox(el);
            return el && isRail ? onLinkFollowed(el, rail.close) : undefined;
          }}
        >
          <InSidebarPanelContext.Provider value>
            {/* Always the same element tree, whatever the form, so crossing
                the threshold never remounts the sidebar's content. */}
            <PopupOpenScope>
              {(popupOpen) => (
                <>
                  {isRail ? (
                    <ReportPopupHeld
                      held={popupOpen}
                      report={rail.setPopupHeld}
                    />
                  ) : null}
                  {children}
                </>
              )}
            </PopupOpenScope>
          </InSidebarPanelContext.Provider>
        </div>
      </div>
    </div>
  );
}

/** Hands the rail whether a popup opened from inside it is open. */
function ReportPopupHeld({
  held,
  report,
}: {
  held: boolean;
  report: (held: boolean) => void;
}) {
  React.useEffect(() => {
    report(held);
    return () => report(false);
  }, [held, report]);
  return null;
}

/**
 * One state's glyph: an icon, drawn in its active form (the theme's active
 * fill) when `active` is set.
 */
export interface SidebarToggleGlyph {
  readonly icon: IconRef;
  readonly active?: boolean;
}

/**
 * The sidebar toggle's two glyphs, one per state. A pair, never one glyph: the
 * toggle's icon is how the user reads whether a click will open or close the
 * sidebar, so a design that draws one glyph must still name the other state's —
 * another icon, or the same icon in its other fill.
 */
export interface SidebarToggleIcons {
  /** Shown while the sidebar is open (the click closes it). */
  readonly open: SidebarToggleGlyph;
  /** Shown while the sidebar is closed (the click opens it). */
  readonly closed: SidebarToggleGlyph;
}

const defaultToggleIcons: SidebarToggleIcons = {
  open: { icon: leftPanelCloseIcon },
  closed: { icon: leftPanelOpenIcon },
};

function sameGlyph(a: SidebarToggleGlyph, b: SidebarToggleGlyph): boolean {
  return (
    a.icon.kind === b.icon.kind &&
    a.icon.name === b.icon.name &&
    (a.active ?? false) === (b.active ?? false)
  );
}

function SidebarTrigger({
  className,
  onClick,
  icons = defaultToggleIcons,
  ...props
}: React.ComponentProps<typeof Button> & {
  /**
   * The open/closed glyph pair, in place of the default
   * (`left-panel-close` while open, `left-panel-open` while closed).
   */
  icons?: SidebarToggleIcons;
}) {
  const { toggleSidebar, isMobile, open, openMobile, form, rail } =
    useSidebar();
  // The icon names what a click will do, from the same state toggleSidebar flips.
  const isOpen = isMobile ? openMobile : form === "rail" ? rail.open : open;
  if (sameGlyph(icons.open, icons.closed)) {
    throw new Error(
      `SidebarTrigger: the open and closed glyphs are both "${icons.open.icon.name}" in the same fill — the toggle must show which state the sidebar is in.`,
    );
  }
  const glyph = isOpen ? icons.open : icons.closed;

  return (
    <Button
      data-sidebar="trigger"
      data-slot="sidebar-trigger"
      variant="ghost"
      aspect="icon"
      className={cn("text-sidebar-toggle-foreground", className)}
      onClick={(event) => {
        onClick?.(event);
        toggleSidebar();
      }}
      {...(form === "rail" && !isMobile ? rail.triggerProps : {})}
      {...props}
    >
      <Icon icon={glyph.icon} active={glyph.active} />
      <span className="sr-only">Toggle Sidebar</span>
    </Button>
  );
}

function SidebarRail({ className, ...props }: React.ComponentProps<"button">) {
  const { toggleSidebar } = useSidebar();

  return (
    <button
      data-sidebar="rail"
      data-slot="sidebar-rail"
      aria-label="Toggle Sidebar"
      tabIndex={-1}
      onClick={toggleSidebar}
      title="Toggle Sidebar"
      className={cn(
        "absolute inset-y-0 z-nav hidden w-4 transition-[background-color,translate,left,right] ease-linear group-data-[side=left]:-right-4 group-data-[side=right]:left-0 after:absolute after:inset-y-0 after:start-1/2 after:w-[2px] hover:after:bg-sidebar-border sm:flex ltr:-translate-x-1/2 rtl:-translate-x-1/2",
        "in-data-[side=left]:cursor-w-resize in-data-[side=right]:cursor-e-resize",
        "[[data-side=left][data-state=collapsed]_&]:cursor-e-resize [[data-side=right][data-state=collapsed]_&]:cursor-w-resize",
        "group-data-[collapsible=offcanvas]:translate-x-0 group-data-[collapsible=offcanvas]:after:left-full hover:group-data-[collapsible=offcanvas]:bg-sidebar",
        "[[data-side=left][data-collapsible=offcanvas]_&]:-right-2",
        "[[data-side=right][data-collapsible=offcanvas]_&]:-left-2",
        className,
      )}
      {...props}
    />
  );
}

function SidebarInset({ className, ...props }: React.ComponentProps<"main">) {
  return (
    <main
      data-slot="sidebar-inset"
      // eslint-disable-next-line spacing/no-adhoc-spacing -- KEPT: variant-conditional inset margins (m-2/ml-0/ml-2) detach the main area as a floating card from its peer sidebar; the owning container is the shadcn SidebarProvider wrapper and the margin only applies for the `inset` variant, so no container-owned spelling exists
      className={cn(
        "relative flex w-full flex-1 flex-col bg-background peer-data-[variant=inset]:m-2 peer-data-[variant=inset]:ml-0 peer-data-[variant=inset]:rounded-xl peer-data-[variant=inset]:shadow-sm peer-data-[variant=inset]:peer-data-[state=collapsed]:ml-2 peer-data-[variant=inset]:@max-[800px]/sidebar-surface:ml-2",
        className,
      )}
      {...props}
    />
  );
}

function SidebarInput({
  className,
  ...props
}: React.ComponentProps<typeof Input>) {
  return (
    <Input
      data-slot="sidebar-input"
      data-sidebar="input"
      className={cn("w-full bg-background shadow-none", className)}
      {...props}
    />
  );
}

function SidebarHeader({ className, ...props }: React.ComponentProps<"div">) {
  return (
    <div
      data-slot="sidebar-header"
      data-sidebar="header"
      className={cn("flex flex-col gap-sm p-sm", className)}
      {...props}
    />
  );
}

function SidebarFooter({ className, ...props }: React.ComponentProps<"div">) {
  return (
    <div
      data-slot="sidebar-footer"
      data-sidebar="footer"
      className={cn("flex flex-col gap-sm p-sm", className)}
      {...props}
    />
  );
}

function SidebarSeparator({
  className,
  ...props
}: React.ComponentProps<typeof Separator>) {
  return (
    <Separator
      data-slot="sidebar-separator"
      data-sidebar="separator"
      className={cn("bg-sidebar-border bg-clip-content px-sm", className)}
      {...props}
    />
  );
}

function SidebarGroup({ className, ...props }: React.ComponentProps<"div">) {
  return (
    <div
      data-slot="sidebar-group"
      data-sidebar="group"
      className={cn(
        // The icon rail keeps the step: its sections part by a hairline.
        "relative flex w-full min-w-0 flex-col p-sm pt-sidebar-section rail:pt-sm",
        className,
      )}
      {...props}
    />
  );
}

/**
 * A sidebar section head's case and tracking (sidebar-metrics
 * `sidebarHeadingCase` — read by a container style query — and
 * `sidebarHeadingTracking`), for every head the sidebar draws: a pane
 * section's (`SidebarGroupLabel`) and a nav group's (reorder's header node).
 * Defaults change nothing (case `none`, tracking unset).
 */
const SIDEBAR_HEADING_CLASS =
  "[@container_style(--sidebar-heading-case:upper)]:uppercase tracking-sidebar-heading";

function SidebarGroupLabel({
  className,
  render,
  ...props
}: useRender.ComponentProps<"div"> & React.ComponentProps<"div">) {
  return useRender({
    defaultTagName: "div",
    props: mergeProps<"div">(
      {
        // The head's box and ink are the theme's (sidebar-metrics
        // `sidebarHeadingHeight` / `sidebarHeadingPad`, sidebar-palette
        // `sidebarHeadingForeground`); unset, the `h-8 px-sm` box at
        // 70% of the sidebar text it always drew. In icon-collapsed mode a
        // negative margin of that height pulls it out of flow (animated)
        // so the rail closes up.
        className: cn(
          SIDEBAR_HEADING_CLASS,
          "flex h-sidebar-heading shrink-0 items-center rounded-md p-sidebar-heading text-label text-sidebar-heading transition-[margin,opacity] duration-200 ease-linear group-data-[collapsible=icon]:mt-sidebar-heading-fold group-data-[collapsible=icon]:opacity-0 focus-ring [&>svg]:size-4 [&>svg]:shrink-0",
          className,
        ),
      },
      props,
    ),
    render,
    state: {
      slot: "sidebar-group-label",
      sidebar: "group-label",
    },
  });
}

function SidebarGroupAction({
  className,
  render,
  ...props
}: useRender.ComponentProps<"button"> & React.ComponentProps<"button">) {
  return useRender({
    defaultTagName: "button",
    props: mergeProps<"button">(
      {
        className: cn(
          "absolute top-3.5 right-3 flex aspect-square w-5 items-center justify-center rounded-md p-none text-sidebar-foreground transition-transform group-data-[collapsible=icon]:hidden after:absolute after:-inset-2 hover:bg-sidebar-accent hover:text-sidebar-accent-foreground focus-ring md:after:hidden [&>svg]:size-4 [&>svg]:shrink-0",
          className,
        ),
      },
      props,
    ),
    render,
    state: {
      slot: "sidebar-group-action",
      sidebar: "group-action",
    },
  });
}

function SidebarGroupContent({
  className,
  ...props
}: React.ComponentProps<"div">) {
  return (
    <div
      data-slot="sidebar-group-content"
      data-sidebar="group-content"
      className={cn("w-full text-body", className)}
      {...props}
    />
  );
}

/**
 * `part-at-text`: the menu applies the inset its sidebar region still owes
 * (the app shell's region, `part-sidebar`, says it is owed), so every menu lands on the sidebar's
 * text edge without the caller writing a padding class — and cannot forget one.
 */
function SidebarMenu({ className, ...props }: React.ComponentProps<"ul">) {
  return (
    <ul
      data-slot="sidebar-menu"
      data-sidebar="menu"
      className={cn(
        "flex w-full min-w-0 flex-col gap-none part-at-text",
        className,
      )}
      {...props}
    />
  );
}

function SidebarMenuItem({ className, ...props }: React.ComponentProps<"li">) {
  return (
    <li
      data-slot="sidebar-menu-item"
      data-sidebar="menu-item"
      className={cn("group/menu-item relative", className)}
      {...props}
    />
  );
}

/**
 * The current nav row's weight (sidebar-metrics `sidebarActiveEmphasis`, a
 * name from text core's `PICK_EMPHASES`), one literal container style query
 * per emphasis — CSS cannot build a var name from a value, and Tailwind sees
 * only literal classes — over the `medium` the row always wore, which is also
 * what an engine without style queries draws. `role` keeps the size's own
 * rung weight, so it is drawn per size (`sidebarMenuButtonVariants`'s
 * `size`); `parent` takes the weight the row sits in.
 *
 * Keyed by the emphasis names (ui-kit cannot import text core: text web
 * imports ui-kit). text's `web/__tests__/sidebar-active-emphasis.test.ts` holds the
 * keys equal to `PICK_EMPHASES`, so a new emphasis fails until it is drawn.
 */
export const SIDEBAR_ACTIVE_EMPHASIS_CLASS = {
  role: "",
  normal:
    "data-active:[@container_style(--sidebar-active-emphasis:normal)]:font-normal",
  medium: "data-active:font-medium",
  semibold:
    "data-active:[@container_style(--sidebar-active-emphasis:semibold)]:font-semibold",
  bold: "data-active:[@container_style(--sidebar-active-emphasis:bold)]:font-bold",
  parent:
    "data-active:[@container_style(--sidebar-active-emphasis:parent)]:[font-weight:inherit]",
  control:
    "data-active:[@container_style(--sidebar-active-emphasis:control)]:font-control",
} as const;
const SIDEBAR_ACTIVE_EMPHASIS_CLASSES = Object.values(
  SIDEBAR_ACTIVE_EMPHASIS_CLASS,
).join(" ");

const sidebarMenuButtonVariants = cva(
  "peer/menu-button group/menu-button flex w-full items-center gap-sidebar-icon overflow-hidden rounded-nav-row px-sidebar-row py-sidebar-row text-left transition-[width,height,padding] [[data-sidebar=menu-item]:has([data-sidebar=menu-action])_&]:pr-2xl group-data-[collapsible=icon]:size-8! group-data-[collapsible=icon]:p-sm! rail:[&>*:not(:first-child)]:sr-only hover:bg-sidebar-accent hover:text-sidebar-accent-foreground focus-ring active:bg-sidebar-accent active:text-sidebar-accent-foreground disabled:pointer-events-none disabled:opacity-50 aria-disabled:pointer-events-none aria-disabled:opacity-50 data-open:hover:bg-sidebar-accent data-open:hover:text-sidebar-accent-foreground data-active:bg-sidebar-active data-active:text-sidebar-active-foreground [&_svg]:size-sidebar-icon [&_svg]:shrink-0 [&>span:last-child]:truncate",
  {
    variants: {
      variant: {
        default: "hover:bg-sidebar-accent hover:text-sidebar-accent-foreground",
        outline:
          "bg-background shadow-[inset_0_0_0_1px_hsl(var(--sidebar-border))] hover:bg-sidebar-accent hover:text-sidebar-accent-foreground hover:shadow-[inset_0_0_0_1px_hsl(var(--sidebar-accent))]",
      },
      size: {
        // Each size's `role` emphasis (`SIDEBAR_ACTIVE_EMPHASIS_CLASS`): the
        // current row at its rung's own weight.
        default:
          "h-sidebar-row text-label data-active:[@container_style(--sidebar-active-emphasis:role)]:font-label",
        sm: "h-7 text-caption data-active:[@container_style(--sidebar-active-emphasis:role)]:font-normal",
        lg: "h-12 text-body group-data-[collapsible=icon]:p-none! data-active:[@container_style(--sidebar-active-emphasis:role)]:font-normal",
      },
    },
    defaultVariants: {
      variant: "default",
      size: "default",
    },
  },
);

function SidebarMenuButton({
  render,
  isActive = false,
  variant = "default",
  size = "default",
  tooltip,
  className,
  ...props
}: useRender.ComponentProps<"button"> &
  React.ComponentProps<"button"> & {
    isActive?: boolean;
    tooltip?: string | React.ComponentProps<typeof TooltipContent>;
  } & VariantProps<typeof sidebarMenuButtonVariants>) {
  const { isMobile, state } = useSidebar();
  const comp = useRender({
    defaultTagName: "button",
    props: {
      ...mergeProps<"button">(
        {
          className: cn(
            sidebarMenuButtonVariants({ variant, size }),
            SIDEBAR_ACTIVE_EMPHASIS_CLASSES,
            className,
          ),
        },
        props,
      ),
      // Last, so a trigger's props cannot drop it: ButtonGroup counts only
      // marked segments (see button-group.tsx).
      "data-button-group-segment": "",
      // A nav entry is its glyph in the icon rail: one rail cell.
      ...railCellProps,
    },
    render: !tooltip ? render : <TooltipTrigger render={render} />,
    state: {
      slot: "sidebar-menu-button",
      sidebar: "menu-button",
      size,
      active: isActive,
    },
  });

  if (!tooltip) {
    return comp;
  }

  if (typeof tooltip === "string") {
    tooltip = {
      children: tooltip,
    };
  }

  return (
    <Tooltip>
      {comp}
      <TooltipContent
        side="right"
        align="center"
        hidden={state !== "collapsed" || isMobile}
        {...tooltip}
      />
    </Tooltip>
  );
}

function SidebarMenuAction({
  className,
  render,
  ...props
}: useRender.ComponentProps<"button"> & React.ComponentProps<"button">) {
  return useRender({
    defaultTagName: "button",
    props: mergeProps<"button">(
      {
        className: cn(
          "absolute top-1.5 right-1 flex aspect-square w-5 items-center justify-center rounded-md p-none text-sidebar-foreground transition-transform group-data-[collapsible=icon]:hidden peer-hover/menu-button:text-sidebar-accent-foreground peer-data-[size=default]/menu-button:top-1.5 peer-data-[size=lg]/menu-button:top-2.5 peer-data-[size=sm]/menu-button:top-1 after:absolute after:-inset-2 hover:bg-sidebar-accent hover:text-sidebar-accent-foreground focus-ring md:after:hidden [&>svg]:size-4 [&>svg]:shrink-0",
          className,
        ),
      },
      props,
    ),
    render,
    state: {
      slot: "sidebar-menu-action",
      sidebar: "menu-action",
    },
  });
}

function SidebarMenuBadge({
  className,
  ...props
}: React.ComponentProps<"div">) {
  return (
    <div
      data-slot="sidebar-menu-badge"
      data-sidebar="menu-badge"
      className={cn(
        "pointer-events-none absolute right-1 flex h-5 min-w-5 items-center justify-center rounded-md px-xs text-caption font-medium text-sidebar-foreground tabular-nums select-none group-data-[collapsible=icon]:hidden peer-hover/menu-button:text-sidebar-accent-foreground peer-data-[size=default]/menu-button:top-1.5 peer-data-[size=lg]/menu-button:top-2.5 peer-data-[size=sm]/menu-button:top-1 peer-data-active/menu-button:text-sidebar-active-foreground",
        className,
      )}
      {...props}
    />
  );
}

function SidebarMenuSkeleton({
  className,
  showIcon = false,
  ...props
}: React.ComponentProps<"div"> & {
  showIcon?: boolean;
}) {
  // Random width between 50 to 90%.
  const [width] = React.useState(() => {
    return `${Math.floor(Math.random() * 40) + 50}%`;
  });

  return (
    <div
      data-slot="sidebar-menu-skeleton"
      data-sidebar="menu-skeleton"
      className={cn("flex h-8 items-center gap-sm rounded-md px-sm", className)}
      {...props}
    >
      {showIcon && (
        <Skeleton
          className="size-4 rounded-md"
          data-sidebar="menu-skeleton-icon"
        />
      )}
      <Skeleton
        className="h-4 max-w-(--skeleton-width) flex-1"
        data-sidebar="menu-skeleton-text"
        style={skeletonWidthVar.style(width)}
      />
    </div>
  );
}

function SidebarMenuSub({ className, ...props }: React.ComponentProps<"ul">) {
  return (
    <ul
      data-slot="sidebar-menu-sub"
      data-sidebar="menu-sub"
      // eslint-disable-next-line spacing/no-adhoc-spacing -- KEPT: mx-3.5 indents the sub-list (and its border-l) under the parent row's icon; the parent is the shared SidebarMenuItem li, which cannot carry padding for only the rows that hold a sub-list
      className={cn(
        "mx-3.5 flex min-w-0 translate-x-px flex-col gap-xs border-l border-sidebar-border px-sm py-2xs group-data-[collapsible=icon]:hidden",
        className,
      )}
      {...props}
    />
  );
}

function SidebarMenuSubItem({
  className,
  ...props
}: React.ComponentProps<"li">) {
  return (
    <li
      data-slot="sidebar-menu-sub-item"
      data-sidebar="menu-sub-item"
      className={cn("group/menu-sub-item relative", className)}
      {...props}
    />
  );
}

function SidebarMenuSubButton({
  render,
  size = "md",
  isActive = false,
  className,
  ...props
}: useRender.ComponentProps<"a"> &
  React.ComponentProps<"a"> & {
    size?: "sm" | "md";
    isActive?: boolean;
  }) {
  return useRender({
    defaultTagName: "a",
    props: mergeProps<"a">(
      {
        className: cn(
          "flex h-7 min-w-0 -translate-x-px items-center gap-sm overflow-hidden rounded-md px-sm text-sidebar-foreground group-data-[collapsible=icon]:hidden hover:bg-sidebar-accent hover:text-sidebar-accent-foreground focus-ring active:bg-sidebar-accent active:text-sidebar-accent-foreground disabled:pointer-events-none disabled:opacity-50 aria-disabled:pointer-events-none aria-disabled:opacity-50 data-[size=md]:text-body data-[size=sm]:text-caption data-active:bg-sidebar-active data-active:text-sidebar-active-foreground [&>span:last-child]:truncate [&>svg]:size-4 [&>svg]:shrink-0 [&>svg]:text-sidebar-accent-foreground",
          className,
        ),
      },
      props,
    ),
    render,
    state: {
      slot: "sidebar-menu-sub-button",
      sidebar: "menu-sub-button",
      size,
      active: isActive,
    },
  });
}

export {
  Sidebar,
  SidebarFooter,
  SidebarGroup,
  SidebarGroupAction,
  SidebarGroupContent,
  SidebarGroupLabel,
  SIDEBAR_HEADING_CLASS,
  SidebarHeader,
  SidebarInput,
  SidebarInset,
  SidebarMenu,
  SidebarMenuAction,
  SidebarMenuBadge,
  SidebarMenuButton,
  SidebarMenuItem,
  SidebarMenuSkeleton,
  SidebarMenuSub,
  SidebarMenuSubButton,
  SidebarMenuSubItem,
  SidebarProvider,
  SidebarRail,
  SidebarSeparator,
  SidebarTrigger,
  useSidebar,
  useInSidebarPanel,
  useSidebarRailForm,
};
