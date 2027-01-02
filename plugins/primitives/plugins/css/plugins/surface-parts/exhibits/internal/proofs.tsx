import { Theme } from "@plugins/primitives/plugins/css/plugins/theme-boundary/web";
import {
  isolatedExhibit,
  regionExhibit,
  type Exhibit,
} from "@plugins/plugin-meta/plugins/exhibits/core";
import { Badge } from "@plugins/primitives/plugins/css/plugins/badge/web";
import { Grid } from "@plugins/primitives/plugins/css/plugins/grid/web";
import { Pin } from "@plugins/primitives/plugins/css/plugins/pin/web";
import { Scroll } from "@plugins/primitives/plugins/css/plugins/scroll/web";
import {
  Inset,
  Stack,
} from "@plugins/primitives/plugins/css/plugins/spacing/web";
import { Sticky } from "@plugins/primitives/plugins/css/plugins/sticky/web";
import { Text } from "@plugins/primitives/plugins/css/plugins/text/web";
import {
  Button,
  Input,
  ScrollArea,
} from "@plugins/primitives/plugins/css/plugins/ui-kit/web";
import { transient } from "@plugins/primitives/plugins/kept-state/core";
import { VirtualRows } from "@plugins/primitives/plugins/virtual-rows/web";
import { defineScriptVar } from "@plugins/primitives/plugins/css/plugins/script-var/web";
import { Part } from "../../web";
import {
  at,
  below,
  DIMS,
  EndProbe,
  endsAt,
  Fills,
  PaneStage,
  PanelStage,
  Probe,
  Reveal,
  Tall,
} from "./kit";

// The measured proofs of research/2026-11-27-global-surface-parts.md: each
// claim the design rests on, written the way it would be hit and held to
// numbers by `./equin check layout-geometry`.
//
// Distances are px from the surface's edge at the default density: a panel is
// 4 + 8 (`space-xs`, `padRowX`), a pane 0 + 16 (`documentPadX`), a card
// 4 + 8 (`padCard` 12 less the row pad).

const PANEL_WIDTHS = [262, 360] as const;
const PANE_WIDTHS = [360, 640] as const;

const PANEL_TEXT = 12;
const PANE_TEXT = 16;
/** One bar: 2.25rem, its 1px hairline included. */
const BAR = 36;

const KEEP = transient("an exhibit's scroller");

/** Something for a Full to hold: a strip as wide as the Full. */
function Band() {
  return <div aria-hidden="true" className="h-2 bg-muted" />;
}

// ── The edge protocol's traps, attempted with a Full ──────────────────
//
// The three traps of an inset said in one place and paid in another
// (research/2026-12-07-global-one-spacing-system-rail-deletion.md).
// `Part.Full` is the one part that steps out of its region, so it is the one
// that could fall in them:
//
// 2. A bleed under a box that pads without publishing overhangs it. An
//    `Inset` holds a Full: it starts and ends at the Inset's content edge,
//    because the padding utility it wears resets the step-out distance.
// 3. A bleed inside a both-axis scroller buys sideways scroll. The panel's
//    body scrolls on both axes; a Full reaches the panel's edges and stops
//    there.
//
// (Trap 1, nested followers each paying, has no spelling: no part adds an
// inset of its own, and a follower in a region is the `region-*` exhibits'.)
const traps = isolatedExhibit({
  id: "surface-parts/traps",
  label: "The edge protocol's traps, attempted with a Full",
  widths: PANEL_WIDTHS,
  render: () => (
    <PanelStage>
      <Part.Panel header={<Text variant="label">Two traps</Text>}>
        <Text variant="caption">2 · a Full under a padder that is no part</Text>
        <Inset pad="md">
          <Probe id="t2-padder" />
          <Part.Full data-geo="t2-full">
            <Band />
          </Part.Full>
          <EndProbe id="t2-padder-end" />
        </Inset>
        <Text variant="caption">3 · edge to edge in a both-axis scroller</Text>
        <Part.Full data-geo="t3-full">
          <Band />
        </Part.Full>
      </Part.Panel>
    </PanelStage>
  ),
  geometry: {
    dims: DIMS,
    invariants: [
      // Trap 2: nothing overhangs the box that pads it.
      at("t2-full", 0, "t2-padder"),
      endsAt("t2-full", "t2-padder-end"),
      // Trap 3: edge to edge, and not one pixel further.
      at("t3-full", 0),
      { kind: "pinnedRight", slot: "t3-full" },
      { kind: "noClip" },
    ],
  },
});

