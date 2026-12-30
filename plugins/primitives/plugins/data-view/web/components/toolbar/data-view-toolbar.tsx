import { cn } from "@plugins/primitives/plugins/css/plugins/ui-kit/web";
import {
  type CSSProperties,
  type KeyboardEvent,
  type ReactNode,
  useCallback,
  useMemo,
  useRef,
} from "react";
import { defineScriptVar } from "@plugins/primitives/plugins/css/plugins/script-var/web";
import { Sticky } from "@plugins/primitives/plugins/css/plugins/sticky/web";
import { Pin } from "@plugins/primitives/plugins/css/plugins/pin/web";
import { spaceLength } from "@plugins/primitives/plugins/css/plugins/space-ramp/core";
import {
  rolePickClass,
  rolePickScope,
  Text,
} from "@plugins/primitives/plugins/css/plugins/text/web";
import { Line } from "@plugins/primitives/plugins/css/plugins/line/web";
import { Fill } from "@plugins/primitives/plugins/css/plugins/fill/web";
import { SearchInput } from "@plugins/primitives/plugins/search/web";
import { transient } from "@plugins/primitives/plugins/kept-state/core";
import { Kbd } from "@plugins/primitives/plugins/overlay/plugins/tooltip/web";
import { useSurfaceShortcuts } from "@plugins/primitives/plugins/shortcuts/web";
import { useElementSize } from "@plugins/primitives/plugins/dom/plugins/element-size/web";
import { useIsPhone } from "@plugins/primitives/plugins/dom/plugins/input-mode/web";
import { hoverRevealGroup } from "@plugins/primitives/plugins/hover-reveal/web";
import { DATA_VIEW_PICKS } from "@plugins/ui/plugins/tokens/plugins/data-view/core";
import {
  DATA_VIEW_HEADER_OFFSET_VAR,
  dataPart,
  type CreateOption,
  type DataViewDensity,
  type DataViewSearchSuggestions,
  type QuickFilter,
  type ToolbarArrangement,
  type ToolbarParts,
} from "../../../core";
import { useToolbarControls } from "./use-toolbar-controls";
import { CompactControls } from "./compact-controls";
import { ControlTrigger } from "./control-trigger";
import { CreatorsControl } from "../creators-control";
import { barArrangement } from "./bar-arrangement";
import { SearchWithSuggestions } from "./search-suggestions";
import { QuickFilters } from "./quick-filters";
import { PillsRow, ToolbarPill } from "./pills-toolbar";
import { BandAnchorsBarContext } from "./toolbar-line";
import { focusElement } from "@plugins/primitives/plugins/dom/plugins/scroll-reveal/web";
import {
  useFocusField,
  useJoinedRef,
} from "@plugins/primitives/plugins/dom/plugins/focus-group/web";
import { Stack } from "@plugins/primitives/plugins/css/plugins/spacing/web";
import { useDataViewControls } from "../controls/controls-context";
import { DataViewSearchScopeChip } from "../search-scope-chip";

/**
 * Below this container width the toolbar folds: search AND every control
 * collapse behind one `MdTune` options popover, leaving a single bar of
 * [switcher | actions | create | options]. Sized so the wide layout (search + 3
 * icon controls + view switcher) only ever renders when it genuinely fits —
 * narrow sidebars and split panes get the compact form automatically, with no
 * per-consumer flag.
 *
 * This is the *involuntary* half of the fold. The voluntary half is the
 * surface's own `density` (see below): the two are OR-ed, because a surface that
 * asked for compact chrome does not stop wanting it once it is wide, and a
 * surface that never asked still cannot render the wide row in 200px.
 */
const COMPACT_BREAKPOINT = 360;

/**
 * Below this container width the wide row keeps its shape but its search
 * field narrows: the views pill is the cell that yields, and without this a
 * fixed-width search squeezes it down to a sliver of the active view's name.
 */
const NARROW_SEARCH_BREAKPOINT = 720;

