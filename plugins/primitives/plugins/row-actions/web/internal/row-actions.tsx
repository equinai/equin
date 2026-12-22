import {
  createContext,
  Fragment,
  useCallback,
  useContext,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type CSSProperties,
  type ReactNode,
  type RefObject,
} from "react";
import {
  Button,
  cn,
  ControlSizeProvider,
  Popover,
  PopoverContent,
  PopoverTrigger,
  SURFACE_LEVELS,
  WithTooltip,
} from "@plugins/primitives/plugins/css/plugins/ui-kit/web";
import {
  Pin,
  type PinAnchor,
} from "@plugins/primitives/plugins/css/plugins/pin/web";
import { PopupOpenScope } from "@plugins/primitives/plugins/overlay/plugins/popup-open/web";
import {
  insetClass,
  Stack,
} from "@plugins/primitives/plugins/css/plugins/spacing/web";
import { focusElement } from "@plugins/primitives/plugins/dom/plugins/scroll-reveal/web";
import {
  layoutWidthPx,
  useResizeObserver,
} from "@plugins/primitives/plugins/dom/plugins/element-size/web";
import { useIsTouch } from "@plugins/primitives/plugins/dom/plugins/input-mode/web";
import { Text } from "@plugins/primitives/plugins/css/plugins/text/web";
import { PanelRowsForm } from "@plugins/primitives/plugins/action-presentation/plugins/action-form/web";
import { createPortal } from "@plugins/primitives/plugins/dom/plugins/focus-group/plugins/boundary/web";
import { symbol } from "@plugins/ui/plugins/icons/core";
import { Icon } from "@plugins/ui/plugins/icons/web";
import {
  ANCHOR_SELECTOR,
  joinRowMenu,
  rowMenuRole,
  setRowMenuGuests,
  subscribeRowMenu,
  type RowMenuMember,
} from "./long-press-menus";

const foldedIcon = symbol("more-vert");

/**
 * The largest share of its row a pinned cluster may cover. A pinned cluster
 * overlays the row's trailing edge, so on a narrow row its buttons would sit
 * over the row's own content — the label the user clicks, double-clicks to
 * rename, drags by. Past this share it folds into one trigger opening the
 * same buttons in a popover, so the row keeps the rest whatever its width.
 */
const FOLD_SHARE = 0.4;

/**
 * Apply to the row element whose **hover** should reveal its {@link RowActions}.
 * Establishes the `row-actions` hover group the cluster reacts to — the primitive
 * brings its **own** group rather than piggybacking on whatever group the row
 * already carries (e.g. the sidebar's `group/menu-item`), so it stays
 * group-name-agnostic. Hover is all this group carries: focus is scoped to the
 * cluster's own subtree instead (see `revealClasses`), so a click landing on
 * something inside the row cannot pin its actions. `relative` is included so a
 * pinned cluster anchors to this row; harmless on rows that are already
 * positioned.
 *
 * ```tsx
 * <SidebarMenuItem className={rowActionsAnchor}>
 *   <SidebarMenuButton>…</SidebarMenuButton>
 *   <RowActions>
 *     <IconButton icon={MdClose} label="Close" onClick={…} />
 *   </RowActions>
 * </SidebarMenuItem>
 * ```
 */
export const rowActionsAnchor = "group/row-actions relative";

/** What can take keyboard focus by itself — the question "can Tab land inside
 *  this row before it reaches the actions?". */
const FOCUS_STOP =
  'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"]), [contenteditable=""], [contenteditable="true"]';

/** The row-side signals that the user is reaching for this row: the pointer is
 *  on it (`pointerover` bubbles from every child; `pointermove` covers a row
 *  that mounted under a resting pointer, which gets no `over`), or focus
 *  entered it. */
const INTENT_EVENTS = ["pointerover", "pointermove", "focusin"] as const;

