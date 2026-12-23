import { useState, type CSSProperties, type ReactNode, type Ref } from "react";
import {
  inlineInsetPx,
  layoutWidthPx,
  lengthPx,
  useResizeObserver,
} from "@plugins/primitives/plugins/dom/plugins/element-size/web";
import {
  cn,
  ControlSizeProvider,
  Separator,
} from "@plugins/primitives/plugins/css/plugins/ui-kit/web";
import {
  controlHeightSmVar,
  controlIconSmVar,
} from "@plugins/ui/plugins/tokens/plugins/density/web";
import { Center } from "@plugins/primitives/plugins/css/plugins/center/web";
import { Line } from "@plugins/primitives/plugins/css/plugins/line/web";
import { Stack } from "@plugins/primitives/plugins/css/plugins/spacing/web";
import { Overlay } from "@plugins/primitives/plugins/css/plugins/overlay/web";
import { Scroll } from "@plugins/primitives/plugins/css/plugins/scroll/web";
import { Surface } from "@plugins/primitives/plugins/css/plugins/surface/web";
import { yieldClass } from "@plugins/primitives/plugins/css/plugins/yield/web";
import { rigidClass } from "@plugins/primitives/plugins/css/plugins/rigid/web";
import { VIEW_STRIP_HOVER_GROUP } from "@plugins/primitives/plugins/data-view/plugins/view-core/web";
import { dataPart, type DataViewPart, type ToolbarParts } from "../../../core";

/** Where a pill row sits, and whether its band is click-through. */
export interface PillsLayoutProps {
  /**
   * The band under the pills is click-through (an `overlay` arrangement): each
   * pill opts back into pointer events, so the view between them stays
   * reachable. Default `false` (an in-flow band).
   */
  overlay?: boolean;
  /** The row's own inset — the arrangement's. Default `"py-toolbar"` (the
   *  in-flow band: the data-view token group's `toolbarPadY` above and below
   *  — `sm` by default). The inline inset is not the row's: the host's band
   *  pays the surface's (`DataViewToolbar`); an overlay arrangement, whose
   *  band pays nothing, states its own here. */
  className?: string;
  /** Inline style for the row (an inset computed from the aside's reach). */
  style?: CSSProperties;
}

/**
 * `toolbarPillSurface: flat` (the default): an in-flow pill draws no surface
 * of its own — the `float` level's fill, sheen, border, shadow, blur and
 * corners are cleared, and its padding with them — so the band reads as one
 * flat strip of chips and tools. Its hover and mask tones are the band's
 * (`inherit`), not the float card's. `float` keeps the boxed pill. An overlay
 * pill never wears this: over a map it is the only thing the controls stand
 * on, so it keeps its glass whatever the token says.
 */
const FLAT_PILL_CLASS = cn(
  "[@container_style(--toolbar-pill-surface:flat)]:rounded-none",
  "[@container_style(--toolbar-pill-surface:flat)]:border-transparent",
  "[@container_style(--toolbar-pill-surface:flat)]:bg-transparent",
  "[@container_style(--toolbar-pill-surface:flat)]:bg-none",
  "[@container_style(--toolbar-pill-surface:flat)]:shadow-none",
  "[@container_style(--toolbar-pill-surface:flat)]:[backdrop-filter:none]",
  "[@container_style(--toolbar-pill-surface:flat)]:text-inherit",
  "[@container_style(--toolbar-pill-surface:flat)]:p-none",
  "[@container_style(--toolbar-pill-surface:flat)]:[--hover-fill:inherit]",
  "[@container_style(--toolbar-pill-surface:flat)]:[--chrome-mask:inherit]",
);

/**
 * One floating pill (`Surface level="float"`), interactive over a
 * click-through band when `overlay`; flat on an in-flow band by default
 * ({@link FLAT_PILL_CLASS}). `give` makes it the cell that yields
 * (and scrolls its content sideways) when the row runs out of room; every
 * other pill is rigid (the tools pill gives first where the theme says
 * `searchYield: first`). `className` lands on the pill's surface (a reveal
 * class, for a pill that is hidden at rest). `part` stamps the surface's
 * `data-part` (`dv.views-pill` / `dv.tools-pill`). Its padding and item gap
 * are the data-view token group's `pillPadX/Y` / `pillGap` (`2xs` by default).
 */