/**
 * Below this container width the wide row is NARROW — the stage a theme can
 * tune through the data-view token group: `searchWidthNarrow` (the search
 * lane; unset = no change here, `w-search` above
 * {@link NARROW_SEARCH_BREAKPOINT} and today's `w-32` below it) and
 * `narrowCreateLabel` (`hide` drops a labelled create button's words; `show`
 * by default). Both are no-ops for a theme that sets neither, so the stage
 * changes nothing by default. Measured like {@link COMPACT_BREAKPOINT} (the
 * band's own width) rather than a CSS container query: making the band a
 * size container would zero its intrinsic width wherever a DataView sits in
 * a shrink-to-fit box.
 */
const NARROW_BREAKPOINT = 760;

/**
 * The search lane on a narrow band above {@link NARROW_SEARCH_BREAKPOINT}:
 * the theme's `searchWidthNarrow`, else the wide lane (`--search-width`) —
 * so unset it is `w-search` exactly.
 */
const NARROW_SEARCH_WIDTH_CLASS =
  "w-[var(--search-width-narrow,var(--search-width))]";

/**
 * `searchYield: first`: the field's lane is ONE grid track,
 * `minmax(searchWidthMin, searchWidth)`, in place of a width — so the field
 * asks for `searchWidth` (its max-content) and can go down to
 * `searchWidthMin` (its min-content), which is what lets the tools pill
 * around it be the first cell to give ({@link PillsToolbar}). Neither a
 * width nor a flex basis says both: a width is rigid in the pill's
 * min-content, and Chromium sizes a pill from its items' content, never
 * their basis (the field then asked for its input's default ~204px). It
 * replaces every lane above, the narrow stages' too: it follows the room
 * the row really has, a capped column's included. The wrapper's one in-flow
 * child is the input (its glyph, hint and clear button are pinned). `never`
 * (the default) draws none of it.
 */
// eslint-disable-next-line layout/no-adhoc-layout -- a lane that asks for one width and gives down to another, which no layout primitive names: a one-track grid is the CSS that has both a min-content and a max-content of its own
const SEARCH_YIELD_CLASS = cn(
  "[@container_style(--search-yield:first)]:w-auto",
  "[@container_style(--search-yield:first)]:grid",
  "[@container_style(--search-yield:first)]:grid-cols-[minmax(var(--search-width-min),var(--search-width))]",
);

/**
 * Where the band's width falls among the breakpoints above — all the toolbar
 * reads of its width, so the band's measure commits only when it crosses one.
 * A raw pixel width re-rendered the toolbar (its search input included) on
 * every frame of a window resize while nothing it draws changed.
 * `unmeasured` until the first measure (0): the wide row, as before.
 */
type BandStage = "unmeasured" | "compact" | "narrow-search" | "narrow" | "wide";

function bandStage({ width }: { width: number }): BandStage {
  if (width <= 0) return "unmeasured";
  if (width < COMPACT_BREAKPOINT) return "compact";
  if (width < NARROW_SEARCH_BREAKPOINT) return "narrow-search";
  if (width < NARROW_BREAKPOINT) return "narrow";
  return "wide";
}

/**
 * The toolbar's search well (the `filled` field), from the data-view token
 * group: its fill, hairline, height, corners and where its text starts
 * (`searchFill`, `searchBorder`, `searchHeight`, `searchRadius`,
 * `searchTextStart`), its words' and placeholder's inks (`searchInk`,
 * `searchPlaceholderInk`), and its glyph's size and ink (`searchIconSize` /
 * `searchIconInk`, on the field's leading pin — its first child). Every
 * default is the `filled` field's own look.
 */
const bandNarrowVar = defineScriptVar({
  name: "--dv-band-narrow",
  reach: "subtree",
  why: "written on the toolbar band, read by a create button anywhere inside it through a container style query (creators-control.tsx), which queries its parent's inherited value",
});
const BAND_NARROW = bandNarrowVar.style("yes");

/**
 * The band's zero-height sizer: its max-content is at least
 * {@link COMPACT_BREAKPOINT} whatever form is drawn, and it never overflows
 * the band (`max-width: 100%`, which an intrinsic contribution ignores). See
 * `bandContent`.
 */