/**
 * Coupled opacity↔pointer-events reveal, keyed on the primitive's own
 * `group/row-actions`. Hidden is always BOTH `opacity-0` AND
 * `pointer-events-none`, so the invisible cluster never intercepts clicks on the
 * row beneath it. `select-none` is unconditional: action buttons are chrome, never
 * selectable content, so the cluster stays out of any text-selection range (Ctrl+A
 * or drag) over the row. Revealed on row hover, on keyboard focus INSIDE the
 * cluster, and — via `PopupOpenScope` below — while a popup launched from inside
 * the cluster is open, so an open menu never hangs off an invisible trigger.
 * Group names must be literal for Tailwind's JIT, so this lives as a static
 * string rather than an interpolated group.
 *
 * The focus half is `has-[:focus-visible]`, and both parts of that are
 * load-bearing:
 *
 * - **`has-[…]`, not `group-…/row-actions`**, asks the focus question about the
 *   CLUSTER rather than the row. `:has()` matches descendants only, and these
 *   classes ride the outermost node the primitive renders (the `Pin`, or the
 *   `Stack` when `pin={null}`), which contains exactly the action
 *   buttons — so nothing in the row body can satisfy it. Keying on the row is
 *   what pinned the cluster after an ordinary click: clicking a row puts focus
 *   somewhere inside it on every surface (a collapsible card's toggle, a
 *   `tabIndex={-1}` select-scope div, an inline file link, a tree chevron, the
 *   row's own primary button), so the actions stayed on screen after the pointer
 *   left.
 * - **`:focus-visible`, not `:focus`**, keeps the reveal keyboard-only. Chromium
 *   does not mark a mouse-clicked button as focus-visible, so clicking an action
 *   no longer pins its own cluster either; a Tab keypress always sets it, so
 *   keyboard reach is preserved. This is already the app's spelling for keyboard
 *   reach — see `tree/web/internal/tree-row-chrome.tsx:102`, the three
 *   `ui/tree-disclosure` variants, and workflows' sidebar label action.
 */
const revealClasses =
  "opacity-0 pointer-events-none select-none transition-opacity " +
  "group-hover/row-actions:opacity-100 group-hover/row-actions:pointer-events-auto " +
  "has-[:focus-visible]:opacity-100 has-[:focus-visible]:pointer-events-auto";

interface RowActionsCommonProps {
  children: ReactNode;
  /** Keep the cluster always visible instead of revealing on row hover. */
  alwaysVisible?: boolean;
  /**
   * What a hover-revealed cluster becomes on touch, where nothing hovers:
   * `"menu"` (default) — nothing at rest; a long-press on its row opens its
   * buttons as the row's menu (a sheet on a phone), or, while its row is
   * the one selected in a list's selection mode, they are drawn in the
   * selection bar ({@link RowActionsRelay}); `"show"` — its buttons, at
   * rest, as `alwaysVisible`. `"show"` is for a cluster that is ONE main verb
   * (a card's primary Play), which hiding behind a long-press would bury.
   */
  onTouch?: "menu" | "show";
  /**
   * Placement classes for the host's OWN layout — `ml-auto`, `shrink-0`,
   * `justify-end`. The host owns WHERE the cluster sits in its row; the
   * primitive owns everything else about it. Merged (tailwind-merge) onto the
   * outermost node, which is also the node the reveal rides.
   */
  className?: string;
  /**
   * `"float"` — the cluster draws on its own small float-surface chip
   * (`SURFACE_LEVELS.float`: glass, outline, shadow), for a cluster that sits
   * over a picture rather than over its row's own text (a gallery card's
   * cover). The chip replaces the pinned scrim (there is no row tint under a
   * picture to dissolve into), and it **collapses when no control renders** in
   * it — an at-rest arm whose actions all rest elsewhere for this row draws
   * nothing, not an empty glass pill. Omitted ⇒ bare buttons (and, pinned, the
   * row's `--scrim`).
   */
  chrome?: "float";
}

/** The float chip: the float surface around the buttons, hidden while it
 *  holds no control. `:has()` asks for a control rather than for `:empty`,
 *  because a slot wraps each contribution in layout-neutral boxes that stay
 *  even when the contribution renders nothing. */
const FLOAT_CHIP = cn(
  SURFACE_LEVELS.float,
  "p-2xs not-has-[button,a[href],input]:hidden",
);

/**
 * `pin` and `float` are a discriminated pair, not two free booleans: a pinned
 * cluster is out of flow by definition, so only an UNPINNED cluster can take
 * part in a text flow, and the type is what says so.
 */