// ── What sits between a region and a Full ─────────────────────────────
//
// The cases real feature code puts between a region and a part: a bare
// string, a `display: contents` wrapper (slot-render puts one around every
// contribution), a plain wrapper box (a `Stack`, a component's own root), and
// every kind of padder that is no part — `Inset`, a raw padding utility, a
// `part-at-text` band — a region class that is no part (`part-inset-md`), and
// a cell that
// does not span the region (a row `Stack`, a `Grid`). Through a wrapper that
// is no padder a Full still reaches the region's edge and loose text is still
// on `text`; under a padder or in a cell, a Full stays inside it.
// (Each padder is measured against its own content edge; that an old
// follower pays nothing in a region is the `region-*` exhibits' claim.)
const wrappers = isolatedExhibit({
  id: "surface-parts/wrappers",
  label: "Wrappers and padders between a region and a Full",
  widths: PANEL_WIDTHS,
  render: () => (
    <PanelStage>
      <Part.Panel header="A bare string in the header">
        A bare string in the body
        <div className="contents">
          <Text variant="body">
            <Fills id="contents-text">Text in a contents wrapper</Fills>
          </Text>
          <Part.Full data-geo="contents-full">
            <Band />
          </Part.Full>
        </div>
        <Stack gap="none">
          <Text variant="body">
            <Fills id="stack-text">Text in a plain wrapper</Fills>
          </Text>
          <Part.Full data-geo="stack-full">
            <Band />
          </Part.Full>
        </Stack>
        <Inset pad="md">
          <Probe id="inset-origin" />
          <Text variant="body">
            <Fills id="inset-text">Text in an Inset</Fills>
          </Text>
          <Part.Full data-geo="inset-full">
            <Band />
          </Part.Full>
        </Inset>
        <div className="pl-lg">
          <Probe id="pl-origin" />
          <Part.Full data-geo="pl-full">
            <Band />
          </Part.Full>
        </div>
        <Probe id="region-box" />
        <div className="part-inset-md">
          <Probe id="region-origin" />
          <Part.Full data-geo="region-full">
            <Band />
          </Part.Full>
        </div>
        <div className="part-at-text">
          <Probe id="follow-origin" />
          <Part.Full data-geo="follow-full">
            <Band />
          </Part.Full>
        </div>
        <Stack direction="row" gap="sm">
          <Text variant="body">Beside</Text>
          <div className="min-w-0 flex-1">
            <Probe id="cell-origin" />
            <Part.Full data-geo="cell-full">
              <Band />
            </Part.Full>
            <EndProbe id="cell-end" />
          </div>
        </Stack>
        <Grid minCellWidth="80px" gap="sm">
          <div>
            <Probe id="grid-origin" />
            <Part.Full data-geo="grid-full">
              <Band />
            </Part.Full>
            <EndProbe id="grid-end" />
          </div>
          <Text variant="body">Second cell</Text>
        </Grid>
      </Part.Panel>
    </PanelStage>
  ),
  geometry: {
    dims: DIMS,
    invariants: [
      // A `display: contents` wrapper: its children are the region's.
      at("contents-text", PANEL_TEXT),
      at("contents-full", 0),
      // A plain wrapper box.
      at("stack-text", PANEL_TEXT),
      at("stack-full", 0),
      // Padders that are no part: nothing leaves them.
      at("inset-text", 0, "inset-origin"),
      at("inset-full", 0, "inset-origin"),
      at("pl-full", 0, "pl-origin"),
      // A region class (it pads and says the distance through the edge
      // protocol): a Full reaches its box edge, as it does a part region's.
      at("region-full", 0, "region-box"),
      at("follow-full", 0, "follow-origin"),
      // A cell that does not span the region: a Full stays inside its cell.
      at("cell-full", 0, "cell-origin"),
      endsAt("cell-full", "cell-end"),
      at("grid-full", 0, "grid-origin"),
      endsAt("grid-full", "grid-end"),
      { kind: "noClip" },
    ],
  },
});

// ── A nested scroller that is not a region ────────────────────────────
//
// `Scroll` on one axis, `Scroll` on both, and a ui-kit `ScrollArea` inside a
// region. Each resets the step-out distances, so a Full inside starts at
// the scroller's own content edge and ends at its end edge: nothing
// is clipped at the start, and nothing buys sideways scroll at the end.
function ScrollerCase({ id }: { id: string }) {
  return (
    <>
      <Probe id={`${id}-start`} />
      <Part.Full data-geo={`${id}-full`}>
        <Band />
      </Part.Full>
      <EndProbe id={`${id}-end`} />
      <Tall px={120} />
    </>
  );
}

function scrollerInvariants(id: string) {
  return [
    at(`${id}-full`, 0, `${id}-start`),
    endsAt(`${id}-full`, `${id}-end`),
  ];
}

const nestedScroller = isolatedExhibit({
  id: "surface-parts/nested-scroller",
  label: "A Full inside a nested scroller that is not a region",
  widths: PANEL_WIDTHS,
  render: () => (
    <PanelStage>
      <Part.Panel header={<Text variant="label">Nested scrollers</Text>}>
        <Scroll axis="y" keep={KEEP} className="h-16">
          <ScrollerCase id="scroll-y" />
        </Scroll>
        <Scroll axis="both" keep={KEEP} className="h-16">
          <ScrollerCase id="scroll-both" />
        </Scroll>
        <ScrollArea className="h-16">
          <ScrollerCase id="scroll-area" />
        </ScrollArea>
        <Probe id="text" />
      </Part.Panel>
    </PanelStage>
  ),
  geometry: {
    dims: DIMS,
    invariants: [
      ...scrollerInvariants("scroll-y"),
      ...scrollerInvariants("scroll-both"),
      ...scrollerInvariants("scroll-area"),
      // The scrollers themselves are ordinary content: on `text`.
      at("scroll-y-start", 0, "text"),
      at("scroll-both-start", 0, "text"),
      at("scroll-area-start", 0, "text"),
      { kind: "noClip" },
    ],
  },
});

