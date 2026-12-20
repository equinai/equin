import { linkProps } from "@plugins/primitives/plugins/link-gesture/web";
import { TooltipDoc } from "@plugins/primitives/plugins/overlay/plugins/tooltip/web";
import { Bar } from "@plugins/primitives/plugins/bar/web";
import {
  useContext,
  useEffect,
  useMemo,
  useState,
  type MouseEvent,
  type ReactNode,
} from "react";
import type { LinkTarget } from "@plugins/primitives/plugins/link-gesture/core";
import { Icon } from "@plugins/ui/plugins/icons/web";
import { Text } from "@plugins/primitives/plugins/css/plugins/text/web";
import { isChromeGesture } from "@plugins/primitives/plugins/dom/plugins/gesture-origin/web";
import { AdaptiveBar } from "@plugins/primitives/plugins/adaptive-bar/web";
import { ContentScope } from "@plugins/primitives/plugins/select-scope/web";
import { Column } from "@plugins/primitives/plugins/css/plugins/column/web";
import { Line } from "@plugins/primitives/plugins/css/plugins/line/web";
import { Pin } from "@plugins/primitives/plugins/css/plugins/pin/web";
import { Overlay } from "@plugins/primitives/plugins/css/plugins/overlay/web";
import { Surface } from "@plugins/primitives/plugins/css/plugins/surface/web";
import { yieldClass } from "@plugins/primitives/plugins/css/plugins/yield/web";
import { SlotItemLayout } from "@plugins/primitives/plugins/slot-render/web";
import {
  Button,
  cn,
  ControlSizeProvider,
} from "@plugins/primitives/plugins/css/plugins/ui-kit/web";
import { hoverRevealGroup } from "@plugins/primitives/plugins/hover-reveal/web";
import {
  Part,
  type PaneLayout,
  type PartBars,
} from "@plugins/primitives/plugins/css/plugins/surface-parts/web";
import { KeptScrollContent } from "@plugins/primitives/plugins/dom/plugins/auto-scroll/web";
import { PaneScroll } from "./pane-scroll";
import {
  FloatingHeaderScroll,
  FLOATING_HEADER_RULE,
} from "./floating-header-scroll";
import { PaneIconAction } from "./pane-icon-action";
import { PromoteControl, type PaneExpandAction } from "./promote-control";
import { PaneHeaderCell, type PaneHeaderItem } from "./pane-header-item";
import { PaneTitleContext, type PaneTitleValue } from "./pane-title";
import { InsidePaneTitleContext } from "./pane-title-guard";
import {
  useBackDestination,
  usePaneEntry,
  usePaneContentKey,
  usePaneTitle,
  type AnyPane,
  type BackDestination,
} from "../pane";
import { PaneLayoutContext } from "../maximize-context";
import { SurfaceChromeContext } from "../surface-chrome-context";
import { PANE_UNDER_STRIP } from "./pane-under-strip";
import { useReservesFloatingBar } from "../reserves-floating-bar";
import { TopChromeTaken } from "./top-chrome-taken";
import { InPaneHeaderContext, useMarkBandControl } from "./pane-header-band";
import { symbol } from "@plugins/ui/plugins/icons/core";

const closeIcon = symbol("close");
const arrowBackIcon = symbol("arrow-back");

/**
 * Every pane root's floor for the `part-at-text` bands in its body: the pane
 * edge, the header's own inset (density `documentPadX`, `px-chrome-pane`, its
 * lead glyph hung onto it), so a title never moves when the same slot switches
 * between two kinds of pane and a body's bands stand on the header's edge. A
 * `fill` body moves its own floor through the app's theme (density
 * `contentInset`, `parts.css`), never through a prop. A literal class
 * (Tailwind only emits what its scanner sees). `part-owed-floor` says it in
 * the edge protocol's terms (`--part-owed-start` / `-end`: what a box in the
 * body still owes), read from `--pane-inset` on this same box.
 */
const PANE_EDGE_ROOT = "[--pane-inset:var(--document-pad-x)] part-owed-floor";

