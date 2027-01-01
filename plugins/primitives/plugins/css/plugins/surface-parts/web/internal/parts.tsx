import {
  Children,
  createContext,
  useContext,
  useEffect,
  useRef,
  type ReactNode,
  type Ref,
} from "react";
import {
  FoldMotion,
  useCollapsible,
  type UseCollapsibleOptions,
} from "@plugins/primitives/plugins/collapsible/web";
import { SectionHeaderRow } from "@plugins/primitives/plugins/css/plugins/row/web";
import { hoverRevealGroup } from "@plugins/primitives/plugins/hover-reveal/web";
import type { Activation } from "@plugins/primitives/plugins/link-gesture/core";
import { activationProps } from "@plugins/primitives/plugins/link-gesture/web";
import { selectScopeProps } from "@plugins/primitives/plugins/select-scope/web";
import {
  cn,
  ControlSizeProvider,
  SidewaysScrollProvider,
  useScrollFade,
} from "@plugins/primitives/plugins/css/plugins/ui-kit/web";
import {
  Scroll,
  type ScrollKeep,
} from "@plugins/primitives/plugins/css/plugins/scroll/web";
import { Text } from "@plugins/primitives/plugins/css/plugins/text/web";
import type { StatusTone } from "@plugins/primitives/plugins/css/plugins/badge/core";
import "./parts.css";

// Surface parts (research/2026-11-27-global-surface-parts.md).
//
// The three surfaces (`Pane`, `Panel`, `Card`) and the three placements that
// go in their bodies (`Full`, `State`, `StandIn`). None can state an inset: no
// part takes `className`, a padding prop or a `style`. A surface owns its bars
// and its body's inset; the distances are its skin (`parts.css`). Everything
// else inside a body is the app's own content, written by the app.
//
// `data-geo` is the one attribute a part forwards: the measurement hook of
// the layout-geometry harness.

interface Measured {
  "data-geo"?: string;
}

/**
 * The bars of one edge of a surface: one bar, or one per item of an array
 * (0..n of them stack).
 */
export type PartBars = ReactNode | readonly ReactNode[];

function barList(bars: PartBars): readonly ReactNode[] {
  if (bars === undefined || bars === null || bars === false) return [];
  return Array.isArray(bars) ? (bars as readonly ReactNode[]) : [bars];
}

function Bars({
  edge,
  lead,
  bars,
  surface,
}: {
  edge: "top" | "bottom";
  /** A card's bars reserve no scrollbar gutter (its body does not scroll). */
  surface?: "card";
  /** A bar the surface draws itself, before the caller's (a title bar). */
  lead?: ReactNode;
  bars: PartBars;
}) {
  const list = barList(bars);
  if (lead === undefined && list.length === 0) return null;
  return (
    <div className="part-bars" data-edge={edge} data-surface={surface}>
      {lead}
      {list.map((bar, index) => (
        // A surface's bars are a fixed, positional list: a bar has no identity
        // but its place.
        <div key={index} className="part-bar">
          {bar}
        </div>
      ))}
    </div>
  );
}

// ── The head line ───────────────────────────────────────────────────

/** What the title line of a card's head holds, beside its title. */
interface HeadLine {
  /** A leading glyph, before the title. */
  icon?: ReactNode;
  /** Muted text at the end of the title line (a count, a total, a state). */
  hint?: ReactNode;
  /** Controls at the end of the title line. */
  actions?: ReactNode;
}

// ── Surfaces ────────────────────────────────────────────────────────

/**
 * How many cards enclose this one, inside the nearest pane or panel: a card
 * inside a card is drawn as a well. A pane and a panel start the count again,
 * so a card in a popover opened from a card is a card.
 */
const CardDepthContext = createContext(0);

/**
 * How a pane's body meets the pane edge.
 *
 * - `flow`: the body pads to `text` and scrolls with the pane (a detail, a
 *   form, a dashboard).
 * - `page`: the pane is a page: one centred column under a max width, on a
 *   wider side inset than `flow`'s. The pane states only that; the column's
 *   max width, its side inset and its block padding are the app's theme's
 *   (`partPage*`, `ui/tokens/surface-parts`), never a prop. The `edge` is
 *   still the pane's, so a Full still reaches it.
 * - `fill`: the body pays no inset; its one child fills it (a DataView, a
 *   canvas, an editor).
 */