export function ToolbarPill(props: {
  overlay?: boolean;
  give?: boolean;
  label: string;
  part: DataViewPart;
  className?: string;
  /** The pill's content box (the yielding pill's scroller): measured by a
   *  views pill that folds ({@link PillsRow}'s `foldedViews`). */
  bodyRef?: Ref<HTMLElement>;
  children: ReactNode;
}): ReactNode {
  const {
    overlay = false,
    give = false,
    label,
    part,
    className,
    bodyRef,
    children,
  } = props;
  const sizing = give ? yieldClass("x") : rigidClass();
  const body = give ? (
    // Past its room the strip scrolls sideways inside the pill rather than
    // pushing the tools pill off the row. Scrollbar hidden — an overflow
    // escape hatch, not a permanent affordance. A sideways scroller clips its
    // block axis too, so on touch it keeps room for its chips' 44px areas.
    <Scroll
      axis="x"
      hideScrollbar
      ref={bodyRef}
      className="clip-room-for-hit-areas-y"
    >
      <Line className="gap-pill">{children}</Line>
    </Scroll>
  ) : (
    <Line ref={bodyRef} className="gap-pill">
      {children}
    </Line>
  );
  const surface = (
    <Surface
      level="float"
      role="group"
      aria-label={label}
      {...dataPart(part)}
      className={cn("p-pill", !overlay && [sizing, FLAT_PILL_CLASS], className)}
    >
      {body}
    </Surface>
  );
  return overlay ? (
    <Overlay.Interactive className={sizing}>{surface}</Overlay.Interactive>
  ) : (
    surface
  );
}

/** Where a folded views strip waits: out of flow, unseen, zero-height and
 *  clipped, so it takes no room — and max-content wide (below), so a
 *  positioned ancestor narrower than the strip (an overlay pill's
 *  interactive wrapper) never caps the width it is measured at. */
const FOLDED_STRIP_HOLDER =
  "pointer-events-none invisible absolute top-0 left-0 h-0 overflow-hidden";
const FOLDED_STRIP_HOLDER_STYLE: CSSProperties = { width: "max-content" };

/**
 * The lane's flex: it takes the row's slack (grow 1) from a basis of its
 * CONTENT (`auto` — the pill's width, strip or chip), and yields below it
 * (`yieldClass`). Not `growClass()` / `Fill`: their basis is 0, so a long
 * title beside the lane would keep its whole width and squeeze the views to
 * nothing before it truncated; from a content basis the two share a shortage
 * in proportion, as the bare pill did. That basis depends on the form drawn,
 * but only one way — see {@link useViewsFit}.
 */
const LANE_GROW: CSSProperties = { flexGrow: 1 };

function searchFieldIn(tools: HTMLElement | null): Element | null {
  return tools?.querySelector('[data-part="dv.search"]') ?? null;
}

/**
 * How much narrower the search field in `tools` can still get: its width over
 * its own `min-width`, which only a yielding field has (`searchYield: first`,
 * `SEARCH_WELL_YIELD_CLASS`); 0 for a fixed lane or no field.
 */
function searchGivePx(tools: HTMLElement | null): number {
  const field = searchFieldIn(tools);
  if (!field) return 0;
  const least = lengthPx(getComputedStyle(field).minWidth);
  return least > 0 ? Math.max(0, layoutWidthPx(field) - least) : 0;
}

/**
 * Whether the views strip fits the room its row leaves the views pill. That
 * room is the LANE — the pill and the slack after it, one box taking the
 * row's spare width (the pill yields inside it) — less the pill's own
 * padding and border on the way down to its scroller. The strip's need is
 * its own max-content width, read from it in flow and in its folded holder
 * alike. Each is ONE box's layout width (`layoutWidthPx`: fractional,
 * untransformed), so nothing is a sum of separately rounded boxes.
 *
 * The answer cannot flip. With room to spare the lane is the same width in
 * both forms (the row's slack plus whatever is drawn). Short of room, the
 * row shrinks the lane from its content basis, which is the strip unfolded
 * and the narrower chip folded: the folded lane is never wider than the
 * unfolded one, and it is as wide whenever it has room for the strip. So
 * "overflows unfolded" implies "overflows folded", and "fits folded"
 * implies "fits unfolded".
 *
 * A search field that gives first (`searchYield: first`) still holds room the
 * strip would get: folded, the chip leaves the field its full width, so the
 * lane alone would read too short for a strip that fits once the field has
 * shrunk. What the field can still give counts as room in both forms.
 *
 * Never a sum of the pill and the slack read separately, and never
 * `offsetWidth`: each box rounded on its own, the room read 368 px drawn as
 * a strip (368.2 + 0) and 369 px drawn as a chip (129.7 + 238.5), so a
 * 369 px strip folded, unfolded, and folded again on every pass until
 * after-layout's loop guard threw — 90 times for one equin.ai visitor on the
 * demo's Decisions page (report-1796430664-d5vkzl), 17 on main's Agent
 * Manager (report-1796387248-81y2tz). Measured before paint.
 */