// ── Wide content in a Full ────────────────────────────────────────────
//
// A Full holding content wider than the surface, in a panel (its body scrolls
// on both axes) and in a pane (its body scrolls on y and hides x). In both
// the Full's own box still ends on the surface's edge: the wide content
// overflows the Full, it does not widen it. In the panel that overflow
// scrolls the body sideways; in the pane it is cut (a wide
// table scrolls through `data-table`'s own sideways path instead).
const wideFull = isolatedExhibit({
  id: "surface-parts/wide-full",
  label: "Wide content in a Full: the surface's edges do not move",
  widths: PANEL_WIDTHS,
  render: () => (
    <Stack gap="md">
      <PanelStage height={140}>
        <Part.Panel header={<Text variant="label">Panel</Text>}>
          <Part.Full data-geo="panel-full">
            <div className="h-8 w-[600px] bg-muted" />
          </Part.Full>
        </Part.Panel>
      </PanelStage>
      <PaneStage height={140}>
        <Part.Pane layout="flow">
          <Part.Full data-geo="pane-full">
            <div className="h-8 w-[900px] bg-muted" />
          </Part.Full>
        </Part.Pane>
      </PaneStage>
    </Stack>
  ),
  geometry: {
    dims: DIMS,
    invariants: [
      at("panel-full", 0),
      { kind: "pinnedRight", slot: "panel-full" },
      { kind: "pinnedRight", slot: "pane-full" },
      { kind: "noClip" },
    ],
  },
});

// ── A classic (non-overlay) scrollbar ─────────────────────────────────
//
// The page draws its scrollbars here (`::-webkit-scrollbar`), which makes
// them classic: 12px that the scroller's content gives up. The body's gutter
// is stable and the bars reserve the same gutter, so a Full in the body and
// the end of a bar's content stand on ONE edge, 12px in from the panel's.
// The second panel is short (nothing to scroll): its gutter is still there,
// so content does not jump when a list grows long enough to scroll.
const SCROLLBAR = 12;

function ClassicPanel({ id, tall }: { id: string; tall: boolean }) {
  return (
    <Part.Panel
      header={
        <>
          <Text variant="label">Classic scrollbar</Text>
          <EndProbe id={`${id}-header-end`} />
        </>
      }
      footer={
        <>
          <Text variant="caption">Footer</Text>
          <EndProbe id={`${id}-footer-end`} />
        </>
      }
    >
      <Part.Full data-geo={`${id}-full`}>
        <Band />
      </Part.Full>
      <EndProbe id={`${id}-text-end`} />
      {tall ? <Tall px={400} /> : null}
    </Part.Panel>
  );
}

function classicInvariants(id: string) {
  const text = PANEL_TEXT;
  return [
    // The body's edge is one scrollbar in from the panel's.
    {
      kind: "leftPack",
      after: `${id}-full`,
      slot: `${id}-outer-end`,
      gap: SCROLLBAR,
    } as const,
    // The bars' content ends where the body's text does.
    at(`${id}-header-end`, 0, `${id}-text-end`),
    at(`${id}-footer-end`, 0, `${id}-text-end`),
    // …which is one text inset in from the body's edge.
    {
      kind: "leftPack",
      after: `${id}-text-end`,
      slot: `${id}-outer-end`,
      gap: SCROLLBAR + text,
    } as const,
    at(`${id}-full`, 0, `${id}-outer-start`),
  ];
}

const classicScrollbar = isolatedExhibit({
  id: "surface-parts/classic-scrollbar",
  label: "A classic scrollbar: bars and body end on one edge",
  widths: PANEL_WIDTHS,
  render: () => (
    <Stack gap="md" className="surface-parts-classic-scrollbar">
      <style>{`.surface-parts-classic-scrollbar *::-webkit-scrollbar { width: ${SCROLLBAR}px; height: ${SCROLLBAR}px; background: var(--muted); }`}</style>
      {(["tall", "short"] as const).map((id) => (
        <div key={id}>
          <Stack direction="row" gap="none">
            <Probe id={`${id}-outer-start`} />
            <EndProbe id={`${id}-outer-end`} />
          </Stack>
          <div className="h-[160px] bg-popover text-popover-foreground">
            <ClassicPanel id={id} tall={id === "tall"} />
          </div>
        </div>
      ))}
    </Stack>
  ),
  geometry: {
    dims: DIMS,
    invariants: [
      ...classicInvariants("tall"),
      ...classicInvariants("short"),
      { kind: "noClip" },
    ],
  },
});

