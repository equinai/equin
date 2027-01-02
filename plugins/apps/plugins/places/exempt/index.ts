import type { Exemptions } from "@plugins/framework/plugins/tooling/plugins/exempt/core";

// Places is built from surface parts (`primitives/css/surface-parts`): its
// feature code states no inset. What follows are its declared local parts —
// shapes the shared list lacks, each a component of its own in
// `places-map/web/parts/`, whose file says why no shared part fits.
const PARTS = "plugins/places-map/web/parts";

export default [
  {
    rule: "surface-parts/no-spacing-in-feature",
    paths: [`${PARTS}/place-card-head.tsx`],
    kind: "local-part",
    part: "PlaceCardHead",
    tried: [
      {
        part: "primitives/css/surface-parts",
        lacks:
          "Part.Panel's media is a hero edge to edge above the body; the pin's head stands half on that hero with the name beside it, an overlap in px of the drop's own size",
      },
    ],
    reason:
      "The pin's head stands half on the card's hero with the name beside it: an overlap of media and body in px of the drop's own size, which no part draws.",
  },
  {
    rule: "surface-parts/no-spacing-in-feature",
    paths: [`${PARTS}/fact-row.tsx`],
    kind: "local-part",
    part: "FactRow",
    tried: [
      {
        part: "primitives/css/row",
        lacks:
          "Row is one interactive line; a fact row is ruled, control-height, led by an icon, holds rich content and an action, and one of them folds out a body under its text",
      },
      {
        part: "primitives/collapsible",
        lacks:
          "Collapsible folds a body under its trigger; here the fold opens under the row's text column, beside the lead icon",
      },
    ],
    reason:
      "A ruled, control-height row led by an icon, holding rich content and an action, one of which folds out a body under its text.",
  },
  {
    rule: "surface-parts/no-spacing-in-feature",
    paths: [`${PARTS}/photo-masonry.tsx`],
    kind: "local-part",
    part: "PhotoMasonry",
    tried: [
      {
        part: "primitives/data-view/masonry",
        lacks:
          "the masonry view picks its column count, gap and corners from a zoom in px, draws rows only and is a whole DataView; the photos are two columns at every width, an xs gap apart, ending on a tile that is no record (task-1798846997-t1iuz6)",
      },
    ],
    reason:
      "A card's photo wall: at most ten photos at their own shapes in two flowing columns at every width, ending on a link tile that is no record.",
  },
  {
    rule: "surface-parts/no-spacing-in-feature",
    paths: [`${PARTS}/media-pill.tsx`],
    kind: "local-part",
    part: "MediaPill",
    tried: [
      {
        part: "primitives/css/badge",
        lacks:
          "Badge has no on-media look (a caption pill lying on a photo); parked as the on-media Badge (task-1797258302-rbvaaz)",
      },
    ],
    reason:
      "A caption pill lying on a photo. Leaf work whose home is Badge, which has no on-media look yet (the design doc leaves leaf work to its own tasks).",
  },
  {
    rule: "surface-parts/no-spacing-in-feature",
    paths: [`${PARTS}/result-row.tsx`],
    kind: "local-part",
    part: "ResultRow",
    tried: [
      {
        part: "primitives/css/row",
        lacks:
          "Row is one interactive line; a result is several lines (thumbnail, facts, note, Save) lit by a hover linked with its map pin and holding controls of its own",
      },
      {
        part: "primitives/data-view",
        lacks:
          "the results are a DataView, whose list row draws one line per record; this is the row's own multi-line content",
      },
    ],
    reason:
      "A multi-line result row (thumbnail, facts, note, Save) lit by a hover linked with its map pin and holding controls of its own.",
  },
  {
    rule: "surface-parts/no-spacing-in-feature",
    paths: [`${PARTS}/fold-line.tsx`],
    kind: "local-part",
    part: "FoldLine",
    tried: [
      {
        part: "primitives/collapsible",
        lacks:
          "Collapsible's trigger sits in a list of rows; a fold line is one rounded line outside any list (the sidebar's title, an earlier answer's bordered summary)",
      },
      {
        part: "primitives/css/row",
        lacks:
          "Row's hover fill and inset are a list row's; a fold line is one bordered or bare rounded line with its own inset",
      },
    ],
    reason:
      "The button of a fold drawn as one rounded line outside any list of rows (the sidebar's title, an earlier answer's bordered summary).",
  },
  {
    rule: "surface-parts/no-spacing-in-feature",
    paths: [`${PARTS}/filter-box.tsx`],
    kind: "local-part",
    part: "FilterBox",
    tried: [
      {
        part: "primitives/css/surface-parts",
        lacks:
          "Part.Card wash tints a card, but a chip group is no card: it takes drag handlers and sits on a chip's distances, not the card's inset",
      },
      {
        part: "primitives/css/cluster",
        lacks:
          "Cluster wraps chips; a chip group here is also a tinted drop target, and a dashed pill takes a chip for a row of its own",
      },
    ],
    reason:
      "The tag filter's sunken box of chip rows, where a group of chips is a tinted drop target and a dashed pill takes a chip for a row of its own: no part is a chip group or a drop zone.",
  },
  {
    rule: "surface-parts/no-spacing-in-feature",
    paths: [`${PARTS}/menu-note.tsx`],
    kind: "local-part",
    part: "MenuNote",
    tried: [
      {
        part: "primitives/css/surface-parts",
        lacks:
          "the tag picker's row menu is a dropdown of the menu primitive, not a part region: nothing puts a note on that menu's text edge",
      },
    ],
    reason:
      "Read-only content handed to the tag picker's row menu, which is a dropdown of the menu primitive and not a part region: nothing puts a note on that menu's text edge.",
  },
  {
    rule: "surface-parts/no-spacing-in-feature",
    paths: [`${PARTS}/pick-bar-frame.tsx`],
    kind: "local-part",
    part: "PickBarFrame",
    tried: [
      {
        part: "primitives/css/surface-parts",
        lacks:
          "Part.Panel's host floats it; the pick bar floats on the map and, on a phone, is pushed down by the measured height of the chips above it, an offset no part states",
      },
    ],
    reason:
      "The pick bar floats on the map and, on a phone, stands under chips whose height is only known measured: it is pushed down by that many px, an offset no part states and no ramp step holds.",
  },
  {
    rule: "surface-parts/no-spacing-in-feature",
    paths: [`${PARTS}/chip-rail.tsx`],
    kind: "local-part",
    part: "ChipRail",
    tried: [
      {
        part: "primitives/css/scroll",
        lacks:
          "the chips already scroll in a Scroll; their inset is from the map's edge under the DataView's search pill, on no surface whose text edge they could take, under a band whose height is only known measured",
      },
    ],
    reason:
      "The phone's floating chips, drawn straight on the map under the DataView's search pill: on no surface whose text edge they could take, and under a band whose height is only known measured.",
  },
] satisfies Exemptions;