function useViewsFit(enabled: boolean): {
  folded: boolean;
  /** Callback refs (element setters) for the strip, the pill's scroller and
   *  the lane holding the pill and its slack. */
  setProbe: (el: HTMLElement | null) => void;
  setBody: (el: HTMLElement | null) => void;
  setLane: (el: HTMLElement | null) => void;
  /** What shares the scroller's line with the strip (an overlay's lead). */
  setLead: (el: HTMLElement | null) => void;
  /** The tools pill's content box, holding the search field. */
  setTools: (el: HTMLElement | null) => void;
} {
  const [lead, setLead] = useState<HTMLElement | null>(null);
  const [probe, setProbe] = useState<HTMLElement | null>(null);
  const [body, setBody] = useState<HTMLElement | null>(null);
  const [lane, setLane] = useState<HTMLElement | null>(null);
  const [tools, setTools] = useState<HTMLElement | null>(null);
  const [overflows, setOverflows] = useState(false);
  useResizeObserver(
    () =>
      enabled && probe && body && lane
        ? // The field beside its box: a tool leaving the pill widens the field
          // while the pill and the lane keep their widths.
          [probe, body, lane, lead, tools, searchFieldIn(tools)].filter(
            (el) => el !== null,
          )
        : null,
    () => {
      if (!enabled || !probe || !body || !lane) return;
      const room = layoutWidthPx(lane);
      // A box not laid out (a hidden tab) says nothing: keep the answer.
      if (room === 0) return;
      // The pill's chrome between the lane and the strip's line: the
      // scroller's own inset and every box above it, up to the lane.
      let chrome = 0;
      for (
        let el: Element | null = body;
        el !== null && el !== lane;
        el = el.parentElement
      )
        chrome += inlineInsetPx(el);
      // The lead rides in the same line, a gap before the views.
      const beside =
        lead && lead.parentElement
          ? layoutWidthPx(lead) +
            lengthPx(getComputedStyle(lead.parentElement).columnGap)
          : 0;
      setOverflows(
        layoutWidthPx(probe) + beside + chrome >
          room + searchGivePx(tools) + 0.5,
      );
    },
    { beforePaint: true, deps: [enabled, probe, body, lane, lead, tools] },
  );
  return {
    folded: enabled && overflows,
    setProbe,
    setBody,
    setLane,
    setLead,
    setTools,
  };
}

/**
 * The toolbar's `sm` rung, re-stated from the data-view token group's
 * `toolbarControlH` and `toolbarControlIcon` (the density's own `sm` height
 * and glyph by default): a theme sizes its toolbar pills and their glyphs
 * here, never by resizing every `sm` control of the app.
 */
const toolbarControlSize = {
  ...controlHeightSmVar.style("var(--toolbar-control-h)"),
  ...controlIconSmVar.style("var(--toolbar-control-icon)"),
};

/**
 * The two-pill row every DataView toolbar is drawn as — wide and in the
 * compact fold alike: `[lead] [lane: views pill · slack] [tools pill]` (quick filters,
 * when declared, on a row of their own below). Both pills
 * (flat by default, see {@link ToolbarPill}) sit at ONE control size (`sm`,
 * its height the `toolbarControlH` token), so they are the same height and centred on one line at every width; the
 * views pill is the one cell that gives (it scrolls sideways) — after the
 * search field, where the theme says `searchYield: first` — and the row never
 * wraps.
 *
 * `views` / `tools` `null` ⇒ that pill is not drawn at all (no empty pill).
 * `trailing` is a ready-made node in the tools pill's place, for a caller
 * that builds the pill itself (the compact fold's revealed-on-hover pill).
 */