const BAND_SIZER: CSSProperties = {
  width: COMPACT_BREAKPOINT,
  maxWidth: "100%",
  height: 0,
};

/** `searchShortcutHint: hide` drops the search well's trailing `/` hint
 *  (`show` by default). */
const SEARCH_HINT_CLASS =
  "[@container_style(--search-shortcut-hint:hide)]:hidden";

const SEARCH_WELL_CLASS =
  "control-search rounded-search border-search-border bg-search-fill dark:bg-search-fill pl-search-text text-search-ink placeholder:text-search-placeholder-ink";
/** The yielding lane's floor on the input itself: the same `searchWidthMin`
 *  its track has, stated where the views pill can read how much the field may
 *  still give (`useViewsFit`, pills-toolbar). */
const SEARCH_WELL_YIELD_CLASS =
  "[@container_style(--search-yield:first)]:min-w-(--search-width-min)";
const SEARCH_GLYPH_CLASS =
  "[&>:first-child]:text-search-icon-ink [&>:first-child_svg]:size-search-icon";

export interface DataViewToolbarProps {
  /**
   * Attached to the sticky toolbar element so the host can measure its height and
   * publish it as `--dv-header-offset` (grouped views stack their sticky group
   * headers below it).
   */
  stickyRef?: (node: HTMLElement | null) => void;
  title?: ReactNode;
  query: string;
  onQueryChange: (next: string) => void;
  /** Consumer-supplied arbitrary toolbar actions. */
  actions?: ReactNode;
  /**
   * The consumer's create affordances. The toolbar owns the `CreatorsControl`
   * element (built once below) because it is the only component that knows
   * `compact` — a single creator folds to an icon `+` button when narrow.
   */
  creators?: CreateOption[];
  /** `DataViewProps.createLabel`: N creators draw a labelled trigger. */
  createLabel?: string | undefined;
  /** The view switcher, in both forms (strip / collapsed chip). */
  switcher: ToolbarParts["switcher"];
  /** `DataViewProps.quickFilters`; absent or empty → none. */
  quickFilters?: readonly QuickFilter[] | undefined;
  /** Number of view instances — the switcher is hidden when compact unless >1. */
  switcherCount: number;
  /**
   * The surface's declared density. `"compact"` folds the toolbar whatever it
   * measures; `"comfortable"` (the default) leaves the decision to the
   * measurement alone.
   */
  density?: DataViewDensity;
  /** The wide layout; absent → {@link barArrangement}, today's inline bar. */
  arrangement?: ToolbarArrangement;
  /** Whether the list has anything to search (`searchesSomething`): `false`
   *  draws no search field in any form — a field over nothing matches
   *  nothing. */
  searchable: boolean;
  /** The search field's placeholder; default `"Search…"`. */
  searchPlaceholder?: string;
  /** `ToolbarParts.tally`: the active view's tally, drawn — `null` when the
   *  surface asks for none or the view has not reported it. */
  tally?: ReactNode;
  /** The panel under the search field (`DataViewSearch.suggestions`). */
  searchSuggestions?: DataViewSearchSuggestions;
  /** Beside the search field (`DataViewSearch.trailing`). */
  searchTrailing?: ReactNode;
  /** Enter in the search field (`DataViewSearch.onSubmit`). */
  onSearchSubmit?: (query: string, opts: { mod: boolean }) => void;
  /** `ToolbarParts.asideInset`: how far the surface's aside reaches from the
   *  left edge, as a CSS length; default `"0px"` (no aside, or one in its own
   *  column beside the band). */
  asideInset?: string;
  /**
   * The band is the surface's top bar, under the global floating action bar
   * (`useReservesFloatingBar`, read by the host above its own
   * `TopChromeTaken`): it reserves the bar's room on its right — every
   * arrangement, wide or folded — and names itself the bar's anchor, so the
   * bar is centred on the band's line (on its `ToolbarLine`, for an
   * arrangement drawn on several lines). Ignored when the arrangement declares
   * `topBar: false`.
   */
  reservesFloatingBar?: boolean;
  /** `ToolbarParts.surfaceLead`, read by the host above its own
   *  `TopChromeTaken` (pane's `useSurfaceLead`); default none. */
  surfaceLead?: ReactNode;
  /** The body is drawn in a centred reading column (`DataViewProps.measure`),
   *  which the band's row follows: the floating bar's room is then reserved
   *  on both sides, so the row stays centred on the column. */
  measured?: boolean;
}