export type RowActionsProps = RowActionsCommonProps &
  (
    | {
        /** Where to pin the cluster relative to its `rowActionsAnchor` row.
         *  Defaults to the right edge (`"right"`). */
        pin?: PinAnchor;
        float?: never;
      }
    | {
        /** Render the cluster inline instead of absolutely positioning it —
         *  inside an existing trailing flex slot, or a reserved grid track. */
        pin: null;
        /** Float the cluster at the inline end of a text flow (a headerless
         *  transcript turn): the prose wraps around it instead of running under
         *  it. Its box is held whether or not it is revealed, so revealing it
         *  never reflows the text. Place it BEFORE the prose it sits beside. */
        float?: boolean;
        /**
         * The in-flow cluster's box, in xs controls (`--control-height-xs`
         * each): its minimum inline size, and — unless `float`, which is one
         * text line tall — its minimum block size is one control. Declaring
         * it is what lets an in-flow hover cluster wait for its row to be
         * reached like a pinned one: until then a placeholder holds the SAME
         * box (same element, classes and min size, no children), so mounting
         * the buttons changes no geometry — no reflow of the prose wrapping
         * around a float, no shift in a header.
         *
         * An upper bound, not a count: the buttons sit at the box's inline
         * end, and content wider than the reserve grows the box once revealed
         * (the one reflow this cannot rule out). Omitted ⇒ the box is the
         * content, so the cluster mounts at once, as before.
         */
        reserve?: number;
      }
  );

/**
 * The hover-revealed action cluster for a list/tree/sidebar row. Holds one or
 * more `IconButton` (`primitives/icon-button`) — the cluster sizes them itself
 * via `ControlSizeProvider size="xs"`, so an action button is an ordinary
 * `IconButton` and this plugin has no button of its own. Anchor it inside a row
 * carrying {@link rowActionsAnchor}; the actions fade in on row hover (and on
 * keyboard focus reaching a button inside the cluster), with the
 * opacity↔pointer-events coupling owned here so a hidden action is never a live
 * click-target.
 *
 * Owning no button is what keeps this plugin BELOW `icon-button` in the plugin
 * graph, which is what lets `css/row` — a layout primitive — compose it. An
 * alias for "the button that goes in here" would drag `icon-button` (and
 * through it `action-presentation`) into every consumer of `Row`.
 *
 * The reveal is **opacity only** — the cluster is pinned (or, in flow, holds a
 * box that does not depend on whether it is revealed), so its geometry is
 * identical hovered or not. That is load-bearing, not
 * an optimization: a menu launched from inside the cluster anchors to it, so a
 * reveal that changed layout would slide the open menu sideways the moment the
 * pointer left the row.
 */
export function RowActions(rawProps: RowActionsProps) {
  // On touch nothing hovers, so a hover-revealed cluster would never show:
  // its row's long-press opens it as a menu (or, the row selected alone in
  // selection mode, the selection bar draws it) — or, asked with
  // `onTouch="show"`, it is simply drawn at rest.
  const touch = useIsTouch();
  const relay = useContext(RelayContext);
  const props =
    touch && rawProps.onTouch === "show" && !rawProps.alwaysVisible
      ? { ...rawProps, alwaysVisible: true }
      : rawProps;
  const menuOnTouch = touch && !props.alwaysVisible;
  // A PINNED, hover-revealed cluster can wait: it is out of flow, so whether
  // its buttons exist changes no geometry. So can an in-flow one that declares
  // its box (`reserve`): a placeholder holds that box until the row is
  // reached. An in-flow cluster without one sizes its track by its content,
  // and an `alwaysVisible` one is on screen at rest — both mount at once.
  // A float chip (`chrome="float"`) sits over a picture, not in a track, so
  // it may wait too, pinned or not: nothing lays out around it.
  const reserve = props.pin === null ? props.reserve : undefined;
  const deferrable =
    !props.alwaysVisible &&
    !menuOnTouch &&
    (props.pin !== null || props.chrome === "float" || reserve !== undefined);
  const [sentinelRef, reached] = useRowReached(deferrable);
  // Where keyboard focus that landed on the placeholder goes once the buttons
  // exist: the first one when Tab came from before it, the last on Shift+Tab.
  const handoffRef = useRef<"first" | "last" | null>(null);
  if (menuOnTouch) {
    if (relay !== null)
      return <RelayedActions target={relay}>{props.children}</RelayedActions>;
    return (
      <LongPressActions
        pin={props.pin === undefined ? "right" : props.pin}
        placement={props.className}
      >
        {props.children}
      </LongPressActions>
    );
  }
  if (deferrable && !reached) {
    if (reserve === undefined) return <span ref={sentinelRef} hidden />;
    return (
      <ReservedPlaceholder
        sentinelRef={sentinelRef}
        handoffRef={handoffRef}
        float={props.float ?? false}
        reserve={reserve}
        placement={props.className}
      />
    );
  }
  return <RowActionsCluster {...props} handoffRef={handoffRef} />;
}

/**
 * Where a touch cluster draws its buttons instead of opening them by a
 * long-press: `null` (the default) — nowhere, the long-press opens them.
 * A list in selection mode provides its selection bar's slot around the one
 * selected row ({@link RowActionsRelay}), so that row's own actions are the
 * bar's, as in an Android contextual action bar.
 */
