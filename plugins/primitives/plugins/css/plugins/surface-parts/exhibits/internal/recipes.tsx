import {
  isolatedExhibit,
  type Exhibit,
} from "@plugins/plugin-meta/plugins/exhibits/core";
import { Badge } from "@plugins/primitives/plugins/css/plugins/badge/web";
import { Grid } from "@plugins/primitives/plugins/css/plugins/grid/web";
import { Pin } from "@plugins/primitives/plugins/css/plugins/pin/web";
import { Stack } from "@plugins/primitives/plugins/css/plugins/spacing/web";
import { Surface } from "@plugins/primitives/plugins/css/plugins/surface/web";
import { Text } from "@plugins/primitives/plugins/css/plugins/text/web";
import {
  Button,
  Input,
} from "@plugins/primitives/plugins/css/plugins/ui-kit/web";
import { hoverRevealTarget } from "@plugins/primitives/plugins/hover-reveal/web";
import { transient } from "@plugins/primitives/plugins/kept-state/core";
import { Part } from "../../web";
import { at, bottomAt, DIMS, Fills, PaneStage, PanelStage, Probe } from "./kit";

// One exhibit per page recipe (research/2026-11-27-global-surface-parts.md,
// "Page archetypes are recipes, not components"): which surface a pane of
// that kind is, to copy. The surface is a part and states the inset; what is
// inside it is the app's own content, written by the app (`Stack gap` for its
// rhythm, no padding). In the app a pane is `<PaneChrome layout>`, which
// renders the `Part.Pane` itself; the stage here stands in for it.
//
// The record-list recipe (a `fill` pane holding a DataView) needs the live
// app, so it lives with a real one, the list of exhibits: `exhibits/recipe-record-list`.

const WIDTHS = [480, 900] as const;
const PANE_TEXT = 16;

// ── Detail of cards: Pane `flow` + a stack of Cards ───────────────────
//
// The detail pane built from slot contributions (a task, a run): each
// contribution is one Card. A card's body is `fill` for a table or a
// DataView, and a card in a card is a well.
const cards = isolatedExhibit({
  id: "surface-parts/recipe-detail-cards",
  label: "Recipe · detail of cards: flow + collapsible Cards",
  widths: WIDTHS,
  render: () => (
    <PaneStage height={520}>
      <Part.Pane
        layout="flow"
        toolbar={
          <>
            <Badge>In progress</Badge>
            <Text variant="caption" tone="muted">
              Filed two days ago · main track
            </Text>
          </>
        }
      >
        <Part.Card title="Prompt" collapsible="open" data-geo="card">
          <Text variant="body">The menu's rows are 4px too far in.</Text>
        </Part.Card>
        <Part.Card
          title="Attempts"
          hint="2 of 3 ok"
          collapsible="open"
          layout="fill"
        >
          <div className="h-16 bg-muted" data-geo="table" />
        </Part.Card>
        <Part.Card title="Output" collapsible="open">
          <Part.Card title="stderr">
            <Text variant="body">A well inside the card.</Text>
          </Part.Card>
          <Text variant="body">The card's own content.</Text>
        </Part.Card>
        <Part.Card title="Archive" hint="1 file" />
      </Part.Pane>
    </PaneStage>
  ),
  geometry: {
    dims: DIMS,
    invariants: [
      at("card", PANE_TEXT),
      // A `fill` body: its child on the card's edge, inside the 1px border.
      at("table", PANE_TEXT + 1),
      { kind: "noClip" },
    ],
  },
});

// ── Canvas: Pane `fill` + the canvas; floating Panels ─────────────────
const canvas = isolatedExhibit({
  id: "surface-parts/recipe-canvas",
  label: "Recipe · canvas pane: fill + a floating Panel",
  widths: WIDTHS,
  render: () => (
    <PaneStage height={360}>
      <Part.Pane layout="fill">
        <div className="relative h-full bg-muted" data-geo="canvas">
          <Pin to="top-left" offset="md" className="w-[220px]">
            <Surface level="overlay">
              <Part.Panel
                header={<Text variant="label">Layers</Text>}
                footer={<Text variant="caption">2 of 5 shown</Text>}
              >
                <Text variant="body">Restaurants</Text>
                <Text variant="body">Coffee</Text>
              </Part.Panel>
            </Surface>
          </Pin>
        </div>
      </Part.Pane>
    </PaneStage>
  ),
  geometry: {
    dims: DIMS,
    invariants: [
      // The canvas fills the pane edge to edge, and its whole height.
      at("canvas", 0),
      { kind: "pinnedRight", slot: "canvas" },
      { kind: "topPack", after: "origin", slot: "canvas", gap: 0 },
      bottomAt("canvas", "stage-end"),
      { kind: "noClip" },
    ],
  },
});