export type PaneLayout = "flow" | "page" | "fill";

export interface PartPaneProps {
  /** Bars pinned under the pane header: one, or an array of them. */
  toolbar?: PartBars;
  /** Bars pinned at the pane's bottom: one, or an array of them. */
  footer?: PartBars;
  /**
   * Chrome floating over the body, between the bars, that does not scroll
   * with it: a jump button, a progress card, a scrim. Place each piece with
   * `<Pin>`; the layer itself takes no pointer.
   */
  overlay?: ReactNode;
  layout: PaneLayout;
  /**
   * The body scroller's keep across a reload (`Scroll`'s `keep`). Leave it
   * unset: the build writes the pane's call site here, so the body is kept
   * under where the pane is written, not under this file.
   */
  keep?: ScrollKeep;
  children: ReactNode;
}

/**
 * The body of a pane. A real pane does not write it: `<PaneChrome layout>`
 * renders it (and no scroller of its own), so a pane cannot be on the part
 * without its scroller. Written directly only where there is no pane (an
 * exhibit's stage). The pane's header stays `PaneChrome`'s: its title and
 * actions come from `Pane.define`. The body scrolls in this part's scroller
 * between the bars, so a sticky child pins directly under them.
 */
function PartPane({
  toolbar,
  footer,
  overlay,
  layout,
  keep,
  children,
}: PartPaneProps) {
  return (
    <CardDepthContext.Provider value={0}>
      <div
        // `part-owed-floor`: a `fill` pane sets its own floor on this box
        // (`--pane-inset`, parts.css), so what its bars and body owe is said
        // again here, from the same formula as the pane root.
        className="part-surface part-pane part-owed-floor"
        data-layout={layout}
      >
        <Bars edge="top" bars={toolbar} />
        <div className="part-body">
          {/* The body's Ctrl+A scope, holding no focus: a click on plain
              content leaves the focus on the page, and the browser scrolls
              the scroller under the last click by keyboard (select-scope). */}
          <Scroll
            axis="y"
            fill
            keep={keep}
            className="part-scroll"
            {...selectScopeProps}
          >
            <div className="part-region">{children}</div>
          </Scroll>
          {overlay === undefined ? null : (
            <div className="part-overlay">{overlay}</div>
          )}
        </div>
        <Bars edge="bottom" bars={footer} />
      </div>
    </CardDepthContext.Provider>
  );
}

/** The body region of a pane, where a `Part.StandIn` must stand. */
const PANE_REGION = ".part-pane > .part-body > .part-scroll > .part-region";

export interface PartStandInProps {
  children: ReactNode;
}

/**
 * What stands in for a pane's WHOLE body while the content cannot be drawn:
 * loading, failed, missing, unavailable. Written as the body's child in place
 * of the content, it gives the pane a `fill` body whatever its `layout` says
 * (`parts.css`), so the pane states the layout of its content once and a state
 * needs no layout of its own. It draws nothing: the state inside (`Loading`, a
 * `Placeholder`, an error block) keeps its own edge, as in any pane body.
 *
 * Only as the one child of a pane's body (through components and fragments,
 * not through an element, and with nothing beside it): a state inside the
 * content (a loading card) is not a stand-in.
 */
function PartStandIn({ children }: PartStandInProps) {
  const ref = useRef<HTMLDivElement | null>(null);
  // Compensates for: a state (`Loading`, `Placeholder`, an error block) pays
  // the pane edge itself, so it needs another body than the content, and the
  // stylesheet tells the two apart by where this marker stands
  // (`.part-region:has(> .part-stand-in)`). Position is therefore part of the
  // contract and no prop type states it: one element down, the stylesheet no
  // longer sees the marker and the state would silently keep the content's
  // inset; beside content, the content would silently lose it. Goes with the
  // marker once states stand on `text` like any part (as `Part.State` does;
  // research/2026-11-27-global-surface-parts.md, "What a token could not
  // express", 3).
  useEffect(() => {
    const el = ref.current;
    if (el === null) return;
    const region = el.parentElement;
    if (region?.matches(PANE_REGION) !== true)
      throw new Error(
        "Part.StandIn is not a direct child of a pane's body: write it in place of the " +
          "content of a <PaneChrome layout> (or a Part.Pane), with no element between them. " +
          "A state inside the content is not a stand-in: write the state itself there.",
      );
    if (region.children.length !== 1)
      throw new Error(
        "Part.StandIn stands beside other content in a pane's body: it stands in for the " +
          "WHOLE body (it takes the content's inset away), so render it in place of the " +
          "content, never next to it.",
      );
  }, []);
  return (
    <div ref={ref} className="part-stand-in">
      {children}
    </div>
  );
}