export function PillsRow(
  props: PillsLayoutProps & {
    lead?: ReactNode;
    views: ReactNode;
    /** The views folded into one chip (`ToolbarParts.switcher.chip`), drawn
     *  in place of `views` while they do not fit the room the row leaves the
     *  views pill — never a clipped strip ("Galle…"). `null` / absent: the
     *  views never fold (a surface that asked for the chip alone). */
    foldedViews?: ReactNode;
    /** The quick filters (`ToolbarParts.quickFilters`), in their own pill
     *  on a row under the views and tools; `null` ⇒ no row. */
    quick?: ReactNode;
    tools: ReactNode;
    trailing?: ReactNode;
  },
): ReactNode {
  const {
    overlay = false,
    className = "py-toolbar",
    style,
    lead,
    views,
    foldedViews,
    quick,
    tools,
    trailing,
  } = props;
  const { folded, setProbe, setBody, setLane, setLead, setTools } = useViewsFit(
    foldedViews != null && views != null,
  );
  const viewsContent =
    foldedViews != null && views != null ? (
      <>
        {/* The strip stays mounted in ONE place (its state, an open popover,
            survives a fold): in flow while it fits, else a hidden,
            unclipped probe of its own width beside the chip. */}
        <span
          aria-hidden={folded ? true : undefined}
          inert={folded}
          // eslint-disable-next-line layout/no-adhoc-layout -- the folded strip's measuring holder: out of flow, invisible and zero-height, so the strip keeps its max-content width without taking room or being seen
          className={folded ? FOLDED_STRIP_HOLDER : "contents"}
          style={folded ? FOLDED_STRIP_HOLDER_STYLE : undefined}
        >
          <Line as="span" ref={setProbe} className={rigidClass()}>
            {views}
          </Line>
        </span>
        {folded ? foldedViews : null}
      </>
    ) : (
      views
    );
  const row = (
    <Line
      className={cn("gap-toolbar", quick == null && className)}
      style={quick == null ? { ...toolbarControlSize, ...style } : undefined}
      {...(quick == null ? dataPart("dv.toolbar-rows") : {})}
    >
      {/* Over a click-through band there is no band surface for a bare
          title to sit on (a map shows through), so it rides the views
          pill; in flow it reads on the band, before the pill. */}
      {overlay ? null : lead}
      {/* The lane: the views pill and the slack after it — click-through
          over an overlay band. One box, so the room the views have is one
          width (useViewsFit) — and the add-view button's hover area
          (VIEW_STRIP_HOVER_GROUP): pointing anywhere between the title and
          the tools reveals the "+". */}
      <Line
        ref={setLane}
        className={cn(yieldClass("x"), VIEW_STRIP_HOVER_GROUP)}
        style={LANE_GROW}
      >
        {views == null && !(overlay && lead) ? null : (
          <ToolbarPill
            overlay={overlay}
            give
            label="Views"
            part="dv.views-pill"
            bodyRef={setBody}
          >
            {overlay && lead != null ? (
              <Line as="span" ref={setLead} className={rigidClass()}>
                {lead}
              </Line>
            ) : null}
            {viewsContent}
          </ToolbarPill>
        )}
      </Line>
      {tools == null ? null : (
        <ToolbarPill
          overlay={overlay}
          label="Tools"
          part="dv.tools-pill"
          bodyRef={setTools}
          className={overlay ? undefined : TOOLS_YIELD_CLASS}
        >
          {tools}
        </ToolbarPill>
      )}
      {trailing}
    </Line>
  );
  return (
    <ControlSizeProvider size="sm">
      {quick == null ? (
        row
      ) : (
        // The quick filters narrow the view the row above picked, so they
        // read under it, on a row of their own — never squeezed between the
        // views and the tools.
        <Stack
          gap="xsm"
          className={className}
          style={{ ...toolbarControlSize, ...style }}
          {...dataPart("dv.toolbar-rows")}
        >
          {row}
          <Line className="gap-toolbar">
            <ToolbarPill
              overlay={overlay}
              label="Quick filters"
              part="dv.quick-filters"
            >
              {quick}
            </ToolbarPill>
          </Line>
        </Stack>
      )}
    </ControlSizeProvider>
  );
}