// ── Floating card: Panel `skin="card"` + media ────────────────────────
// A record's detail card over a canvas (the Places place card): a hero edge
// to edge at the top of the scrolling body, content on the card's text edge,
// the main action in the footer.
const CARD_TEXT = 12;
const floatingCard = isolatedExhibit({
  id: "surface-parts/recipe-floating-card",
  label: "Recipe · floating detail card: Panel skin card + media",
  widths: [340],
  render: () => (
    <PanelStage height={320}>
      <Part.Panel
        skin="card"
        media={<div className="h-24 bg-muted" data-geo="media" />}
        footer={<Fills id="footer">Open</Fills>}
      >
        <Text variant="title">
          <Fills id="title">A place</Fills>
        </Text>
        <Part.Full data-geo="full">
          <div className="h-2 bg-muted" />
        </Part.Full>
        <Text variant="body">Open until 22:00</Text>
      </Part.Panel>
    </PanelStage>
  ),
  geometry: {
    dims: DIMS,
    invariants: [
      // The media is on `edge` and directly under the panel's top: no block
      // padding above it.
      at("media", 0),
      { kind: "pinnedRight", slot: "media" },
      { kind: "topPack", after: "origin", slot: "media", gap: 0 },
      // The body starts one card pad under the media, on the card's text edge.
      { kind: "topPack", after: "media", slot: "title", gap: CARD_TEXT },
      at("title", CARD_TEXT),
      at("full", 0),
      // The footer's content is on the same text edge.
      at("footer", CARD_TEXT),
      { kind: "noClip" },
    ],
  },
});

// ── Page: Pane `page` ─────────────────────────────────────────────────
// A pane that is a page: one centred column whose max width and insets are
// the app theme's. The pane states only `page`.
const page = isolatedExhibit({
  id: "surface-parts/recipe-page",
  label: "Recipe · page pane: a centred column, edge still the pane's",
  widths: [480, 1400],
  render: () => (
    <PaneStage height={360}>
      <Part.Pane layout="page">
        <Text variant="title">A page</Text>
        <Text variant="body" as="p">
          <Fills id="prose">
            Content keeps to the page's column however wide the pane is.
          </Fills>
        </Text>
        <Part.Full data-geo="full">
          <div className="h-16 bg-muted" />
        </Part.Full>
        <Part.Card title="See also" data-geo="card">
          <Text variant="body">Another page</Text>
        </Part.Card>
      </Part.Pane>
    </PaneStage>
  ),
  geometry: {
    dims: DIMS,
    invariants: [
      // Whatever the column's inset, a Full reaches the pane's edge.
      // (That the column is centred under the max width is the `page`
      // exhibit's.)
      at("full", 0),
      { kind: "pinnedRight", slot: "full" },
      // A card stands on the column's text edge.
      at("card", 0, "prose-probe"),
      { kind: "noClip" },
    ],
  },
});

// ── Card grid / dashboard: Pane `flow` + a Grid of Cards ──────────────
const cardGrid = isolatedExhibit({
  id: "surface-parts/recipe-card-grid",
  label: "Recipe · card grid: flow + Grid of Cards",
  widths: WIDTHS,
  render: () => (
    <PaneStage height={420}>
      <Part.Pane layout="flow">
        <Grid minCellWidth="200px" gap="md">
          <Part.Card
            data-geo="card"
            title="Places"
            actions={<Badge>New</Badge>}
            footer={<Text variant="caption">Opened yesterday</Text>}
          >
            <Probe id="card-text" />
            <Text variant="body">Saved places on a map.</Text>
            <Part.Full data-geo="card-full">
              <div className="h-12 bg-muted" />
            </Part.Full>
          </Part.Card>
          <Part.Card title="Tasks" collapsible="open">
            <Text variant="body">12 open · 48 done</Text>
          </Part.Card>
          <Part.Card
            title="Mail"
            hint="3 unread"
            meta={<Text variant="caption">Synced a minute ago</Text>}
          >
            <Part.State>Nothing new.</Part.State>
          </Part.Card>
          {/* No body: the card is its header alone. */}
          <Part.Card title="Archive" hint="12 apps" />
        </Grid>
      </Part.Pane>
    </PaneStage>
  ),
  geometry: {
    dims: DIMS,
    invariants: [
      at("card", PANE_TEXT),
      // Inside the card: 1px border, then a Full on the card's edge, text
      // 16px in (the card inset).
      at("card-full", PANE_TEXT + 1),
      at("card-text", PANE_TEXT + 1 + 16),
      { kind: "noClip" },
    ],
  },
});