/**
 * What kind of floating surface a panel is: its skin.
 *
 * - `menu` (the default): a menu, a popover, a list panel. The panel pad
 *   around the body, rows on the fill edge.
 * - `card`: a floating detail card (a record's card over a canvas). The card
 *   pad around the body, as in a `Part.Card`, and around its footer, which
 *   holds the card's main action.
 * - `popover`: a popover of loose content (a form, a notice, a picker), drawn
 *   by the popover host (`InlinePopover layout`). The theme's popover pad
 *   around the body, and the bars' content on that same edge. A popover is
 *   clamped to the viewport, so its body says when there is more beyond an
 *   edge (the `scroll-edge-fade` every floating panel has).
 */
export type PanelSkin = "menu" | "card" | "popover";

/**
 * How a panel's body meets the panel's edge: `flow` (the default) pads to
 * `text`; `fill` pays no inset, on either axis — its one child (a DataView,
 * a tree, a table) runs edge to edge under the header's hairline and keeps
 * its own gutter. The same two words as a card's `layout`.
 */
export type PanelLayout = "flow" | "fill";

export interface PartPanelProps {
  skin?: PanelSkin;
  layout?: PanelLayout;
  /** The title bar. */
  header?: ReactNode;
  /** Bars under the header (a search field, tabs): one, or an array. */
  toolbar?: PartBars;
  /**
   * One block edge to edge at the top of the body, scrolling with it (a
   * hero image, a preview). Not a bar: it has no hairline and does not stay.
   */
  media?: ReactNode;
  /** Bars at the bottom (actions, a status line): one, or an array. */
  footer?: PartBars;
  /**
   * The body scroller's keep across a reload (`Scroll`'s `keep`). Leave it
   * unset: the build writes the panel's call site here, so the body is kept
   * under where the panel is written, not under this file.
   */
  keep?: ScrollKeep;
  children: ReactNode;
}

/**
 * The content of a floating or docked surface: a popover, a menu, a dialog,
 * a sheet, a sidebar. One anatomy; the host (what floats it, how wide, how
 * tall) is not its business, and neither is any inset.
 */
function PartPanel({
  skin = "menu",
  layout = "flow",
  header,
  toolbar,
  media,
  footer,
  keep,
  children,
}: PartPanelProps) {
  // Both axes on purpose (a ui-kit ScrollArea does): a part on
  // `edge` ends exactly on the padding edge, so it cannot create sideways
  // scroll.
  const body = (
    <>
      {media === undefined ? null : <div className="part-media">{media}</div>}
      <div className="part-region">{children}</div>
    </>
  );
  return (
    <CardDepthContext.Provider value={0}>
      <div
        className="part-surface part-panel"
        data-skin={skin}
        data-layout={layout}
      >
        <Bars
          edge="top"
          lead={
            header === undefined ? undefined : (
              <div className="part-bar">{header}</div>
            )
          }
          bars={toolbar}
        />
        {skin === "popover" ? (
          <FadingBody keep={keep}>{body}</FadingBody>
        ) : (
          // Ctrl+A stays the host's. A press on its content gives it the
          // focus only while a focusable box around it would take it instead
          // (a popup: scroll's "A press under a focusable box").
          <Scroll axis="both" fill keep={keep} className="part-scroll">
            {body}
          </Scroll>
        )}
        <Bars edge="bottom" bars={footer} />
      </div>
    </CardDepthContext.Provider>
  );
}