// ── A sticky child ────────────────────────────────────────────────────
//
// A plain `<Sticky>` child of a pane's body pins directly under the toolbar
// (the body is its own scroller, so there is no offset to compute) and stays
// on `text`: scrolled to the end, it is pinned under the toolbar.
const stickyText = isolatedExhibit({
  id: "surface-parts/sticky-text",
  label: "A sticky child on text, pinned under one toolbar",
  widths: PANE_WIDTHS,
  render: () => (
    <PaneStage height={300}>
      <Part.Pane layout="flow" toolbar={<Text variant="label">Toolbar</Text>}>
        <Tall px={120} />
        <Sticky mask data-geo="sticky-text">
          <Text variant="label">Pinned, on text</Text>
        </Sticky>
        <Tall px={900} />
        <Reveal />
      </Part.Pane>
    </PaneStage>
  ),
  geometry: {
    dims: DIMS,
    invariants: [
      below("sticky-text", BAR),
      at("sticky-text", PANE_TEXT),
      { kind: "noClip" },
    ],
  },
});

// ── Virtualized rows ──────────────────────────────────────────────────
//
// `VirtualRows` places each row in an absolutely positioned wrapper inside a
// sizer. The step-out distance inherits through both, so a windowed Full
// still spans the pane edge to edge — at the top of the list and scrolled to
// its end, where every drawn row is one the window mounted later.
const ITEMS = Array.from({ length: 400 }, (_, i) => `Row ${i}`);

function virtualRows(id: string, scrolled: boolean): Exhibit {
  return isolatedExhibit({
    id,
    label: scrolled
      ? "Virtualized rows in a pane body, scrolled into the list"
      : "Virtualized rows in a pane body",
    widths: PANE_WIDTHS,
    render: () => (
      <PaneStage height={300}>
        <Part.Pane layout="flow">
          <VirtualRows items={ITEMS} estimateSize={28} getKey={(item) => item}>
            {(item, index) => (
              <Part.Full
                data-geo={index % 10 === 0 ? `row-${index}` : undefined}
              >
                <div className="h-7">{item}</div>
              </Part.Full>
            )}
          </VirtualRows>
          {scrolled ? <Reveal /> : null}
        </Part.Pane>
      </PaneStage>
    ),
    geometry: {
      dims: DIMS,
      invariants: [
        // Whichever of the marked rows the window holds: each on the edge.
        ...(scrolled ? [390] : [0, 10]).flatMap((index) => [
          at(`row-${index}`, 0),
          { kind: "pinnedRight", slot: `row-${index}` } as const,
        ]),
        { kind: "noClip" },
      ],
    },
  });
}

// ── Regions under the harness's kit ───────────────────────────────────
//
// Region exhibits: the harness supplies the children (its kit: a bare input,
// button and text, a `display: contents` wrapper, a `part-at-text` follower
// band and a `part-at-edge-pad` row) and asserts every one's content on the
// edge the region published (`edgeAlignment`): each part body is a paid
// region, so a child that knows nothing lands on its text edge.
const regions: Exhibit[] = [
  regionExhibit({
    id: "surface-parts/region-pane-flow",
    label: "Pane flow body, as a region (harness kit)",
    widths: PANE_WIDTHS,
    render: (children) => (
      <PaneStage bare>
        <Part.Pane layout="flow">{children}</Part.Pane>
      </PaneStage>
    ),
  }),
  regionExhibit({
    id: "surface-parts/region-pane-page",
    label: "Pane page body, as a region (harness kit)",
    widths: [360, 1400],
    render: (children) => (
      <PaneStage bare>
        <Part.Pane layout="page">{children}</Part.Pane>
      </PaneStage>
    ),
  }),
  regionExhibit({
    id: "surface-parts/region-panel",
    label: "Panel body, as a region (harness kit)",
    widths: PANEL_WIDTHS,
    render: (children) => (
      <PanelStage bare>
        <Part.Panel header={<Text variant="label">Panel</Text>}>
          {children}
        </Part.Panel>
      </PanelStage>
    ),
  }),
  regionExhibit({
    id: "surface-parts/region-card",
    label: "Card body, as a region (harness kit)",
    widths: PANEL_WIDTHS,
    render: (children) => <Part.Card title="Card">{children}</Part.Card>,
  }),
];

// The other placement: the old contract's children on `edge`, inside a Full
// and inside a `fill` pane body. A follower band (a DataView's rows, a
// `Loading` skeleton) still pays the surface's inset there, so its content is
// on `text`; a row that bleeds does not overhang; loose content is on `edge`.
function OldChildren({ id }: { id: string }) {
  return (
    <>
      <Probe id={`${id}-loose`} />
      <div className="part-at-text">
        <Probe id={`${id}-follower`} />
        <div className="part-at-edge-pad" data-geo={`${id}-bleed-in-follower`}>
          <Probe id={`${id}-bleed-in-follower-text`} />
        </div>
      </div>
      <div className="part-at-edge-pad" data-geo={`${id}-bleed`}>
        bleeds by nothing
      </div>
    </>
  );
}