/**
 * The body of a pane: a `Part.Pane` (`primitives/css/surface-parts`), which
 * `PaneChrome` renders itself, so the pane and its scroller are one spelling.
 * `layout` is required and is the one way a pane says how its body meets the
 * pane edge. The part's scroller is the pane's one scroll, kept across a
 * reload under the name every pane body has, and the part's skin tokens say
 * the distances. The children are the part's body.
 *
 * A state that stands in for the whole body (loading, failed, missing) is a
 * `<Part.StandIn>` as the body's child: it gets a `fill` body whatever
 * `layout` says, so a pane states its content's layout once.
 *
 * With the plain header bar only: a `Part.Pane` does not hold the pane's
 * header in its own scroller, so the two header exceptions below have no
 * `layout`.
 */
interface PartBody {
  /** How the body meets the pane edge: `Part.Pane`'s `layout`. */
  layout: PaneLayout;
  /** Bars pinned under the pane header: `Part.Pane`'s `toolbar`. */
  toolbar?: PartBars;
  /** Bars pinned at the pane's bottom: `Part.Pane`'s `footer`. */
  footer?: PartBars;
  header?: "bar";
  floatingHeader?: never;
  headerTheme?: never;
  headerGlass?: never;
  /**
   * What the header's overflow trigger is. `"more"` (the default): a `⋯`
   * named More actions — the header's actions that did not fit. `"menu"`: a ☰
   * named Menu, for a header whose items are a site's navigation (the
   * website's pages), where the panel behind it IS the site's menu — so it
   * is a sheet hanging from the header row across the window, the ☰
   * turning into ✕ while it is open (`AdaptiveBar`'s `overflowPanel`).
   */
  headerOverflow?: "more" | "menu";
}

/**
 * Named exception 1: the header floats over the TOP of the body instead of
 * standing above it. The bar is the first thing in the pane's one scroll,
 * pinned to its top edge, see-through with no rule while the body sits at its
 * top, and masking what scrolls under it — rule drawn — once anything does.
 *
 * For a page whose opening band is designed to run up behind its header (the
 * website hero's glow), which a header above the scroll can never show. At
 * rest the bar still takes its height in flow, so nothing moves until the
 * body scrolls. The body is the page's own geometry under that scroller: the
 * part's body cannot hold the header, so there is no `layout`.
 */
interface FloatingHeaderBody {
  floatingHeader: true;
  header?: "bar";
  /**
   * The theme scope the header wears — for a page whose own picture runs
   * under the header in another palette than the page (the website's iceberg:
   * a white sky, then black water), so the header's ink reads on it. The page
   * may change it as it scrolls. The bar masks with that theme's background.
   * A scope name, as `<Theme name>` takes it (`subThemeScope(…)`).
   */
  headerTheme?: string | undefined;
  /**
   * Once content scrolls under it, frost the bar (its background at 72%, the
   * content blurred) instead of masking it opaque. Default false.
   */
  headerGlass?: boolean | undefined;
  /** As {@link PartBody.headerOverflow}. */
  headerOverflow?: "more" | "menu";
  layout?: never;
  toolbar?: never;
  footer?: never;
}

/**
 * Named exception 2: the header is drawn as a card. The SAME row — the same
 * slot, title, leading control, Back, promote and close — as a content-sized
 * floating card (the `float` surface) over the body's top-left corner, and the
 * body has the pane's whole height: for a canvas that runs edge to edge under
 * its chrome (the prototype viewer). A card has no width to run out of, so it
 * has no `⋯`: its title is the one cell that gives, ellipsizing once the card
 * reaches the pane's width. The body pays no inset and the part's body cannot
 * start under a header that floats, so there is no `layout`.
 */
interface CardHeaderBody {
  header: "card";
  floatingHeader?: never;
  headerTheme?: never;
  headerGlass?: never;
  headerOverflow?: never;
  layout?: never;
  toolbar?: never;
  footer?: never;
}

type PaneChromeProps = (PartBody | FloatingHeaderBody | CardHeaderBody) &
  PaneChromeCommon;