/**
 * A popover's body: the panel's scroller, saying when there is more beyond
 * an edge (`scroll-edge-fade`, measured by `useScrollFade`). A component of
 * its own so that only a popover pays for the measurement.
 */
function FadingBody({
  keep,
  children,
}: {
  keep: ScrollKeep | undefined;
  children: ReactNode;
}) {
  const {
    measureRef: measureFade,
    onScroll: onFadeScroll,
    top: moreAbove,
    bottom: moreBelow,
  } = useScrollFade<HTMLElement>();
  return (
    <Scroll
      // Vertical only, as the popup's old body was (`overflow-x-hidden`): a
      // popover is as wide as its host makes it, and content that leaves its
      // box for a moment (a card dragged sideways in the task-draft popover)
      // is clipped, not scrolled after.
      axis="y"
      fill
      keep={keep}
      ref={measureFade}
      onScroll={onFadeScroll}
      data-fade-top={moreAbove ? "" : undefined}
      data-fade-bottom={moreBelow ? "" : undefined}
      // The popup around it is focusable (base-ui), so a press on the body's
      // own ground gives the body the focus (scroll's "A press under a
      // focusable box"), or the arrow keys, PageDown, Home and End would
      // scroll nothing.
      className="part-scroll scroll-edge-fade"
    >
      {children}
    </Scroll>
  );
}

/**
 * A fold the caller configures: held by it (`open` + `onOpenChange`), or
 * kept (`defaultOpen`, `keep`) — the card's own `useCollapsible` takes it
 * as is, so the card's head and its fold are always one collapsible.
 */
export type PartFoldState = UseCollapsibleOptions;

/**
 * A card's head: a title, which may fold the card — or no title, and then no
 * fold (the header is the trigger).
 */
type PartCardHead =
  | {
      /** The card's title, in its header bar. */
      title: ReactNode;
      /**
       * Make the header fold the card: starting `open` or `closed`, or the
       * collapsible's options (a host that holds or keeps which of its cards
       * are open).
       */
      collapsible?: "open" | "closed" | PartFoldState;
      /** Lines under the title line: a description, a run of chips. */
      meta?: ReactNode;
    }
  | { title?: undefined; collapsible?: never; meta?: never; icon?: never };

/**
 * How a card's body meets the card's edge: `flow` (the default) pads to
 * `text`; `fill` pays no inset — its one child (a table, a DataView, a code
 * block, a tree) runs edge to edge and keeps its own gutter. The same two
 * words as a pane's `layout`.
 */
export type CardLayout = "flow" | "fill";

/**
 * A card's wash: the tone its fill is tinted in — a status tone (what the
 * card's content MEANS: `attention` waits on the user, `success` went well…)
 * or `accent` (the app's own mark: this one, yours, a pick). Each tone's
 * colour is a token of the theme (`ui/tokens/surface-parts`
 * `--part-card-wash-<tone>`, with `--part-card-wash-image` laid over every
 * washed card), so a theme can make it a gradient and the card states no
 * colour.
 */
export type CardWash = StatusTone | "accent";

/**
 * What size of card this is — how far its content stands from its edge and
 * how round its corners are. A closed ladder, the card's own word; the
 * distances stay the theme's, so no card needs a hand padding nor a
 * sub-theme around it:
 *
 * - `compact` — a denser card beside full ones (a grid of small tiles), at
 *   the theme's compact distances (`--part-card-compact-*`: inset, head
 *   padding and floor, body top and bottom, gap, radius);
 * - `default` — the theme's card (`--part-card-*`): a panel;
 * - `roomy` — the card a screen leads with (a hero over the panels), at the
 *   theme's roomy distances (`--part-card-roomy-*`, each defaulting to the
 *   default card's, so it draws as one until a theme sets them).
 */
export type CardInset = "compact" | "default" | "roomy";

/** What clicking a card does, and what that is called. */
export interface CardActivation {
  /** The accessible name of the card's button: what it opens. */
  label: string;
  /** A link (⌘- and middle-click open it in a browser tab), or an action. */
  to: Activation;
}

/**
 * What stands around a card's body: a head and bars — or nothing, and then
 * the card itself may be the control.
 */