function oldChildrenInvariants(id: string, text: number) {
  return [
    at(`${id}-loose`, 0),
    at(`${id}-follower`, text),
    // Nothing was applied here (the edge is 0 out), so a box on `edge`
    // steps out by nothing; inside a follower too (a padder, not a region).
    at(`${id}-bleed-in-follower`, text),
    at(`${id}-bleed-in-follower-text`, text),
    at(`${id}-bleed`, 0),
  ];
}

const placementsOnEdge = isolatedExhibit({
  id: "surface-parts/placements-on-edge",
  label: "Followers and bleeds on edge: in a Full, and in a fill pane body",
  widths: PANE_WIDTHS,
  render: () => (
    <div>
      <Probe id="origin" />
      <div className="[--pane-inset:var(--document-pad-x)] part-owed-floor">
        <div className="h-[120px]">
          <Part.Pane layout="flow">
            <Part.Full data-geo="full">
              <OldChildren id="full" />
            </Part.Full>
            <Inset pad="md">
              <Probe id="padder" />
              <Part.Full>
                <div className="part-at-text">
                  <Probe id="padded-full-follower" />
                </div>
              </Part.Full>
            </Inset>
          </Part.Pane>
        </div>
        <div className="h-[120px]">
          <Part.Pane layout="fill">
            <div>
              <OldChildren id="fill" />
              <Part.Full data-geo="fill-full">
                <div className="part-at-text">
                  <Probe id="fill-full-follower" />
                </div>
              </Part.Full>
            </div>
          </Part.Pane>
        </div>
      </div>
      <Part.Card title="Card">
        <Probe id="card-text" />
        <Part.Full data-geo="card-full">
          <div className="part-at-text">
            <Probe id="card-full-follower" />
          </div>
        </Part.Full>
      </Part.Card>
    </div>
  ),
  geometry: {
    dims: DIMS,
    invariants: [
      at("full", 0),
      { kind: "pinnedRight", slot: "full" },
      ...oldChildrenInvariants("full", PANE_TEXT),
      ...oldChildrenInvariants("fill", PANE_TEXT),
      // A Full under a padder stepped out of nothing, so it owes nothing more.
      at("padded-full-follower", 0, "padder"),
      // A Full in a `fill` body keeps the pane's inset for its followers.
      at("fill-full", 0),
      at("fill-full-follower", PANE_TEXT),
      // A Full in a card: its follower is back on the card's text edge.
      at("card-full-follower", 0, "card-text"),
      { kind: "noClip" },
    ],
  },
});

// ── What is owed at a theme boundary ──────────────────────────────────
//
// Nothing declares a floor at a theme scope's root: outside every surface a
// follower pays the chrome pad of the scope it stands in, and inside one the
// scope changes nothing about what the surface says. Each scope here has a
// chrome pad of its own, so a follower that read the wrong one is off.
const SCOPE_PAD = 20;

/** A theme scope's root with a chrome pad of its own, and a follower in it. */
function Scoped({ id }: { id: string }) {
  return (
    <Theme
      name="exhibit:floors"
      surface="none"
      className="[--chrome-pad-x:20px]"
    >
      <div className="part-at-text">
        <Probe id={id} />
      </div>
    </Theme>
  );
}

const floors = isolatedExhibit({
  id: "surface-parts/floors",
  label: "What a follower owes at a theme boundary, in and out of a surface",
  widths: PANE_WIDTHS,
  render: () => (
    <div>
      <Probe id="origin" />
      <Scoped id="bare" />
      <div className="p-md">
        <Probe id="padder" />
        <Scoped id="in-padder" />
      </div>
      <div className="part-at-text">
        <Probe id="follower" />
        <Scoped id="in-follower" />
      </div>
      <div className="[--pane-inset:var(--document-pad-x)] part-owed-floor">
        <Scoped id="in-pane" />
        <div className="part-at-text">
          <Scoped id="in-pane-follower" />
        </div>
        <div className="h-[80px]">
          <Part.Pane layout="flow">
            <Scoped id="in-flow" />
          </Part.Pane>
        </div>
        <div className="h-[80px]">
          <Part.Pane layout="fill">
            <div>
              <Scoped id="in-fill" />
            </div>
          </Part.Pane>
        </div>
      </div>
    </div>
  ),
  geometry: {
    dims: DIMS,
    invariants: [
      // Outside every surface: the scope's own pad, not the page's.
      at("bare", SCOPE_PAD),
      // Inside a box that paid, or moved its content in: nothing more.
      at("in-padder", 0, "padder"),
      at("in-follower", 0, "follower"),
      // Inside a surface: what the surface says.
      at("in-pane", PANE_TEXT),
      // A follower in it paid: a scope inside that one pays nothing again.
      at("in-pane-follower", PANE_TEXT),
      at("in-flow", PANE_TEXT),
      at("in-fill", PANE_TEXT),
      { kind: "noClip" },
    ],
  },
});

// ── Bars, cards, rhythm ───────────────────────────────────────────────

// A card's text edge: its border, then the card inset (`partCardPadX`, 16).
const CARD_PAD = 16;
const CARD_TEXT = PANE_TEXT + 1 + CARD_PAD;