const RelayContext = createContext<HTMLElement | null>(null);

/**
 * Draw every touch cluster inside into `target` (portalled), instead of
 * behind its row's long-press — `null` puts them back. For a selection bar
 * showing the actions of the one row selected: the host wraps that row
 * (multi-select's `SelectionActionsRelay` does). Touch only: off touch the
 * clusters reveal on hover as ever, and `alwaysVisible` ones stay in place.
 */
export function RowActionsRelay({
  target,
  children,
}: {
  target: HTMLElement | null;
  children: ReactNode;
}): ReactNode {
  return <RelayContext value={target}>{children}</RelayContext>;
}

/** A touch cluster drawn in its relay's target: the buttons, at the host's
 *  size, guarded like the cluster (React events bubble through the portal to
 *  the row). A {@link RowActionsMenu} among them draws its own `⋯`. */
function RelayedActions({
  target,
  children,
}: {
  target: HTMLElement;
  children: ReactNode;
}): ReactNode {
  return createPortal(
    <Stack
      direction="row"
      gap="none"
      align="center"
      data-relayed-actions=""
      onClick={(e) => e.stopPropagation()}
      onPointerDown={(e) => e.stopPropagation()}
    >
      {/* Not relayed again: a popover an action opens holds clusters of
          its own, which are not the selected row's. */}
      <RelayContext value={null}>{children}</RelayContext>
    </Stack>,
    target,
  );
}

/**
 * A touch cluster at rest: nothing drawn — a visually hidden "Actions"
 * trigger (a screen reader's and a keyboard's way in) at the cluster's place,
 * and the row's long-press opening the same menu the `⋯` opened. A cluster
 * with no `rowActionsAnchor` row above it has no long-press to open by, so
 * it keeps a visible `⋯` (never unreachable).
 */
function LongPressActions({
  pin,
  placement,
  children,
}: {
  pin: PinAnchor | null;
  placement: string | undefined;
  children: ReactNode;
}): ReactNode {
  const inner = (
    <Stack
      direction="row"
      gap="none"
      align="center"
      onClick={(e) => e.stopPropagation()}
      onPointerDown={(e) => e.stopPropagation()}
      className={cn(CLUSTER_TONE, pin === null && placement)}
    >
      <ControlSizeProvider size="xs">
        <FoldedActions opensOn="long-press">{children}</FoldedActions>
      </ControlSizeProvider>
    </Stack>
  );
  if (pin === null) return inner;
  return (
    <Pin to={pin} offset="xs" className={placement}>
      {inner}
    </Pin>
  );
}

/**
 * The cluster's resting TONE, as it owns their size: every action in it is
 * muted at rest and full strength on hover (ghost's own hover), whatever text
 * the cluster happens to sit beside — a ghost button has no colour of its own
 * and would otherwise inherit the prose's. On the placeholder too, so the
 * held box and the mounted one carry the same classes.
 */
const CLUSTER_TONE = "text-muted-foreground";

/** The reserved box's size, shared by the placeholder and the mounted cluster
 *  so the two cannot disagree. Inline style: the size is a runtime count. */
function reserveStyle(reserve: number, float: boolean): CSSProperties {
  return {
    minInlineSize: `calc(${reserve} * var(--control-height-xs))`,
    // A float is exactly one text line tall (`h-lh`); any other in-flow box
    // is at least one control tall, so an empty cluster (every contribution
    // rendered nothing) holds the height a mounted button gives it.
    ...(float ? {} : { minBlockSize: "var(--control-height-xs)" }),
  };
}

/** The outermost node's classes for an in-flow cluster — placeholder and
 *  mounted cluster alike. */
function inFlowClass(float: boolean, outer: string | undefined): string {
  return float
    ? cn("float-right h-lh", insetClass({ l: "sm" }), outer)
    : cn(outer);
}

/**
 * Stands in for a reserved in-flow cluster until its row is reached: the same
 * `Stack` with the same classes and reserved size, holding nothing. It is a
 * focus stop of its own, in the cluster's place in the tab sequence — so a row
 * with no other control (plain prose) still defers, and Tab landing here
 * mounts the cluster (the row's `focusin`) and hands focus on to its first
 * button (its last, coming back with Shift+Tab). In an `inert` stand-in row it
 * takes no focus, exactly as the buttons would not.
 */