interface PaneChromeCommon {
  /**
   * The pane this chrome is for. Its header title comes from HERE — the
   * pane's `Pane.define({ title })` — and nowhere else: `PaneChrome` accepts no
   * header content at all. The title is PUBLISHED, not painted here: the pane's
   * own `title` header contribution reads it off {@link PaneTitleContext} and
   * renders it, so it is one item of the header's one slot — orderable and
   * hideable like every other.
   */
  pane: AnyPane;
  /**
   * Render ONLY the header's yielding cell — the pane title — and suppress
   * every contributed action occupant. For a host that renders those actions
   * itself somewhere else (inside its content area), while still wanting the
   * standard title + expand + close chrome.
   *
   * The rule, stated once: an item with `cell` set survives, an ordinary
   * occupant does not.
   */
  titleOnly?: boolean;
  /**
   * This instance's Expand, supplied by its host in place of the pane's own
   * (its declared `expand`, else the default promote) — for content that
   * knows its fuller view only once it renders (a MIDI file's preview: Open
   * in Sonata). See {@link PaneExpandAction}.
   */
  expand?: PaneExpandAction | undefined;
  /**
   * The pane's non-scrolling overlay layer — widgets that float over the BODY
   * (an outline rail) rather than scroll with it. With `layout` it is the
   * part's own overlay layer (`Part.Pane`'s `overlay`): over the body, between
   * the part's bars. Otherwise a SIBLING of the body's scroller inside a
   * `relative isolate` host. Either way never a child of the scroller (it
   * would scroll away with the document), and never a host wrapped around
   * `PaneChrome` (it spans the header — so a corner-pinned overlay lands on
   * the header's own actions).
   *
   * The layer exists only when this is passed; omit it and the body is the
   * same tree it always was.
   */
  overlay?: ReactNode;
  /**
   * The pane's non-scrolling GROUND — a decorative picture painted BEHIND the
   * body that the body scrolls over (the prototype viewer's grid, which the
   * gallery shares so a card sits on the same ground as the frame it opens).
   * Fills the body's box (not the header's), never scrolls, and is painted
   * under the body by DOM order (`Overlay`'s `behind`), so the body's own
   * content and backgrounds stay on top. The ground owns its look and its
   * `aria-hidden`; this only places it.
   *
   * The wrapper exists only when this (or `overlay`) is passed.
   */
  ground?: ReactNode;
  children: ReactNode;
}

/**
 * Back in a stack, named after where it goes ("‹ Tasks"), as a phone's
 * navigation bar draws it. The name is the destination pane's own title,
 * truncated so the pane's title keeps its room; while it is not known yet the
 * button is the bare arrow.
 */
function NamedBack({
  to,
  onBack,
}: {
  to: BackDestination;
  onBack: LinkTarget;
}) {
  const title = usePaneTitle(to.pane, to.params, to.hint, to.options);
  const label = title ? `Back to ${title}` : "Back";
  return (
    <Button
      variant="ghost"
      aria-label={label}
      data-pane-back=""
      className="max-w-32"
      {...linkProps(onBack)}
    >
      <Icon icon={arrowBackIcon} />
      {title && <Text variant="label">{title}</Text>}
    </Button>
  );
}

/**
 * A pane header's leading controls, shared by every header a pane shows —
 * `PaneChrome`'s and the resolve guard's (Loading / Couldn't load / Not
 * Found), so a pane that never resolves still has its way out:
 *
 * - `surfaceControl`: the surface's leading control (the sidebar toggle), when
 *   this header is the surface's top-left chrome.
 * - `back`: Back, painted alone (full-pane, a phone's stack: up to the pane it
 *   came from) or in columns after taking its app's navigator column over. In
 *   a stack it is named after where it goes ("‹ Tasks"), and it is published
 *   to the layout (`publishBack`) so the stack's edge swipe runs the same one.
 * - `lead`: the two as a bar's lead — in a stack, Back alone when there is
 *   one (the toggle is back on the stack's root).
 *
 * A `card` header keeps the bare arrow (its title is what its room is for)
 * and draws `surfaceControl` and `back` itself.
 */
/**
 * The surface's leading control (the app sidebar's toggle; with no sidebar,
 * the brand's icon) when the bar reading it is the surface's top chrome at
 * its start — the first column's top bar with no toolbar above it — else
 * `null`. Read by a pane header (`usePaneLead`) and by a headerless pane's own
 * top bar (a DataView's band), so the toggle lands on whichever is that bar.
 */
export function useSurfaceLead(): ReactNode {
  const layoutCtx = useContext(PaneLayoutContext);
  const { contentOwnsTopChrome, leadingControl } =
    useContext(SurfaceChromeContext);
  return contentOwnsTopChrome &&
    layoutCtx?.atSurfaceStart === true &&
    leadingControl != null
    ? leadingControl
    : null;
}