// A card's head: its title and its `meta` lines start on the card's text
// edge, where its body's text does.
const cardHead = isolatedExhibit({
  id: "surface-parts/card-head",
  label: "A card's head: title and meta lines on the card's text edge",
  widths: PANE_WIDTHS,
  render: () => (
    <PaneStage height={220}>
      <Part.Pane layout="flow">
        <Part.Card
          title={<Fills id="card-title">Model call</Fills>}
          hint="2 of 2 ok"
          meta={<Fills id="card-meta">claude · 4 s · 1 200 tokens</Fills>}
        >
          <Probe id="card-text" />
          <Text variant="body">The card's body.</Text>
        </Part.Card>
      </Part.Pane>
    </PaneStage>
  ),
  geometry: {
    dims: DIMS,
    invariants: [
      at("card-title", CARD_TEXT),
      at("card-meta", CARD_TEXT),
      at("card-text", CARD_TEXT),
      { kind: "noClip" },
    ],
  },
});

// Bars. Loose content wraps onto a second line when the bar is too narrow
// (asserted only as "nothing is cut": the wrap itself is seen in the
// screenshot); a block part in a bar takes a whole line (a card over a
// composer); in a `page` pane a bar's content keeps to the column the body's
// text keeps to.
const bars = isolatedExhibit({
  id: "surface-parts/bars",
  label: "Bars: wrapping, holding blocks, on the page column",
  widths: [360, 1400],
  render: () => (
    <PaneStage height={420}>
      <Part.Pane
        layout="page"
        toolbar={
          <>
            <Badge>Workspace</Badge>
            <Badge>Global</Badge>
            <Badge>This machine</Badge>
            <Badge>Defaults</Badge>
            <Badge>Overrides</Badge>
            <Badge>Conflicts</Badge>
            <Badge>History</Badge>
          </>
        }
        footer={
          <>
            <Part.Card data-geo="footer-card">
              <Fills id="footer-card-text">2 agents running</Fills>
            </Part.Card>
            <Input
              data-geo="footer-input"
              placeholder="Write a message…"
              keep={transient("an exhibit's composer")}
            />
            <Button>Send</Button>
          </>
        }
      >
        <Text variant="body" as="p">
          <Fills id="prose">The body's text column.</Fills>
        </Text>
      </Part.Pane>
    </PaneStage>
  ),
  geometry: {
    dims: DIMS,
    invariants: [
      // The footer's blocks start where the body's text does, at both widths
      // (the page inset in a narrow pane, the centred column in a wide one).
      at("footer-card", 0, "prose-probe"),
      at("footer-input", 0, "prose-probe"),
      at("footer-card-text", 1 + CARD_PAD, "prose-probe"),
      // The card takes a line of the bar; the composer is on the next.
      below("footer-input", 4, "footer-card"),
      { kind: "noClip" },
    ],
  },
});

// A card's body. `fill`: one child edge to edge, a follower band inside it
// on the card's text edge. A card in a card is a well, one card inset further
// in. A card with no body is its head alone.
const cardBody = isolatedExhibit({
  id: "surface-parts/card-body",
  label: "A card's body: fill, nested, none",
  widths: PANE_WIDTHS,
  render: () => (
    <PaneStage height={420}>
      <Part.Pane layout="flow">
        <Part.Card title="Events" layout="fill">
          <div data-geo="fill-child">
            <div className="part-at-text">
              <Probe id="fill-follower" />
            </div>
          </div>
        </Part.Card>
        <Part.Card title="Run">
          <Part.Card data-geo="well" title="Caveats">
            <Probe id="well-text" />
            <Text variant="body">A card in a card is a well.</Text>
          </Part.Card>
        </Part.Card>
        <Part.Card data-geo="bare" title="Archive" hint="1 file" />
      </Part.Pane>
    </PaneStage>
  ),
  geometry: {
    dims: DIMS,
    invariants: [
      at("fill-child", PANE_TEXT + 1),
      at("fill-follower", CARD_TEXT),
      at("well", CARD_TEXT),
      at("well-text", CARD_TEXT + 1 + CARD_PAD),
      at("bare", PANE_TEXT),
      { kind: "noClip" },
    ],
  },
});