function ReservedPlaceholder({
  sentinelRef,
  handoffRef,
  float,
  reserve,
  placement,
}: {
  sentinelRef: RefObject<HTMLElement | null>;
  handoffRef: RefObject<"first" | "last" | null>;
  float: boolean;
  reserve: number;
  placement: string | undefined;
}) {
  return (
    <Stack
      ref={sentinelRef}
      direction="row"
      gap="none"
      align="center"
      justify="end"
      tabIndex={0}
      aria-label="Actions"
      onFocus={(e) => {
        const from = e.relatedTarget;
        handoffRef.current =
          from instanceof Node &&
          e.currentTarget.compareDocumentPosition(from) &
            Node.DOCUMENT_POSITION_FOLLOWING
            ? "last"
            : "first";
      }}
      className={cn(
        CLUSTER_TONE,
        inFlowClass(float, cn(revealClasses, placement)),
      )}
      style={reserveStyle(reserve, float)}
    />
  );
}

/**
 * Whether a pinned cluster must fold: its buttons, side by side, would cover
 * more than {@link FOLD_SHARE} of its row. Measured before paint on every
 * resize of the cluster or its row (a narrowing column, a contribution that
 * renders late), so the frame that narrows a row is the one that folds it.
 * The buttons' width is read while they are unfolded and kept while folded —
 * folded, the cluster is one trigger wide, so a button that appears in the
 * popover is not counted until the next unfold — and it unfolds once the row
 * has room for them again. Both are layout widths (`layoutWidthPx`):
 * fractional, so the same exact widths always give the same verdict, and
 * untransformed, so a row mid-fold motion reads its laid-out width.
 */
function useFoldsToFit(
  clusterRef: RefObject<HTMLElement | null>,
  enabled: boolean,
): boolean {
  const [folded, setFolded] = useState(false);
  const unfoldedWidth = useRef(0);
  const measure = () => {
    const cluster = clusterRef.current;
    const anchor = cluster?.closest(ANCHOR_SELECTOR);
    if (!cluster || !(anchor instanceof HTMLElement)) return;
    if (!folded) unfoldedWidth.current = layoutWidthPx(cluster);
    const fold = unfoldedWidth.current > layoutWidthPx(anchor) * FOLD_SHARE;
    if (fold !== folded) setFolded(fold);
  };
  useResizeObserver(
    () => {
      const cluster = enabled ? clusterRef.current : null;
      const anchor = cluster?.closest(ANCHOR_SELECTOR);
      return cluster && anchor ? [cluster, anchor] : null;
    },
    measure,
    { beforePaint: true, deps: [enabled, folded] },
  );
  return enabled && folded;
}

/** What a {@link RowActionsMenu} inside a folded `⋯` reads: the line under
 *  the buttons it is drawn into, and how to close the `⋯`. `null` outside a
 *  fold — the menu then draws nothing. */
interface FoldedMenu {
  slot: HTMLElement | null;
  close: () => void;
  /** Bumped on every open, so the entries start fresh each time (the
   *  popover keeps its content mounted while closed). */
  generation: number;
}
const FoldedMenuContext = createContext<FoldedMenu | null>(null);

/**
 * Entries only a folded `⋯` carries, listed on a line under its buttons —
 * text rows (`Edit Title`), not icons. Put it among the cluster's children,
 * anywhere: inside a fold it is drawn under the buttons (a portal into the
 * fold's menu line, so React events still bubble through the cluster) and
 * handed `close` (an entry that finishes its job closes the `⋯`). Its
 * entries remount on every open, so one left half-done starts over.
 * In a cluster that does not fold (`alwaysVisible`, `onTouch="show"`) it
 * draws a `⋯` of its own opening just its entries — never unreachable.
 *
 * For what the row offers elsewhere by a gesture touch lacks — a field's
 * hover pencil — so a host passes it only where that gesture is gone
 * (`useIsTouch()`); a narrow desktop row folding to fit never shows it.
 */
export function RowActionsMenu({
  children,
}: {
  children: (close: () => void) => ReactNode;
}): ReactNode {
  const fold = useContext(FoldedMenuContext);
  if (fold === null) {
    return (
      <FoldedActions>
        <RowActionsMenu>{children}</RowActionsMenu>
      </FoldedActions>
    );
  }
  if (fold.slot === null) return null;
  return <MenuLine fold={{ ...fold, slot: fold.slot }}>{children}</MenuLine>;
}

/** The entries, portalled into the fold's menu line (always a portal: the
 *  caller mounts this only once the line exists). */