export function usePaneLead(
  pane: AnyPane,
  presentation: "bar" | "card" = "bar",
): { surfaceControl: ReactNode; back: ReactNode; lead: ReactNode } {
  const chrome = pane._internal.chrome;
  const layoutCtx = useContext(PaneLayoutContext);
  const leadingControl = useSurfaceLead();
  const doBack = pane.useBack();
  const toNavigator = pane.useReturnToNavigator();
  const showLeading = leadingControl !== null;
  // Painted alone (full-pane), a child pane's way out is BACK to its parent —
  // leading, like a browser's — not a × closing a column beside it.
  const ancestorsHidden = layoutCtx?.ancestorsHidden === true;
  // ONE Back, for both ways a pane stands where something it came from stood:
  // painted alone, its parent is hidden (up to it); in columns, it took its
  // app's navigator column over in another app's surface (swap it back).
  // Painted alone, the navigator swap is not offered: there is no column
  // beside the host to put it back in, and the swap does not know the pane
  // came from the navigator (a chip opens it there too) — so the direct way
  // up wins. The browser's Back still returns to the navigator when that is
  // where the pane was opened from, and Open in <App> reaches the app's own.
  const backAction = ancestorsHidden
    ? chrome.close
      ? doBack
      : null
    : toNavigator;
  // A stack (a phone) names where Back goes — "‹ Tasks" — and Back alone
  // leads: one pane at a time, the way out of a child is up, and the sidebar
  // toggle is back on the stack's root.
  const stack = layoutCtx?.stack === true;
  const destination = useBackDestination(pane._internal);
  // The layout's own Back gesture (the stack's edge swipe) runs this Back.
  const publishBack = layoutCtx?.publishBack;
  useEffect(() => {
    if (!publishBack) return;
    publishBack(backAction?.open ?? null);
    return () => publishBack(null);
  }, [publishBack, backAction]);
  const named = stack && destination !== null && presentation !== "card";
  const back = !backAction ? null : named && destination ? (
    <NamedBack
      // usePaneTitle runs the destination pane's own title hook: a new
      // destination pane is a new component.
      key={destination.pane.id}
      to={destination}
      onBack={backAction}
    />
  ) : (
    <PaneIconAction
      label="Back"
      icon={arrowBackIcon}
      {...linkProps(backAction)}
    />
  );
  const surfaceControl = showLeading ? leadingControl : null;
  const leading = showLeading && !(stack && back !== null);
  const lead =
    leading || back !== null ? (
      // The lead control's glyph, not its button box, stands on the pane
      // edge: `px-chrome-pane` pulls this box left by the icon button's own
      // inset.
      <Line data-pane-lead="" className="gap-sm">
        {leading && leadingControl}
        {back}
      </Line>
    ) : null;
  return { surfaceControl, back, lead };
}

/**
 * The standard pane header: ONE overflow-collapsing bar rendering the pane's
 * one header slot, then an optional expand button and a × close button. The
 * close button is shown by default for panes with a parent (opt out via
 * `chrome: { close: false }`).
 *
 * There is no second kind of header. The title is a contribution of the same
 * slot (rendered in the bar's yielding cell), so a rich header — transport,
 * view-switcher, volume — is the ordinary case with more items in it, and it
 * collapses into the `⋯` like anything else. What separates a leading group
 * from a trailing one is a `spacer` node in the slot's reorder config, not a
 * field on the contribution.
 */