/**
 * The DataView toolbar — a `<Sticky>` header that adapts to the room it has AND
 * to the room the surface says it is willing to give. Wide and comfortable: the
 * full inline row. Compact — because the surface declared `density="compact"`,
 * or because the toolbar measured itself below {@link COMPACT_BREAKPOINT} — the
 * folded form, which is always exactly ONE bar. The measurement stays in place
 * either way: density only removes the *need* for room, it never asserts there
 * is any, so a compact-by-declaration surface and a compact-by-width one render
 * the same bar. The measurement switch happens before paint, so there is no
 * wide→compact flash.
 *
 * **It names no control.** It used to take `filterControl` / `sortControl` /
 * `fieldsControl` as three ReactNode props built by the host — the
 * collection-consumer rule broken literally, and the reason no plugin could add a
 * toolbar control. Now it reads `DataViewSlots.Control`, drops the ones that do
 * not apply to the active view + schema, orders them, and builds one identical
 * trigger per control.
 */
export function DataViewToolbar({
  stickyRef,
  title,
  query,
  onQueryChange,
  actions,
  creators,
  createLabel,
  switcher,
  quickFilters,
  switcherCount,
  density,
  arrangement = barArrangement,
  searchPlaceholder = "Search…",
  tally = null,
  searchable,
  searchSuggestions,
  searchTrailing,
  onSearchSubmit,
  asideInset = "0px",
  reservesFloatingBar = false,
  surfaceLead = null,
  measured = false,
}: DataViewToolbarProps): ReactNode {
  const [measureRef, stage] = useElementSize(bandStage);
  // The band is the shell's measured sticky element; this toolbar's width
  // probe is the band's content box (`bandContent`, below) — the room the
  // arrangement is actually drawn in, the floating bar's reserved room left
  // out — and never depends on what an arrangement renders.
  const bandRef = useCallback(
    (node: HTMLElement | null) => {
      stickyRef?.(node);
    },
    [stickyRef],
  );
  const searchRef = useRef<HTMLInputElement>(null);
  // The search is the field above the surface's items (the host's focus
  // group): ↓ enters them at the first, ↑ from the first comes back.
  const focusField = useFocusField();
  const searchFieldRef = useJoinedRef<HTMLInputElement>(
    searchRef,
    focusField.ref,
  );
  // A phone folds every band: its width (under 768px, a DataView most often
  // the whole of it) cannot hold the wide row's search lane, controls and
  // views at once, and the views were the cell squeezed to a sliver.
  // An arrangement that draws its own phone form (`phone: "own"`) is not
  // folded there — by the phone, nor by its band's narrow stage, which is
  // what that form is drawn for.
  const phone = useIsPhone();
  const ownPhone = phone && arrangement.phone === "own";
  // One that fits any width itself (`narrow: "own"`) keeps its form in a
  // narrow window too: its controls stay in sight, never behind the fold.
  const tooNarrow = stage === "compact" && arrangement.narrow !== "own";
  const compact = density === "compact" || (!ownPhone && (tooNarrow || phone));
  // Below NARROW_SEARCH_BREAKPOINT (the compact stage included, as before).
  const narrowSearch = stage === "compact" || stage === "narrow-search";
  const narrow = narrowSearch || stage === "narrow";
  // `/` focuses the search, in every wide arrangement (each renders the field
  // inline); the compact fold keeps it behind its options trigger, so there
  // is no field to focus. Surface-scoped, so two surfaces in two tabs never
  // fight over `/`; a plain key, so it yields to any focused text field (the
  // `/` is typed there). With several banded DataViews on one surface, the
  // first mounted one answers.
  // No field (the list has nothing to search): nothing to bind.
  const shortcuts = useMemo(
    () =>
      compact || !searchable
        ? []
        : [
            {
              id: "data-view.focus-search",
              keys: "/",
              label: "Focus search",
              when: () => searchRef.current !== null,
              handler: () => focusElement(searchRef.current, { reveal: true }),
            },
          ],
    [compact, searchable],
  );
  useSurfaceShortcuts(shortcuts);
  // Applicability, ordering and the badge count, derived the one way the
  // hosted trigger derives them too (a read: no triggers and no badge while
  // the controls' layout loads). A non-empty query counts toward the compact
  // trigger's badge, since the fold hides the search field.
  const controls = useToolbarControls();

  // Built once and relocated into whichever branch renders — the toolbar's
  // "each control element is built once" discipline. The compact fold has forms
  // of its own; the wide layout builds each part in the arrangement's forms.
  const {
    forms,
    component: Arrangement,
    spaceBelow,
    overlay,
    topBar,
  } = arrangement;
  // The band itself makes the floating bar's room — never the arrangement,
  // which only draws its row inside it (a custom one used to forget, and the
  // bar covered its end: Mail's Filter button).
  // Two classes: the room is padding, the anchor names the band's box. The
  // pinned band wears the room one box in (below), because its own padding is
  // the `edge` placement's.
  const reserves = reservesFloatingBar && topBar !== false;
  const bandRoom = !reserves
    ? undefined
    : measured
      ? "px-floating-bar-room"
      : "pr-floating-bar-room";
  const bandAnchor = reserves ? "anchor-floating-bar-band" : undefined;
  const bandReserve = reserves ? cn(bandRoom, bandAnchor) : undefined;
  // An overlay arrangement floats the band in BOTH layouts, so the view's inset
  // (the band's measured height) means one thing whatever the width; the
  // compact fold then wears a card of its own (below) rather than floating as
  // a transparent row over the view.
  const floating = overlay === true;
  const fade = !compact && !floating;
  // `null` when the surface declares none, so an arrangement can tell (and
  // drop the divider it would draw before it).
  const creatorsControl =
    creators === undefined || creators.length === 0 ? null : (
      <CreatorsControl
        creators={creators}
        createLabel={createLabel}
        compact={compact}
        form={forms.creators}
      />
    );
  const appearance = compact ? "field" : ownPhone ? "bare" : forms.search;
  // The well's trailing `/` — the key bound above, so only where it works:
  // the wide row's `filled` well, until the band narrows (where the field's
  // lane is too short to spend on it). `bare` draws its own.
  const keyHint =
    appearance === "filled" && !narrowSearch ? (
      <Kbd className={SEARCH_HINT_CLASS}>/</Kbd>
    ) : undefined;
  // The field's text takes the type the theme picks (`DATA_VIEW_PICKS.search`,
  // default the `sm` field's own caption). Not for `bare`, whose text is the
  // body role a pill-filling field draws.
  const pickSearch = appearance !== "bare";
  const searchPick = DATA_VIEW_PICKS.search;
  // May the lane give first (`searchYield: first`)? The field alone in its
  // cell: a suggestions panel's wider lane and a trailing control keep their
  // fixed lane. In flow only: an overlay pill stays rigid (PillsRow).
  const yields =
    !compact &&
    !floating &&
    appearance !== "bare" &&
    searchSuggestions === undefined &&
    searchTrailing === undefined;
  const searchField = (
    <SearchInput
      ref={searchFieldRef}
      {...dataPart("dv.search")}
      {...(pickSearch
        ? {
            className: cn(
              rolePickClass(searchPick.fallback),
              appearance === "filled" && SEARCH_WELL_CLASS,
              yields && SEARCH_WELL_YIELD_CLASS,
            ),
          }
        : {})}
      keep={transient(
        "controlled by DataView: its view state keeps the query (useViewEphemeral, sessionStorage)",
      )}
      value={query}
      onChange={(e) => onQueryChange(e.target.value)}
      onKeyDown={(e: KeyboardEvent<HTMLInputElement>) => {
        if (
          onSearchSubmit !== undefined &&
          e.key === "Enter" &&
          !e.nativeEvent.isComposing
        ) {
          e.preventDefault();
          onSearchSubmit(query, { mod: e.metaKey || e.ctrlKey });
          return;
        }
        // An open suggestions panel takes ↓ (its own handler, on the
        // field's wrapper); the compact fold's field sits in a popover, not
        // above the items.
        if (searchSuggestions?.open === true || compact) return;
        focusField.onKeyDown(e);
      }}
      placeholder={searchPlaceholder}
      appearance={appearance}
      keyHint={keyHint}
      // Wide field: a fixed lane in the inline row — wider when it searches
      // beyond the rows (suggestions). Compact: full width of the options
      // popover (the wrapper's own block box) — hence no width class there.
      // Bare: fills whatever cell the arrangement gives it.
      wrapperClassName={
        !compact && appearance !== "bare"
          ? cn(
              appearance === "filled" && SEARCH_GLYPH_CLASS,
              searchSuggestions !== undefined
                ? "w-80"
                : narrowSearch
                  ? "w-search-narrow"
                  : narrow
                    ? NARROW_SEARCH_WIDTH_CLASS
                    : "w-search",
              yields && SEARCH_YIELD_CLASS,
            )
          : undefined
      }
    />
  );
  // The pick's scope: a box-less wrapper whose vars the input's role-pick
  // class reads (through the field's own wrapper, which inherits them) — an
  // ancestor, as the style-query fallback of an engine without `if()` needs.
  const field = pickSearch ? (
    <span className="contents" style={rolePickScope(searchPick)}>
      {searchField}
    </span>
  ) : (
    searchField
  );
  const fieldWithTrailing =
    searchTrailing === undefined ? (
      field
    ) : (
      <Line className="h-full gap-xs">
        <Fill>{field}</Fill>
        {searchTrailing}
      </Line>
    );
  const searchInput = !searchable ? null : searchSuggestions === undefined ? (
    fieldWithTrailing
  ) : (
    <SearchWithSuggestions
      input={fieldWithTrailing}
      inputRef={searchRef}
      suggestions={searchSuggestions}
      page={phone && !compact}
    />
  );

  // Where the search runs, while a query is typed on a surface offering the
  // choice (`searchEverywhere`): beside the search in the wide row, under it
  // on the fold's first page.
  const { searchScope: scopeChoice } = useDataViewControls();
  const searchScope =
    searchInput !== null && scopeChoice !== null && query.trim() !== "" ? (
      <DataViewSearchScopeChip />
    ) : null;
  const foldedSearch =
    searchScope === null ? (
      searchInput
    ) : (
      <Stack gap="sm">
        {searchInput}
        {searchScope}
      </Stack>
    );

  // Placed by the arrangement (wide: one row, the groups divided) or on the
  // fold's first page (a column). Only one of the two ever renders.
  const hasQuickFilters = quickFilters !== undefined && quickFilters.length > 0;
  const quickFiltersRow = hasQuickFilters ? (
    <QuickFilters quickFilters={quickFilters} layout="row" />
  ) : null;
  const quickFiltersNode = hasQuickFilters ? (
    <QuickFilters quickFilters={quickFilters} layout="column" />
  ) : null;

  const titleNode = title ? (
    <Text as="div" variant="label">
      {title}
    </Text>
  ) : null;

  // The compact fold keeps the two-pill look: the views pill (only when there
  // is more than one view to switch between) and a tools pill holding the
  // actions, the creators and the one options trigger — search and every
  // control folded behind it (a non-empty query counts toward its badge, so
  // a folded-away search is still visible from the closed bar). ONE line,
  // never wrapping: the views pill is the cell that scrolls sideways.
  const hasActions =
    actions !== undefined && actions !== null && actions !== false;
  const toolsAtRest = hasActions || creatorsControl !== null;
  const compactRow = (
    <PillsRow
      overlay={floating}
      {...(floating
        ? {
            className: "p-sm",
            style: {
              paddingLeft: `calc(${asideInset} + ${spaceLength("sm")})`,
            },
          }
        : {})}
      lead={
        surfaceLead === null ? (
          titleNode
        ) : (
          <>
            {surfaceLead}
            {titleNode}
          </>
        )
      }
      views={switcherCount > 1 ? (switcher.strip ?? switcher.chip) : null}
      foldedViews={switcher.strip == null ? null : switcher.chip}
      tools={
        toolsAtRest ? (
          <>
            {/* eslint-disable-next-line row-actions/no-raw-actions-slot -- surface-level toolbar actions, one per DataView, not a per-row cluster */}
            {actions}
            {creatorsControl}
            <CompactControls
              search={foldedSearch}
              quickFilters={quickFiltersNode}
              controls={controls}
              searching={query.length > 0}
            />
          </>
        ) : null
      }
      // A tools pill holding nothing but the hover-revealed trigger would be
      // an empty pill at rest — so there the PILL is what reveals.
      trailing={
        toolsAtRest ? null : (
          <CompactControls
            search={foldedSearch}
            quickFilters={quickFiltersNode}
            controls={controls}
            searching={query.length > 0}
            frame={(node, revealClass) => (
              <ToolbarPill
                overlay={floating}
                label="Tools"
                part="dv.tools-pill"
                className={revealClass}
              >
                {node}
              </ToolbarPill>
            )}
          />
        )
      }
    />
  );

  // A many-line arrangement narrows the bar's anchor to its bar line
  // (`ToolbarLine`, which reads this), so the bar stays on that line whatever
  // grows under it. The compact fold is always one line: the band is its line.
  const bandBody = !compact ? (
    <BandAnchorsBarContext value={bandReserve !== undefined}>
      <Arrangement
        surfaceLead={surfaceLead}
        title={titleNode}
        switcher={switcher}
        quickFilters={quickFiltersRow}
        search={searchInput}
        query={query}
        searchScope={searchScope}
        tally={tally}
        controls={
          controls.kind === "known"
            ? controls.items.controls.map((c) => (
                <ControlTrigger key={c.id} control={c} form={forms.controls} />
              ))
            : // Not known yet (or failed with no layout ever known): no
              // triggers — never a claim that nothing narrows this view.
              null
        }
        foldedControls={
          <CompactControls
            controls={controls}
            searching={false}
            revealOnHover={false}
            form={forms.controls}
          />
        }
        actions={actions}
        creators={creatorsControl}
        asideInset={asideInset}
        phone={ownPhone}
      />
    </BandAnchorsBarContext>
  ) : (
    compactRow
  );
  // The narrow stage, published to the band's content as a var a style query
  // reads (`--dv-band-narrow`): a create button anywhere in the band — the
  // host's or a surface's own — follows the theme's `narrowCreateLabel`.
  //
  // The same box fixes what the band claims when its host is sized to its
  // content (an auto grid track, a float, a shrink-to-fit flex item): ONE
  // `minmax(0, 1fr)` track (min-content 0), and a zero-height sizer row
  // `COMPACT_BREAKPOINT` wide, capped at the track (max-content at least the
  // breakpoint). Both are the same whatever form is drawn, so in such a host
  // the band is min(its max-content, the room) — at least the breakpoint
  // exactly when the room is — and the stage it picks can never move the
  // width it is measured from. Without it each form claimed its own widths:
  // the compact fold's views strip asked 382px of min-content (above the
  // breakpoint it is drawn under), the capsule's wide row 181px of
  // max-content (below the one it is drawn above), and the band flipped
  // between them every frame (report-1795711185-g5kpk7: a 59/s loop on Home).
  // Under a definite width (most hosts) neither changes anything.
  // The band pays the surface's inset for whatever is drawn in it (the `text`
  // placement, `part-at-text`): an arrangement — the default bar or a
  // surface's own — and the compact fold hand over bare content and state no
  // inset. Not a floating band: its cards stand on the surface's edge, at
  // the inset the overlay arrangement states itself.
  const bandPaid = floating ? (
    bandBody
  ) : (
    <div className="part-at-text">{bandBody}</div>
  );
  const bandContent = (
    <div
      ref={measureRef}
      // eslint-disable-next-line layout/no-adhoc-layout -- the band's intrinsic-width policy (above): a one-track minmax(0, 1fr) grid, min-content 0 under any form; no layout primitive declares what a box contributes to its host's intrinsic size
      className="grid grid-cols-[minmax(0,1fr)]"
      style={narrow ? BAND_NARROW : undefined}
    >
      {bandPaid}
      <div aria-hidden style={BAND_SIZER} />
    </div>
  );

  return (
    // `nav` (not the default `raised`) so the toolbar out-stacks the grouped
    // views' own sticky group headers (`raised`): an outgoing group header slides
    // UNDER the toolbar instead of painting over it during the sticky hand-off.
    //
    // `hoverRevealGroup` anchors the compact options trigger's reveal on the
    // TOOLBAR BAND, not on the DataView root: the trigger belongs to the bar, so
    // the bar is what you point at to get it back. Anchored on the root, grazing
    // any row — while reading the list, or on the way somewhere else entirely —
    // flickered a control in the far top corner, unconnected to anything the
    // user was doing. It rides the `<Sticky>` rather than the bar `<div>` inside
    // it (same box, one element out), so the pill row inside owns its own box.
    // Pure CSS (`group-hover`), so hovering costs zero re-renders; the state
    // hook would re-render every windowed row on each pointer enter/leave.
    <>
      {floating ? (
        // Floating: the band spans the surface's top edge over the view —
        // transparent (no mask: the view shows between the cards) and
        // click-through (`decorative`), each card opting back in. It never
        // scrolls: it is a child of the surface root, not of the view's
        // scroller.
        <Pin
          to="top"
          stretch
          decorative
          layer="nav"
          ref={bandRef}
          className={cn(hoverRevealGroup, bandReserve)}
          {...dataPart("dv.toolbar")}
        >
          {bandContent}
        </Pin>
      ) : (
        // The pinned band stands on the region's `edge` with its pad
        // (`part-at-edge-pad`): in a region that paid (a `flow` pane, a card)
        // its mask spans the surface, so a row scrolling under it does not
        // show in the gutter beside it; its content stays where it was. In a
        // region that owes (a `fill` body) the class does nothing and the
        // follower inside pays. The floating bar's room is one box in: the
        // band's own padding is the placement's.
        <Sticky
          edge="top"
          mask
          layer="nav"
          ref={bandRef}
          // The band's rule (`toolbarRuleBottom`, none by default) is on
          // the pinned band itself: it spans the surface's edge with the
          // mask and stays under the bar while it sticks.
          className={cn(
            hoverRevealGroup,
            "part-at-edge-pad border-b-toolbar-rule",
            bandAnchor,
          )}
          {...dataPart("dv.toolbar")}
        >
          {bandRoom === undefined ? (
            bandContent
          ) : (
            <div className={bandRoom}>{bandContent}</div>
          )}
        </Sticky>
      )}
      {/* The wide band's fade: content scrolls UNDER the band and dissolves
        into it. Its own zero-height `<Sticky mask="fade">` pinned at the
        band's bottom (the measured header offset), NOT the band's own
        `mask="fade"`: the band is `nav`, so its tail would paint over the
        group headers pinned right under it, washing their labels out. This
        tail is `raised` and comes BEFORE the views in the DOM, so a pinned
        group header (also `raised`, later) covers it, while rows (no layer)
        pass under it. The compact fold keeps the plain opaque band: its
        tight rhythm has no runway for a tail (below). */}
      {fade ? (
        <Sticky
          edge="top"
          mask="fade"
          layer="raised"
          aria-hidden
          className="part-at-edge-pad"
          style={{ top: `var(${DATA_VIEW_HEADER_OFFSET_VAR}, 0px)` }}
        />
      ) : null}
      {/* The arrangement's space below the band (for the default bar, the
        fade's runway: at rest the first row starts where the tail has
        faded out). A sibling of the `<Sticky>`, not padding inside it, so it
        scrolls away with the content instead of growing the pinned band (and
        the measured header offset). */}
      {!compact && !floating && spaceBelow ? (
        <div aria-hidden style={{ height: spaceBelow }} />
      ) : null}
    </>
  );
}