type PartCardFrame =
  | (PartCardHead &
      HeadLine & {
        /** Bars under the header: one, or an array. */
        toolbar?: PartBars;
        /** Bars at the bottom: one, or an array. */
        footer?: PartBars;
        layout?: CardLayout;
        activation?: undefined;
      })
  | {
      /**
       * The whole card is one control (a tile that opens something): a click
       * anywhere on it runs this, Tab reaches it, and it answers the pointer
       * with the theme's hover look (`--part-card-hover-border`,
       * `--part-card-hover-lift`). Only a `flow` card with no head and no
       * bars.
       *
       * Its button lies BEHIND the body, which lets clicks through but for the
       * controls in it (a button, a link, a field: they answer on their own).
       * The card is a hover group: a control wearing `hoverRevealTarget`
       * shows while the card is hovered.
       */
      activation?: CardActivation;
      title?: undefined;
      icon?: undefined;
      hint?: undefined;
      actions?: undefined;
      meta?: undefined;
      collapsible?: undefined;
      toolbar?: undefined;
      footer?: undefined;
      layout?: "flow";
    };

interface PartCardBase extends Measured {
  /**
   * Tint the card's fill in a tone. Unset: the card fill (a well's, nested).
   * A washed card keeps its tone at every depth.
   */
  wash?: CardWash;
  /** The card's size on the theme's ladder (see {@link CardInset}). */
  inset?: CardInset;
  /** The body. Without one the card is its header alone (a one-line card). */
  children?: ReactNode;
  /**
   * The card's outer element, for a host that scrolls a card into view
   * (`detail-sections`' reveal). Never needed to style or size it.
   */
  ref?: Ref<HTMLElement>;
}

export type PartCardProps = PartCardBase & PartCardFrame;

/**
 * A boxed surface inside another surface's body.
 *
 * Its head is the row every collapsible section header in the app is
 * (`SectionHeaderRow`, in the `title` treatment): a leading chevron when the
 * card folds, the icon, the title, and `hint` and `actions` at the line's
 * end, drawn at `sm` control density. A one-line card (no body) keeps the
 * chevron's box without its ink, so its title stands on the same column as
 * the folding cards it is stacked with.
 *
 * A folded body is unmounted (`FoldMotion`), and mounted again, hidden, while
 * the pointer rests on the head: anything that must keep running while the
 * card is shut does not belong in the body.
 *
 * The card is a select scope, as every raised surface is: a click into it and
 * Ctrl+A selects the card's content only.
 */