// One signature per kind of body, not one union parameter: a caller that
// forwards props it holds as one object is checked against each kind on its
// own. Against the union, TypeScript matches such an object to one body by its
// absent discriminants and then refuses it for what that body requires.
export function PaneChrome(props: PartBody & PaneChromeCommon): ReactNode;
export function PaneChrome(
  props: FloatingHeaderBody & PaneChromeCommon,
): ReactNode;
export function PaneChrome(props: CardHeaderBody & PaneChromeCommon): ReactNode;
export function PaneChrome({
  pane,
  titleOnly,
  expand,
  overlay,
  ground,
  header: presentation = "bar",
  floatingHeader,
  headerTheme,
  headerGlass = false,
  headerOverflow = "more",
  layout,
  toolbar,
  footer,
  children,
}: PaneChromeProps) {
  const keptContent = usePaneContentKey();
  const entry = usePaneEntry(pane._internal);
  const layoutCtx = useContext(PaneLayoutContext);
  // Only the header's own double-click maximizes: not one bubbled through React
  // from a popover opened in it, nor one picking a word in its text entry.
  const onHeaderDoubleClick = (e: MouseEvent) => {
    if (isChromeGesture(e)) layoutCtx?.onDoubleClickHeader();
  };
  const titleValue = useMemo<PaneTitleValue>(
    () => ({ pane: pane._internal, entry }),
    [pane, entry],
  );
  const reserveEnd = useReservesFloatingBar();
  const { surfaceControl, back, lead } = usePaneLead(pane, presentation);
  // The app shell's top strip stands in for this pane's header row when that
  // row would carry only its title, which the page under the strip draws
  // itself: the pane leads the surface, has nothing to go back to (a root
  // painted alone, or the first column) and its header holds no item but the
  // title. A header action keeps the row, so the strip never drops it.
  const headerItems = pane.Actions.useContributions();
  const underStrip =
    useContext(SurfaceChromeContext).topStrip === true &&
    layoutCtx?.atSurfaceStart === true &&
    back === null &&
    headerItems.every((item) => item.id === "title");
  // A floating header's rule is drawn only once the page runs under it — read
  // off the scroll itself by `FloatingHeaderScroll`'s stylesheet, through the
  // rule class (nothing to separate while the body rests at its top).
  // A site's menu (`headerOverflow="menu"`) is a sheet hanging from this row,
  // and while it is open a floating header stops being see-through: the sheet
  // reads as the header's continuation.
  const [headerRow, setHeaderRow] = useState<HTMLElement | null>(null);
  const [menuOpen, setMenuOpen] = useState(false);
  const header = (
    <Bar
      ref={setHeaderRow}
      tier="pane"
      endSafeArea={reserveEnd}
      data-part="pane.header"
      // The header row is a hover-reveal anchor: a header item may wear
      // `hoverRevealTargetInAnchor` to show only while the row is hovered.
      className={cn(
        hoverRevealGroup,
        layoutCtx?.dragHandleProps && "cursor-grab active:cursor-grabbing",
        floatingHeader && FLOATING_HEADER_RULE,
      )}
      onDoubleClick={onHeaderDoubleClick}
      {...layoutCtx?.dragHandleProps}
    >
      {lead}
      {/* The bar IS the row's grow cell (`min-w-0 flex-1`), which is why
              there is no `Fill` beside it: a second claimant on the same slack
              breaks the one contract the primitive has. Which is also why
              `align` is the bar's own prop — nothing outside it can place
              occupants within slack it has taken entirely. With no `spacer`
              node in the slot's config, `"end"` packs the occupants right; the
              title's yielding cell holds the leftover in front of them, so a
              header with a title reads exactly as it always has and a header
              without one costs nothing. */}
      <AdaptiveBar
        gap="xs"
        align="end"
        {...(headerOverflow === "menu"
          ? {
              label: "Menu",
              overflowPanel: { sheet: headerRow },
              onPanelOpenChange: setMenuOpen,
            }
          : { label: "More actions" })}
      >
        <PaneTitleContext.Provider value={titleValue}>
          <pane.Actions.Render>
            {(item) => renderHeaderItem(item, titleOnly)}
          </pane.Actions.Render>
        </PaneTitleContext.Provider>
      </AdaptiveBar>
      <EndControls pane={pane} expand={expand} />
    </Bar>
  );
  // The header is the surface's top edge (when any bar is): no bar in the
  // body reserves the floating bar's room or anchors it.
  const content = (
    <TopChromeTaken>
      <ContentScope>{children}</ContentScope>
    </TopChromeTaken>
  );
  // The body over its ground: the ground is Overlay's `behind` (painted first,
  // filling the box), the body its filling children — so the scroll sits on top
  // by DOM order and never scrolls the ground with it.
  const grounded = (body: ReactNode): ReactNode =>
    ground == null ? (
      body
    ) : (
      <Overlay fill behind={ground} className="isolate h-full">
        {body}
      </Overlay>
    );
  if (presentation === "card") {
    return (
      // positioning host for the card and the overlay: the scroll's PARENT, so neither scrolls away with the body
      <div className={cn("relative isolate h-full", PANE_EDGE_ROOT)}>
        {grounded(<PaneScroll>{content}</PaneScroll>)}
        {overlay}
        <Pin
          to="top-left"
          offset="md"
          className="max-w-[calc(100%-2*var(--space-md))]"
        >
          <Surface level="float">
            {/* The card's row: its own height (density `chromePaneCardH`,
                default the bar's `chromePaneH`), its own insets
                (`chromePaneCardPad*`, default the bar's), the theme's
                toolbar ink, and
                no rule — the card's edge is its border. */}
            <Line
              data-part="pane.header"
              className={cn(
                "h-chrome-pane-card gap-2xs px-chrome-pane-card text-toolbar-foreground",
                hoverRevealGroup,
              )}
              onDoubleClick={onHeaderDoubleClick}
            >
              <ControlSizeProvider size="sm">
                {surfaceControl}
                {back}
                <PaneTitleContext.Provider value={titleValue}>
                  {/* Each item is its own box (a hidden one leaves no gap). */}
                  <SlotItemLayout orientation="host-owned">
                    <pane.Actions.Render>
                      {(item) => renderCardItem(item, titleOnly)}
                    </pane.Actions.Render>
                  </SlotItemLayout>
                </PaneTitleContext.Provider>
                <EndControls pane={pane} expand={expand} />
              </ControlSizeProvider>
            </Line>
          </Surface>
        </Pin>
      </div>
    );
  }
  // Compensates for: the two header exceptions are told apart from a part
  // body by props only tsc sees. A caller past the types (a cast, a spread of
  // `any`) with neither `layout` nor an exception would get the floating
  // header's scroller AND the bar above it: say so instead.
  if (layout === undefined && floatingHeader !== true)
    throw new Error(
      `PaneChrome for pane "${pane._internal.id}" states no body: pass \`layout\` ` +
        '("flow" | "page" | "fill"), or one of the two header exceptions ' +
        '(`floatingHeader`, `header="card"`).',
    );
  const scroll =
    layout !== undefined ? (
      // The body is a `Part.Pane`: its scroller is the pane's one scroll, kept
      // under the pane's content, by the name every pane body has.
      <TopChromeTaken>
        <ContentScope>
          <KeptScrollContent content={keptContent}>
            <Part.Pane
              layout={layout}
              toolbar={toolbar}
              footer={footer}
              // The part's own overlay layer: between the bars, over the body.
              overlay={overlay ?? undefined}
              keep="pane"
            >
              {children}
            </Part.Pane>
          </KeptScrollContent>
        </ContentScope>
      </TopChromeTaken>
    ) : (
      // No `layout` and no card: the floating header, in the body's scroller.
      <FloatingHeaderScroll
        header={underStrip ? null : header}
        theme={headerTheme}
        glass={headerGlass}
        solid={menuOpen}
      >
        {content}
      </FloatingHeaderScroll>
    );
  return (
    <Column
      className={cn("h-full", PANE_EDGE_ROOT, underStrip && PANE_UNDER_STRIP)}
      header={floatingHeader || underStrip ? undefined : header}
      // The pane body owns exactly one scroll — the `Part.Pane`'s, or the
      // floating header's — instead of Column's managed `Scroll` body.
      // `scrollBody={false}` so Column doesn't add a second scroll.
      scrollBody={false}
      body={
        overlay == null || layout !== undefined ? (
          grounded(scroll)
        ) : (
          // positioning host for the pane's overlay layer: it must be the scroller's PARENT (an absolute child of a scroller scrolls away) and sit below the header
          <div className="relative isolate h-full">
            {grounded(scroll)}
            {overlay}
          </div>
        )
      }
    />
  );
}