function MenuLine({
  fold,
  children,
}: {
  fold: FoldedMenu & { slot: HTMLElement };
  children: (close: () => void) => ReactNode;
}): ReactNode {
  return createPortal(
    <Fragment key={fold.generation}>{children(fold.close)}</Fragment>,
    fold.slot,
  );
}

/**
 * A folded cluster: one trigger in the cluster's place, opening the same
 * buttons in a popover — ONE instance of each, moved, never drawn twice. The
 * popover's content is a portal, but React events still bubble to the row
 * through it, so it stops a press exactly as the cluster does. An open
 * popover holds the cluster revealed (`PopupOpenScope`), and so does any
 * popup an action opens from inside it. A {@link RowActionsMenu} among the
 * children lists its entries on a line under the buttons.
 *
 * On touch the actions are labelled rows, one under the other (their `row`
 * form, `PanelRowsForm` — an `IconButton` draws itself as its icon and
 * label): no tooltip names an icon under a finger, and on a phone the
 * popover is a full-width sheet, where a strip of bare icons read as an
 * empty sheet. A widget with no row form (an error mark) draws as itself.
 * Off touch (a narrow row folding to fit) they stay the strip of icons, each
 * named by its tooltip.
 */
function FoldedActions({
  children,
  opensOn = "trigger",
}: {
  children: ReactNode;
  /** `"long-press"` — the trigger is visually hidden and the row's
   *  long-press opens the menu (a touch cluster at rest); a row with no
   *  `rowActionsAnchor` keeps the visible trigger. Several such clusters on
   *  one row make one menu (`long-press-menus.ts`): the first leads, the
   *  others draw their buttons into it. */
  opensOn?: "trigger" | "long-press";
}) {
  const touch = useIsTouch();
  const [open, setOpen] = useState(false);
  const triggerRef = useRef<HTMLElement | null>(null);
  // The row a long-press cluster joined: `undefined` until measured, `null`
  // when it has none.
  const [anchor, setAnchor] = useState<Element | null | undefined>(undefined);
  const [generation, setGeneration] = useState(0);
  const [slot, setSlot] = useState<HTMLElement | null>(null);
  const [guests, setGuests] = useState<HTMLElement | null>(null);
  const menu = useMemo(
    (): FoldedMenu => ({ slot, close: () => setOpen(false), generation }),
    [slot, generation],
  );
  const onOpenChange = (next: boolean) => {
    if (next) setGeneration((g) => g + 1);
    setOpen(next);
  };
  const member = useMemo(
    (): RowMenuMember => ({
      open: () => {
        setGeneration((g) => g + 1);
        setOpen(true);
      },
    }),
    [],
  );
  useLayoutEffect(() => {
    if (opensOn !== "long-press") return;
    const found = triggerRef.current?.closest(ANCHOR_SELECTOR) ?? null;
    setAnchor(found);
    if (found === null) return;
    return joinRowMenu(found, member);
  }, [opensOn, member]);
  const joined = anchor ?? null;
  const subscribe = useCallback(
    (listener: () => void) => subscribeRowMenu(joined, listener),
    [joined],
  );
  const readRole = () => rowMenuRole(joined, member);
  // The static render never joins a row: the same answer (it leads).
  const role = useSyncExternalStore(subscribe, readRole, readRole);
  useLayoutEffect(() => {
    if (joined !== null && role.leads) setRowMenuGuests(joined, member, guests);
  }, [joined, role.leads, guests, member]);
  const hidden = opensOn === "long-press" && anchor !== null;
  if (opensOn === "long-press" && joined !== null && !role.leads) {
    // Another cluster leads this row's menu: these buttons are drawn in it.
    return (
      <>
        <span
          ref={(el) => {
            triggerRef.current = el;
          }}
          hidden
        />
        {role.guests === null
          ? null
          : createPortal(
              <Stack
                direction={touch ? "col" : "row"}
                gap="none"
                align={touch ? "stretch" : "center"}
                onClick={(e) => e.stopPropagation()}
                onPointerDown={(e) => e.stopPropagation()}
              >
                <ControlSizeProvider size="xs">
                  {touch ? <PanelRowsForm>{children}</PanelRowsForm> : children}
                </ControlSizeProvider>
              </Stack>,
              role.guests,
            )}
      </>
    );
  }
  // A cluster's contributions may all render nothing for this row; a touch
  // `⋯` (always drawn, its buttons unseen until it opens) then says so
  // instead of opening an empty chip.
  const trigger = (
    <PopoverTrigger
      render={
        <Button
          ref={(el) => {
            triggerRef.current = el;
          }}
          variant="ghost"
          aspect="icon"
          aria-label="Actions"
          // Visually hidden while the row's long-press opens it — still the
          // keyboard's and a screen reader's way to the row's actions.
          // Important: it must win over the button's own box size.
          className={hidden ? "sr-only!" : undefined}
        >
          <Icon icon={foldedIcon} />
        </Button>
      }
    />
  );
  return (
    // The popup's pieces, written out rather than through `InlinePopover`:
    // that host draws a surface part, and the surface parts are built on
    // this plugin (a card's header actions), so it cannot be imported here.
    <Popover open={open} onOpenChange={onOpenChange}>
      {hidden ? (
        trigger
      ) : (
        <WithTooltip content="Actions">{trigger}</WithTooltip>
      )}
      <PopoverContent side="bottom" align="end" width="snug" layout="capsule">
        <Stack
          gap="none"
          align="stretch"
          className={CLUSTER_TONE}
          data-folded-actions=""
          onClick={(e) => e.stopPropagation()}
          onPointerDown={(e) => e.stopPropagation()}
          // Typing in an entry (a field's editor) must not reach the row
          // either: React bubbles through the portal, and a card or tile opens
          // on Enter / Space and roves on the arrows. Escape still travels, so
          // the popover's dismissal sees it.
          onKeyDown={(e) => {
            if (e.key !== "Escape") e.stopPropagation();
          }}
        >
          <Stack
            direction={touch ? "col" : "row"}
            gap="none"
            align={touch ? "stretch" : "center"}
          >
            <FoldedMenuContext.Provider value={menu}>
              <ControlSizeProvider size="xs">
                {touch ? <PanelRowsForm>{children}</PanelRowsForm> : children}
              </ControlSizeProvider>
            </FoldedMenuContext.Provider>
            {/* The row's other clusters (long-press menu), drawn in here. */}
            <Stack
              ref={setGuests}
              direction={touch ? "col" : "row"}
              gap="none"
              align={touch ? "stretch" : "center"}
              className="empty:hidden"
            />
            <Text
              variant="caption"
              tone="muted"
              className={cn(
                insetClass({ x: "xs" }),
                "[[data-folded-actions]:has(button,a[href],input)_&]:hidden",
              )}
            >
              No actions
            </Text>
          </Stack>
          <div
            ref={setSlot}
            data-row-actions-menu=""
            className="empty:hidden"
          />
        </Stack>
      </PopoverContent>
    </Popover>
  );
}