function PartCard({
  title,
  icon,
  hint,
  actions,
  meta,
  collapsible,
  toolbar,
  footer,
  layout = "flow",
  wash,
  inset = "default",
  activation,
  children,
  ref,
  "data-geo": geo,
}: PartCardProps) {
  const depth = useContext(CardDepthContext);
  const { open, triggerControlProps, contentProps } = useCollapsible(
    typeof collapsible === "object"
      ? collapsible
      : { defaultOpen: collapsible !== "closed" },
  );
  // The header is the trigger: with no title there is nothing to fold with.
  const folds = collapsible !== undefined && title !== undefined;
  const region =
    // Nothing to show (no children, or a condition that rendered none): the
    // card is its header alone.
    Children.toArray(children).length === 0 ? null : (
      <div className="part-region" data-surface="card" data-layout={layout}>
        {children}
      </div>
    );
  const hasHead =
    title !== undefined || actions !== undefined || hint !== undefined;
  const header = !hasHead ? undefined : (
    <div className="part-bar part-card-head">
      {folds ? (
        <SectionHeaderRow
          variant="title"
          className="part-card-head-row"
          // What makes the row this card's trigger: its open state, the
          // region it controls, the toggle and the warm-up of that region
          // while the pointer rests on the head.
          trigger={triggerControlProps}
          // Written at both rows, not hoisted: the row-actions lint follows
          // `actions` only into an `actions` attribute.
          actions={
            hint === undefined && actions === undefined ? undefined : (
              <ControlSizeProvider size="sm">
                {hint === undefined ? null : (
                  <Text variant="caption">{hint}</Text>
                )}
                {actions}
              </ControlSizeProvider>
            )
          }
        >
          {icon}
          {title}
        </SectionHeaderRow>
      ) : (
        <SectionHeaderRow
          variant="title"
          className="part-card-head-row"
          collapsible={false}
          // A one-line card keeps the chevron's box (not its ink), so its
          // title is on the column of the folding cards beside it; a card
          // with a body that does not fold reserves nothing.
          disclosure={region === null ? "lead" : "none"}
          // Written at both rows, not hoisted: the row-actions lint follows
          // `actions` only into an `actions` attribute.
          actions={
            hint === undefined && actions === undefined ? undefined : (
              <ControlSizeProvider size="sm">
                {hint === undefined ? null : (
                  <Text variant="caption">{hint}</Text>
                )}
                {actions}
              </ControlSizeProvider>
            )
          }
        >
          {icon}
          {title}
        </SectionHeaderRow>
      )}
      {meta === undefined ? null : <div className="part-head-meta">{meta}</div>}
    </div>
  );
  const bare =
    region === null &&
    barList(toolbar).length === 0 &&
    barList(footer).length === 0;
  const body = (
    <>
      {region}
      <Bars edge="bottom" surface="card" bars={footer} />
    </>
  );
  return (
    <CardDepthContext.Provider value={depth + 1}>
      <div
        ref={(el) => {
          if (typeof ref === "function") ref(el);
          else if (ref) ref.current = el;
        }}
        {...selectScopeProps}
        className={cn(
          "part-surface part-card part-block",
          // The ring is the card's, drawn for its own button's focus alone.
          activation !== undefined && ["focus-ring-from", hoverRevealGroup],
        )}
        data-activates={activation === undefined ? undefined : ""}
        data-well={depth % 2 === 1 ? "" : undefined}
        data-clip={layout === "fill" ? "" : undefined}
        data-wash={wash}
        data-inset={inset === "default" ? undefined : inset}
        data-bare={bare ? "" : undefined}
        data-folded={folds && !open ? "" : undefined}
        data-headless={
          !hasHead && barList(toolbar).length === 0 ? "" : undefined
        }
        data-geo={geo}
      >
        {activation === undefined ? null : (
          <button
            type="button"
            className="part-card-hit outline-none"
            data-focus-ring=""
            aria-label={activation.label}
            {...activationProps(activation.to)}
          />
        )}
        {/* A drawn box ends the sideways-scroll region, as every raised
            surface does: a wide table inside squeezes into the card. */}
        <SidewaysScrollProvider value={false}>
          <Bars
            edge="top"
            surface="card"
            lead={header}
            bars={folds && !open ? [] : toolbar}
          />
          {folds ? (
            <FoldMotion {...contentProps}>
              <div className="part-fold">{body}</div>
            </FoldMotion>
          ) : (
            body
          )}
        </SidewaysScrollProvider>
      </div>
    </CardDepthContext.Provider>
  );
}

// ── In a body ───────────────────────────────────────────────────────

export interface PartFullProps extends Measured {
  children: ReactNode;
}

/**
 * The placement of a block that spans the region edge to edge: media, a
 * table, a DataView. Its content keeps its own gutter (a DataView's rows pay
 * the surface's inset themselves).
 */
function PartFull({ children, "data-geo": geo }: PartFullProps) {
  return (
    <div className="part-full part-at-edge" data-geo={geo}>
      {children}
    </div>
  );
}

export interface PartStateProps extends Measured {
  children: ReactNode;
}

/** Text standing in for content (empty, loading, failed), on `text`. */
function PartState({ children, "data-geo": geo }: PartStateProps) {
  return (
    <div className="part-state part-block" data-geo={geo}>
      {children}
    </div>
  );
}

/**
 * The closed list. Surfaces: `Pane` (the body of a pane, rendered by
 * `PaneChrome`), `Panel`, `Card`. In a body: `Full` (a block edge to edge),
 * `State` (text standing in for content) and `StandIn` (a state in place of a
 * pane's whole body). Content inside a surface is otherwise the app's own.
 */
export const Part = {
  Pane: PartPane,
  Panel: PartPanel,
  Card: PartCard,
  Full: PartFull,
  State: PartState,
  StandIn: PartStandIn,
};