/**
 * The start of every pane header: the surface's leading control (the sidebar
 * toggle) and Back — shown when the pane is painted without its ancestors
 * (full-pane, or laid over the column before it), where × closing a column
 * beside them would not read as the way back. The twin of `PaneEndControls`,
 * for a pane that draws its own header band instead of `PaneChrome`'s row.
 */
export function PaneLeadControls({ pane }: { pane: AnyPane }): ReactNode {
  useMarkBandControl("lead");
  return usePaneLead(pane).lead;
}

/**
 * The end of every pane header: Expand (`PromoteControl` — the pane's own
 * `expand`, else the default promote) and × close (for a pane with a parent,
 * unless `chrome: { close: false }`). Painted alone (full-pane) the way out is
 * the leading Back instead, so close is not drawn.
 *
 * Exported for a pane that draws its own header band (Mail's reader, Sonata's
 * song peek) instead of `PaneChrome`'s row: it ends that band with these, so
 * its Expand and close are every other pane's. Only inside a
 * `PaneHeaderBand`, which keeps them out from under the floating bar.
 */
export function PaneEndControls(props: {
  pane: AnyPane;
  /** The host's own Expand, in place of the pane's (`PaneChrome`'s `expand`). */
  expand?: PaneExpandAction | undefined;
}): ReactNode {
  // Compensates for: a pane may draw its own header band instead of
  // `PaneChrome`'s row (a multi-line or floating band the row cannot be), and
  // only a band drawn as a `PaneHeaderBand` reserves the floating bar's room —
  // a hand-rolled one put Mail's reader × under the bar (att-1796319237-pn36so).
  useMarkBandControl("end");
  if (useContext(InPaneHeaderContext) === null)
    throw new Error(
      `PaneEndControls for pane "${props.pane._internal.id}" is drawn outside a pane header: ` +
        "draw the pane's own header band as a <PaneHeaderBand>, which reserves the floating " +
        "action bar's room at the surface's corner so the bar never covers these controls.",
    );
  return <EndControls {...props} />;
}