/**
 * The thin rule between the tools pill's controls and its create
 * affordance: a box the line centres (`pillDividerH` × `pillDividerPadX`,
 * 20px tall and `2xs` aside by default), the rule stretching to fill it (a
 * fixed-height rule would itself be the flex item, where the vertical
 * Separator's own `self-stretch` pins it to the top).
 */
export function PillDivider(): ReactNode {
  return (
    <Center
      axis="horizontal"
      className={cn("h-pill-divider px-pill-divider", rigidClass())}
      {...dataPart("dv.pill-divider")}
    >
      <Separator orientation="vertical" className="bg-pill-divider-ink" />
    </Center>
  );
}

export type PillsToolbarProps = ToolbarParts & PillsLayoutProps;

/**
 * `toolbarSpan: column`: the band's rows centred on the surface's reading
 * column (`--dv-measure`, published on the band by a `measure`), as wide as
 * the column the body is drawn in. Without a column (`none`, or no measure)
 * the cap is no cap, so the rows run across the surface as by default
 * (`pane`). A grid item with auto margins no longer stretches, hence the
 * full width under the cap.
 */
const TOOLBAR_SPAN_CLASS = cn(
  "[@container_style(--toolbar-span:column)]:mx-auto",
  "[@container_style(--toolbar-span:column)]:w-full",
  "[@container_style(--toolbar-span:column)]:max-w-(--dv-measure)",
);

/**
 * `searchYield: first`: the tools pill is the cell that gives first (a
 * weight of 10000 against the title's and the views lane's 1: a flex row
 * splits a shortage by weight, and at a mock's `flex: 0 100 …` the lane still
 * lost over half a pixel, enough to fold the views early), down to its own
 * min-content — its search field at `searchWidthMin` (`SEARCH_YIELD_CLASS`,
 * data-view-toolbar), every built-in tool rigid (a caller's `actions` that
 * can shrink shares the squeeze). `never` (the default): rigid, as every pill.
 */
// eslint-disable-next-line layout/no-adhoc-layout -- an ORDER of giving (this cell before the title and the views lane), which yield / rigid cannot say: they answer whether a cell gives, not which gives first
const TOOLS_YIELD_CLASS = cn(
  "[@container_style(--search-yield:first)]:shrink-10000",
);

/**
 * The DataView toolbar's wide layout: one row of
 *
 *     [title] [views pill: the editable switcher strip, "+" on its hover]
 *     ··· [tools pill: search [/] · search scope · controls · tally · actions | create]
 *     [quick filters — on a row of their own, below]
 *
 * the default (`barArrangement`) and the floating arrangement
 * (`floating-toolbar`, `overlay`) alike — they differ only in the row's inset
 * and whether the band under it is click-through. A pinned surface (no
 * switcher) draws no views pill.
 */
export function PillsToolbar({
  surfaceLead,
  title,
  switcher,
  quickFilters,
  search,
  searchScope,
  tally,
  controls,
  actions,
  creators,
  overlay,
  className,
  style,
}: PillsToolbarProps): ReactNode {
  const hasCreators = creators != null && creators !== false;
  return (
    <PillsRow
      overlay={overlay}
      // In flow, the rows may run on the surface's reading column
      // (`toolbarSpan: column`); a floating band's pills float over the view.
      className={cn(className ?? "py-toolbar", !overlay && TOOLBAR_SPAN_CLASS)}
      style={style}
      lead={
        surfaceLead == null ? (
          title
        ) : (
          <>
            {surfaceLead}
            {title}
          </>
        )
      }
      // A surface that asked for the chip alone (`switcherForm="chip"`)
      // gets the chip.
      views={switcher.strip ?? switcher.chip}
      // The strip folds into the chip while it does not fit.
      foldedViews={switcher.strip == null ? null : switcher.chip}
      quick={quickFilters}
      tools={
        <>
          {search}
          {searchScope}
          {controls}
          {tally}
          {/* eslint-disable-next-line row-actions/no-raw-actions-slot -- surface-level toolbar actions, one per DataView, not a per-row cluster */}
          {actions}
          {hasCreators ? (
            <>
              <PillDivider />
              {creators}
            </>
          ) : null}
        </>
      }
    />
  );
}
