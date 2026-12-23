import type { PluginDefinition } from "@plugins/framework/plugins/web-sdk/core";
import { Core } from "@plugins/framework/plugins/web-sdk/core";
import { InputModalityTracker } from "./theme/input-modality";

export { cn } from "./lib/utils";

export {
  isPointerModality,
  keyActivatesFocusedControl,
  trackInputModality,
} from "./theme/input-modality";

export { SURFACE_LEVELS, type SurfaceLevel } from "./theme/surface";

export {
  POPOVER_WIDTH,
  POPOVER_LAYOUT_SURFACE,
  POPOVER_MAX_HEIGHT,
  type PopoverWidth,
  type PopoverLayout,
  type PopoverBody,
  type PopoverMaxHeight,
} from "./theme/popover-width";
export {
  anchorHeightVar,
  anchorWidthVar,
  availableHeightVar,
  availableWidthVar,
} from "./theme/positioner-vars";

export {
  ControlSizeProvider,
  useControlSize,
  iconSizeFor,
  textSizeFor,
  textStepFor,
  buttonTextClassFor,
  controlsGapClassFor,
  type ControlSize,
  type ButtonIconSize,
  type DensityControlled,
} from "./theme/control-size";

export { SingleLineProvider, useSingleLine } from "./theme/single-line";
export {
  SidewaysScrollProvider,
  useSidewaysScroll,
} from "./theme/sideways-scroll";
export { MenuSurfaceProvider, useMenuSurface } from "./theme/menu-surface";

export {
  MENU_ROW,
  MENU_ROW_PAINT,
  MENU_ROW_CHECKED,
  MENU_LABEL,
  MENU_LABEL_PAINT,
  MENU_VALUE,
  MENU_SEPARATOR,
} from "./theme/menu-row";

export {
  Button,
  buttonVariants,
  isPressableVariant,
} from "./components/ui/button";
export type {
  ButtonPropsWithout,
  ButtonVariant,
  PressableVariant,
  PressedLook,
} from "./components/ui/button";
export { ButtonGroup } from "./components/ui/button-group";
export {
  Dialog,
  DialogTrigger,
  DialogClose,
  DialogPortal,
  DialogOverlay,
  DialogContent,
  DialogBar,
  DialogTitle,
  DialogDescription,
} from "./components/ui/dialog";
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
} from "./components/ui/dropdown-menu";
export type { MenuRowAction } from "./components/ui/dropdown-menu";
export { Input } from "./components/ui/input";
export { Textarea } from "./components/ui/textarea";
export type { TextKeepProps } from "./components/ui/text-keep-props";
export {
  PortalThemeScopeProvider,
  usePortalThemeScope,
} from "./components/portal-theme-scope";
export {
  PortalForwardProvider,
  PortalForwardScope,
  usePortalForward,
  usePortalForwardedAttrs,
  useRegionForwardedAttrs,
  type PortalForwardedAttrs,
  type PortalForwardScopeValue,
} from "./components/portal-forward";
export { useScrollFade, type ScrollFade } from "./components/use-scroll-fade";
export {
  OverlayPanel,
  closestOverlayPanel,
  type OverlayPanelProps,
  type OverlayPanelSurface,
} from "./components/overlay-panel";
export {
  Popover,
  PopoverTrigger,
  PopoverContent,
  useHoldPopoverOpen,
} from "./components/ui/popover";
export { popoverAnchorLostSink } from "./components/steady-anchor";
export type { PopoverAnchorLostFault } from "./components/steady-anchor";
export { ScrollArea } from "./components/ui/scroll-area";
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
} from "./components/ui/select";
export { Separator } from "./components/ui/separator";
export {
  Sheet,
  SheetTrigger,
  SheetClose,
  SheetContent,
  SheetHeader,
  SheetFooter,
  SheetTitle,
  SheetDescription,
} from "./components/ui/sheet";
export {
  BottomSheet,
  type BottomSheetLayout,
} from "./components/ui/bottom-sheet";
export {
  DetentSheet,
  type DetentSheetProps,
  type SheetDetent,
} from "./components/ui/detent-sheet";
export type { PhoneForm } from "./components/sheet-form";
export { useCloseFloatingStack } from "./components/sheet-form";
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
  type SidebarToggleGlyph,
  type SidebarToggleIcons,
} from "./components/ui/sidebar";
export {
  railCellFaultSink,
  railCellProps,
  railEmptyProps,
  railSpaceProps,
  SidebarRailCell,
  SidebarRailRegion,
  SidebarRailRule,
  type RailCellFault,
  type SidebarRailRegionForm,
} from "./components/sidebar-rail-cell";
export {
  Tooltip,
  TooltipTrigger,
  TooltipContent,
  TooltipCardContent,
  TooltipProvider,
  WithTooltip,
  hasTooltip,
  type WithTooltipProps,
  type Tooltipped,
  type TooltipSide,
} from "./components/ui/tooltip";
export { usePinOnClick } from "./components/ui/use-pin-on-click";
export { useLongPressOpen } from "./components/ui/use-long-press-open";
export { useControlFocusOpen } from "./components/ui/use-control-focus-open";

export default {
  description:
    'Global UI kit: the cn() class-merge util, the 14 shadcn/ui primitives (on a phone — `useIsPhone()`: a real phone, or a tab in Mobile view — popovers, menus, listboxes and dialogs draw as bottom sheets by themselves: full width, a scrim, a grabber a finger drags down to dismiss, clear of the home bar and lifted by the keyboard; `phone="anchored"` keeps one beside its anchor), BottomSheet (the same sheet used directly for an app panel, modal or not), DetentSheet (a sheet standing on the bottom edge of its box at peek / half / full — dragged between them, the view behind it live, its resting height reported for the padding of a map), the theme/app.css global stylesheet, and the ControlSize affordance-sizing context, and the page\'s input modality (pointer / keyboard) the focus-ring utilities read.',
  contributions: [
    Core.Root({ component: InputModalityTracker, scope: "page" }),
  ],
} satisfies PluginDefinition;