/** The end controls themselves, for the pane's own rows (`PaneChrome`, its fallback). */
export function EndControls({
  pane,
  expand,
}: {
  pane: AnyPane;
  /** The host's own Expand, in place of the pane's (`PaneChrome`'s `expand`). */
  expand?: PaneExpandAction | undefined;
}): ReactNode {
  const layoutCtx = useContext(PaneLayoutContext);
  const doClose = pane.useClose();
  const ancestorsHidden = layoutCtx?.ancestorsHidden === true;
  return (
    <>
      <PromoteControl
        pane={pane}
        ancestorsHidden={ancestorsHidden}
        override={expand}
      />
      {!ancestorsHidden && pane._internal.chrome.close && doClose && (
        <PaneIconAction
          label="Close"
          tooltip={
            <TooltipDoc title="Close">
              ⌥-click to close only this pane, keeping the ones to its right.
            </TooltipDoc>
          }
          icon={closeIcon}
          {...linkProps(doClose)}
        />
      )}
    </>
  );
}

/**
 * One header contribution as a child of a `card` header's row. No fit ledger
 * and no `⋯`: an ordinary item is itself, and the yielding cell (the title) is
 * the one box that gives, so the card ellipsizes its title at the pane's width.
 */
function renderCardItem(
  item: PaneHeaderItem & { id: string },
  titleOnly?: boolean,
): ReactNode {
  if (item.cell === "yield") {
    return (
      <div className={yieldClass("x")}>
        <InsidePaneTitleContext.Provider value={true}>
          <PaneHeaderCell {...item} />
        </InsidePaneTitleContext.Provider>
      </div>
    );
  }
  if (titleOnly) return null;
  return <PaneHeaderCell {...item} />;
}

/**
 * One header contribution as a bar child — the ONE place `cell` is read.
 *
 * An ordinary item is an occupant: measured, laddered, and relocated behind the
 * `⋯` when the row runs out of room. A `cell: "yield"` item is the row's give
 * instead — excluded from the fit ledger, `min-w-0` so its text ellipsizes, and
 * `grow` so it holds the row's leftover in front of the trailing occupants.
 * That is the pane title's shape, and stating it as a public field rather than
 * as "the title" is what keeps the title an item like any other.
 */
function renderHeaderItem(
  item: PaneHeaderItem & { id: string },
  titleOnly?: boolean,
): ReactNode {
  if (item.cell === "yield") {
    return (
      <AdaptiveBar.Yield grow>
        {/* Marks everything the title cell renders — and ONLY that: the
            item's own slot wrapping sits outside this — so a render slot
            mounted inside the title throws (`pane-title-guard.tsx`). */}
        <InsidePaneTitleContext.Provider value={true}>
          <PaneHeaderCell {...item} />
        </InsidePaneTitleContext.Provider>
      </AdaptiveBar.Yield>
    );
  }
  if (titleOnly) return null;
  return (
    <AdaptiveBar.Item id={item.id}>
      <PaneHeaderCell {...item} />
    </AdaptiveBar.Item>
  );
}