// ── Tiles: Cards that are one control each ────────────────────────────
// The whole card opens something, and holds a control of its own beside that:
// one shown on hover, one always there.
const cardTiles = isolatedExhibit({
  id: "surface-parts/recipe-card-tiles",
  label: "Recipe · clickable tiles: Card activation + a control inside",
  widths: WIDTHS,
  render: () => (
    <PaneStage height={220}>
      <Part.Pane layout="flow">
        <Grid minCellWidth="170px" gap="md">
          <Part.Card
            inset="compact"
            data-geo="card"
            activation={{ label: "Jazz", to: () => {} }}
          >
            <Probe id="card-text" />
            <Text variant="label">Jazz</Text>
            <Text variant="caption">120 songs</Text>
            <Pin to="top-right" offset="sm" className={hoverRevealTarget}>
              <Button>Play</Button>
            </Pin>
          </Part.Card>
          <Part.Card
            inset="compact"
            activation={{ label: "Soul", to: () => {} }}
          >
            <Text variant="label">Soul</Text>
            <Button>Play</Button>
          </Part.Card>
        </Grid>
      </Part.Pane>
    </PaneStage>
  ),
  geometry: {
    dims: DIMS,
    invariants: [
      at("card", PANE_TEXT),
      at("card-text", PANE_TEXT + 1 + 8),
      { kind: "noClip" },
    ],
  },
});

// ── Chat: Pane `flow` + a footer composer ─────────────────────────────
//
// The footer is ONE bar holding a card over the composer: a block part takes
// a line of its bar, and a bar's content is on `text`, so the composer stands
// under the transcript's text.
const chat = isolatedExhibit({
  id: "surface-parts/recipe-chat",
  label: "Recipe · chat pane: flow + a footer composer",
  widths: WIDTHS,
  render: () => (
    <PaneStage height={420}>
      <Part.Pane
        layout="flow"
        footer={
          <>
            <Part.Card title="2 agents running" hint="4 min" />
            <Input
              data-geo="composer"
              placeholder="Write a message…"
              keep={transient("an exhibit's composer")}
            />
            <Button>Send</Button>
          </>
        }
      >
        <Text variant="label">Can you check the build?</Text>
        <Text variant="body" as="p">
          <Fills id="prose">It passed four minutes ago.</Fills>
        </Text>
        <Part.Card title="Ran ./equin build" hint="3 min">
          <Text variant="body">The tool call's output.</Text>
        </Part.Card>
      </Part.Pane>
    </PaneStage>
  ),
  geometry: {
    dims: DIMS,
    invariants: [
      // The composer starts where the transcript's text does.
      at("composer", 0, "prose-probe"),
      { kind: "noClip" },
    ],
  },
});

// ── Form: Pane `flow` + the app's own fields + a footer ───────────────
//
// The fields are content: the app writes them (a label over a control, one
// `Stack` step apart) and they land on `text` by doing nothing.
const form = isolatedExhibit({
  id: "surface-parts/recipe-form",
  label: "Recipe · form pane: flow + the app's own fields + a footer",
  widths: WIDTHS,
  render: () => (
    <PaneStage height={320}>
      <Part.Pane
        layout="flow"
        footer={
          <>
            <Button variant="ghost">Cancel</Button>
            <Button>Save</Button>
          </>
        }
      >
        <Stack gap="xs">
          <Text variant="caption" tone="muted">
            <Fills id="label">Name</Fills>
          </Text>
          <Input
            data-geo="input"
            defaultValue="Nightly backup"
            keep={transient("an exhibit's field")}
          />
        </Stack>
        <Stack gap="xs">
          <Text variant="caption" tone="muted">
            Schedule
          </Text>
          <Text variant="body">Every night at 02:00</Text>
        </Stack>
      </Part.Pane>
    </PaneStage>
  ),
  geometry: {
    dims: DIMS,
    invariants: [
      // A label and a bare control are on `text`.
      at("label", PANE_TEXT),
      at("input", PANE_TEXT),
      { kind: "noClip" },
    ],
  },
});

export const recipeExhibits: Exhibit[] = [
  cards,
  canvas,
  floatingCard,
  page,
  cardGrid,
  cardTiles,
  chat,
  form,
];