// A compact card beside a default one (`inset="compact"`), under the values
// a theme writes to draw Jukebox's mock station tiles
// (proto-1792801597-cohp0r: `.card { padding: 10px; border: 1px }`): its
// text stands 10px inside its hairline on every side, while the default card
// beside it keeps the default inset. Written on the stage, as a theme's
// fragments write them on its scope.
const MOCK_TILE_PAD = 10;
const compactPadX = defineScriptVar({
  name: "--part-card-compact-pad-x",
  reach: "subtree",
  why: "the exhibit box stands in for a theme scope; the compact card below reads it",
});
const compactPadEnd = defineScriptVar({
  name: "--part-card-compact-body-pad-bottom",
  reach: "subtree",
  why: "the exhibit box stands in for a theme scope; the compact card below reads it",
});
const cardInset = isolatedExhibit({
  id: "surface-parts/card-inset-compact",
  label: "A compact card beside a default one, under a theme's compact values",
  widths: PANE_WIDTHS,
  render: () => (
    <div
      style={{
        ...compactPadX.style(`${MOCK_TILE_PAD / 16}rem`),
        ...compactPadEnd.style(`${MOCK_TILE_PAD / 16}rem`),
      }}
    >
      <PaneStage height={260}>
        <Part.Pane layout="flow">
          <div>
            <Probe id="compact-top" />
            <Part.Card inset="compact" data-geo="compact">
              <Probe id="compact-text" />
              <Text variant="body">Films</Text>
              <EndProbe id="compact-end" />
            </Part.Card>
            <Probe id="compact-bottom" />
          </div>
          <Part.Card data-geo="default">
            <Probe id="default-text" />
            <Text variant="body">A default card keeps its inset.</Text>
          </Part.Card>
        </Part.Pane>
      </PaneStage>
    </div>
  ),
  geometry: {
    dims: DIMS,
    invariants: [
      at("compact", PANE_TEXT),
      // 1px hairline + the theme's 10px, start side and top.
      at("compact-text", PANE_TEXT + 1 + MOCK_TILE_PAD),
      below("compact-text", 1 + MOCK_TILE_PAD, "compact-top"),
      at("default-text", CARD_TEXT),
      { kind: "noClip" },
    ],
  },
});

// A roomy card (`inset="roomy"`) over a default one, unset and under the
// values a theme writes to draw Jukebox's mock hero (proto-1792801597-cohp0r:
// `.hero { padding: 26px }` over `.panel { padding: 18px }`). Unset, every
// roomy token is the default card's, so it draws as one; set, its text stands
// 26px inside its hairline on the start side and the top while the default
// card beside it keeps its own inset.
const MOCK_HERO_PAD = 26;
const roomyPadX = defineScriptVar({
  name: "--part-card-roomy-pad-x",
  reach: "subtree",
  why: "the exhibit box stands in for a theme scope; the roomy card below reads it",
});
// A headless card keeps its body as far from its top as from its bottom, so
// the hero's top inset is the rung's body bottom.
const roomyPadEnd = defineScriptVar({
  name: "--part-card-roomy-body-pad-bottom",
  reach: "subtree",
  why: "the exhibit box stands in for a theme scope; the roomy card below reads it",
});
function roomyInset(themed: boolean) {
  const pad = themed ? MOCK_HERO_PAD : CARD_PAD;
  return isolatedExhibit({
    id: themed
      ? "surface-parts/card-inset-roomy"
      : "surface-parts/card-inset-roomy-unset",
    label: themed
      ? "A roomy card over a default one, under a theme's roomy values"
      : "A roomy card under no theme value draws as a default card",
    widths: PANE_WIDTHS,
    render: () => (
      <div
        style={
          themed
            ? {
                ...roomyPadX.style(`${MOCK_HERO_PAD / 16}rem`),
                ...roomyPadEnd.style(`${MOCK_HERO_PAD / 16}rem`),
              }
            : undefined
        }
      >
        <PaneStage height={260}>
          <Part.Pane layout="flow">
            <div>
              <Probe id="roomy-top" />
              <Part.Card inset="roomy" data-geo="roomy">
                <Probe id="roomy-text" />
                <Text variant="body">Your taste, mapped</Text>
              </Part.Card>
            </div>
            <Part.Card data-geo="default">
              <Probe id="default-text" />
              <Text variant="body">A default card keeps its inset.</Text>
            </Part.Card>
          </Part.Pane>
        </PaneStage>
      </div>
    ),
    geometry: {
      dims: DIMS,
      invariants: [
        at("roomy", PANE_TEXT),
        // 1px hairline + the rung's inset on the start side.
        at("roomy-text", PANE_TEXT + 1 + pad),
        ...(themed
          ? [below("roomy-text", 1 + MOCK_HERO_PAD, "roomy-top")]
          : []),
        at("default-text", CARD_TEXT),
        { kind: "noClip" as const },
      ],
    },
  });
}
const roomyUnset = roomyInset(false);
const roomyThemed = roomyInset(true);

// Rhythm. The step between the blocks of a body is the surface's skin and no
// surface takes it as a prop: a pane 12, a card 8. Rhythm inside the app's
// own content is the content's (`Stack gap`).
const rhythm = isolatedExhibit({
  id: "surface-parts/rhythm",
  label: "Rhythm: a pane body's step, a card body's step",
  widths: PANE_WIDTHS,
  render: () => (
    <PaneStage height={220}>
      <Part.Pane layout="flow">
        <div className="h-4 bg-muted" data-geo="item-1" />
        <div className="h-4 bg-muted" data-geo="item-2" />
        <Part.Card>
          <div className="h-4 bg-muted" data-geo="card-1" />
          <div className="h-4 bg-muted" data-geo="card-2" />
        </Part.Card>
      </Part.Pane>
    </PaneStage>
  ),
  geometry: {
    dims: DIMS,
    invariants: [
      below("item-2", 12, "item-1"),
      below("card-2", 8, "card-1"),
      { kind: "noClip" },
    ],
  },
});