/**
 * Has the user reached for the row this cluster sits in? A hover-revealed
 * cluster is invisible and inert until then, so mounting its buttons is
 * deferred to that moment: a list mounts N rows at once (a group unfolding, a
 * page of results), and each cluster is a handful of buttons with their
 * tooltips — the bulk of what a row costs to mount, for affordances nobody can
 * see yet.
 *
 * Reached means: the pointer is over the row (`:hover` already, or any of
 * {@link INTENT_EVENTS} on the anchor), or focus entered it. The focus half is
 * what keeps keyboard reach: Tab lands on the row's own control first, which
 * mounts the cluster just after it in the sequence. A row with NO focus stop of
 * its own (a plain container row) gives Tab nothing to land on before the
 * actions, so it is reached at once — exactly the eager cluster it always had.
 * So is a cluster with no anchor above it: nothing would ever arm it.
 *
 * Once reached, always reached: the cluster stays mounted (a popup opened from
 * it, a tooltip mid-fade), never torn down when the pointer leaves.
 */
function useRowReached(
  deferrable: boolean,
): [RefObject<HTMLElement | null>, boolean] {
  const sentinelRef = useRef<HTMLElement>(null);
  const [reached, setReached] = useState(false);
  useLayoutEffect(() => {
    if (!deferrable || reached) return;
    const anchor = sentinelRef.current?.closest(ANCHOR_SELECTOR);
    if (
      !(anchor instanceof HTMLElement) ||
      anchor.matches(":hover") ||
      anchor.querySelector(FOCUS_STOP) === null
    ) {
      setReached(true);
      return;
    }
    const reach = () => setReached(true);
    for (const type of INTENT_EVENTS)
      anchor.addEventListener(type, reach, { passive: true });
    return () => {
      for (const type of INTENT_EVENTS) anchor.removeEventListener(type, reach);
    };
  }, [deferrable, reached]);
  return [sentinelRef, reached];
}

/**
 * A pinned cluster whose actions all render nothing for this row is not drawn:
 * its scrim would fade the row's content on hover with no button to show.
 */
const DRAWS_NOTHING_HIDDEN =
  "not-has-[button,a,svg,img,[role],[tabindex]]:hidden";

function RowActionsCluster(
  props: RowActionsProps & {
    handoffRef: RefObject<"first" | "last" | null>;
  },
) {
  const {
    children,
    pin = "right",
    alwaysVisible = false,
    chrome,
    className: placement,
    handoffRef,
  } = props;
  const float = props.pin === null && (props.float ?? false);
  const reserve = props.pin === null ? props.reserve : undefined;
  const clusterRef = useRef<HTMLElement>(null);
  // Focus that landed on the placeholder moves on into the buttons, which
  // replaced it in the tab sequence. Each candidate is tried in turn: one the
  // layout hides (an empty overflow `⋯`) does not take focus.
  useLayoutEffect(() => {
    const to = handoffRef.current;
    handoffRef.current = null;
    const root = clusterRef.current;
    if (to === null || root === null) return;
    const stops = [...root.querySelectorAll<HTMLElement>(FOCUS_STOP)];
    if (to === "last") stops.reverse();
    for (const stop of stops) {
      focusElement(stop, { reveal: false });
      if (document.activeElement === stop) return;
    }
  }, [handoffRef]);
  // Only a pinned, scrimmed cluster overlays its row's content: an in-flow
  // one has its own box, and a float chip sits over a picture.
  const folded = useFoldsToFit(clusterRef, pin !== null && chrome !== "float");
  const cluster = (className?: string, style?: CSSProperties) => (
    <Stack
      ref={clusterRef}
      direction="row"
      gap="none"
      align="center"
      justify={reserve === undefined ? undefined : "end"}
      style={style}
      // Pressing an action must not reach the row: a click would fire the row's
      // own onSelect (navigating away from whatever the action just did), and a
      // pointerdown would arm a whole-row drag source (tree rows are dragged by
      // their body, with no grip handle). It sits on the BUTTON cluster, not on
      // the pin, so a click on the scrim's fade margin still falls through to
      // the row — that margin is row, not affordance.
      onClick={(e) => e.stopPropagation()}
      onPointerDown={(e) => e.stopPropagation()}
      className={cn(CLUSTER_TONE, chrome === "float" && FLOAT_CHIP, className)}
    >
      <ControlSizeProvider size="xs">
        {folded ? <FoldedActions>{children}</FoldedActions> : children}
      </ControlSizeProvider>
    </Stack>
  );
  // `mask` paints the row's own `--scrim` under the cluster with a gradient ramp
  // on its inner edge: a pinned cluster overlays whatever the row already renders
  // there (a trailing badge, a long label), and without the scrim the two sets of
  // glyphs interleave. An `alwaysVisible` cluster is still pinned by the caller's
  // choice of `pin`, so it needs the scrim just as much.
  //
  // The reveal therefore rides the OUTERMOST node — the pin, when there is one.
  // The scrim is opaque, so a cluster that faded while its own backdrop stayed
  // painted would hide the row's trailing content at rest instead of only while
  // revealed, and the backdrop would sit over the row as a live click-target.
  return (
    <PopupOpenScope>
      {(popupOpen) => {
        const reveal = alwaysVisible
          ? undefined
          : // `cn` (tailwind-merge), not concatenation: the held state must WIN
            // over `opacity-0`, and merge order is what decides that.
            cn(revealClasses, popupOpen && "opacity-100 pointer-events-auto");
        // The outermost node carries both the reveal and the host's placement
        // classes, for the same reason: it is the one node that exists in every
        // configuration, so neither can end up on an inner node that fades or
        // moves independently of the box the user actually sees.
        const outer = cn(reveal, placement);
        if (pin !== null) {
          // A float chip brings its own backdrop, so the pin paints no scrim.
          return (
            <Pin
              to={pin}
              offset="xs"
              mask={chrome !== "float"}
              className={cn(DRAWS_NOTHING_HIDDEN, outer)}
            >
              {cluster()}
            </Pin>
          );
        }
        // Floated: the float and its start gutter ride the outermost node with
        // the reveal, so the held box and the visible buttons are the same box.
        // `h-lh`: the float is exactly ONE text line tall, its buttons centred
        // on it (taller xs buttons overflow it symmetrically). Any taller and
        // the buttons sit below the first line's centre, and the second line
        // wraps around the float too — the cluster reads as spanning two rows.
        return cluster(
          inFlowClass(float, outer),
          reserve === undefined ? undefined : reserveStyle(reserve, float),
        );
      }}
    </PopupOpenScope>
  );
}