// The page layout: one centred column whose BOX is at most the theme's page
// max width (default 1180px), on the theme's page inset (24px) on every side;
// the `edge` still the pane's. In a pane narrower than the cap only the inset
// is left. A bar keeps to the column.
function pageExhibit(id: string, width: number, textAt: number) {
  return isolatedExhibit({
    id,
    label: `Pane page: a centred column under the theme's max width (${width}px pane)`,
    widths: [width],
    render: () => (
      <PaneStage height={220}>
        <Part.Pane
          layout="page"
          toolbar={<Fills id="page-bar">A bar keeps to the column.</Fills>}
        >
          <Text variant="body" as="p">
            <Fills id="page-text">A page keeps to its column.</Fills>
          </Text>
          <Part.Full data-geo="page-full">
            <Band />
          </Part.Full>
        </Part.Pane>
      </PaneStage>
    ),
    geometry: {
      dims: DIMS,
      invariants: [
        at("page-text", textAt),
        at("page-bar", textAt),
        // The bar, then the theme's block inset (24px) above the first block.
        below("page-text", BAR + 24),
        // A Full still reaches the pane's edge, out of the column.
        at("page-full", 0),
        { kind: "pinnedRight", slot: "page-full" },
        { kind: "noClip" },
      ],
    },
  });
}
const page = pageExhibit("surface-parts/page", 1400, (1400 - 1180) / 2 + 24);
const pageNarrow = pageExhibit("surface-parts/page-narrow", 900, 24);

const stateInFill = isolatedExhibit({
  id: "surface-parts/state-in-fill",
  label: "A State in a fill body stands on text",
  widths: PANE_WIDTHS,
  render: () => (
    <PaneStage height={160}>
      <Part.Pane layout="fill">
        <Part.State data-geo="state">
          <Fills id="state-text">Nothing to show yet.</Fills>
        </Part.State>
      </Part.Pane>
    </PaneStage>
  ),
  geometry: {
    dims: DIMS,
    invariants: [
      at("state", 0),
      at("state-text", PANE_TEXT),
      { kind: "noClip" },
    ],
  },
});

// A stand-in: a state in place of a `flow` pane's content is in a `fill` body
// (its box on the pane's edge), so the pane states its layout once.
const standIn = isolatedExhibit({
  id: "surface-parts/stand-in",
  label: "A stand-in in a flow pane gets a fill body",
  widths: PANE_WIDTHS,
  render: () => (
    <PaneStage height={160}>
      <Part.Pane layout="flow">
        <Part.StandIn>
          <Fills id="stand-in">Nothing to show yet.</Fills>
        </Part.StandIn>
      </Part.Pane>
    </PaneStage>
  ),
  geometry: {
    dims: DIMS,
    invariants: [at("stand-in", 0), { kind: "noClip" }],
  },
});

// The same in a `page` pane, whose region rule has the same weight: the
// stand-in's comes later and wins, so the state is not in the column.
const standInPage = isolatedExhibit({
  id: "surface-parts/stand-in-page",
  label: "A stand-in in a page pane gets a fill body",
  widths: PANE_WIDTHS,
  render: () => (
    <PaneStage height={160}>
      <Part.Pane layout="page">
        <Part.StandIn>
          <Fills id="stand-in">Nothing to show yet.</Fills>
        </Part.StandIn>
      </Part.Pane>
    </PaneStage>
  ),
  geometry: {
    dims: DIMS,
    invariants: [at("stand-in", 0), { kind: "noClip" }],
  },
});

// The overlay layer: chrome pinned over the body stays between the bars
// while the body scrolls under it.
const overlay = isolatedExhibit({
  id: "surface-parts/overlay",
  label: "A pane's overlay: pinned over the body, above the footer",
  widths: PANE_WIDTHS,
  render: () => (
    <PaneStage height={300}>
      <Part.Pane
        layout="flow"
        footer={<Text variant="caption">Footer</Text>}
        overlay={
          <Pin to="bottom-right" offset="md" data-geo="jump">
            <Button variant="outline">Jump to the end</Button>
          </Pin>
        }
      >
        <Tall px={900} />
        <Reveal />
      </Part.Pane>
    </PaneStage>
  ),
  geometry: {
    dims: DIMS,
    invariants: [
      // 12px above the footer bar (36px), with the body scrolled to its end.
      { kind: "topPack", after: "jump", slot: "stage-end", gap: 12 + BAR },
      { kind: "noClip" },
    ],
  },
});

export const proofExhibits: Exhibit[] = [
  traps,
  wrappers,
  nestedScroller,
  wideFull,
  classicScrollbar,
  stickyText,
  virtualRows("surface-parts/virtual-rows", false),
  virtualRows("surface-parts/virtual-rows-scrolled", true),
  ...regions,
  placementsOnEdge,
  floors,
  cardHead,
  bars,
  cardBody,
  cardInset,
  roomyUnset,
  roomyThemed,
  rhythm,
  page,
  pageNarrow,
  stateInFill,
  standIn,
  standInPage,
  overlay,
];
