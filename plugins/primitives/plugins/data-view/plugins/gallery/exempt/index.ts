import type { Exemptions } from "@plugins/framework/plugins/tooling/plugins/exempt/core";

export default [
  {
    rule: "collapsible/no-adhoc-disclosure-trigger",
    paths: [
      "web/components/data-card.tsx",
      "web/components/panel-card.tsx",
      "web/components/open-card.tsx",
    ],
    kind: "sanctioned",
    reason:
      "No flaw: a gallery card opened in place (GalleryViewOptions.detail) is not content folding under its trigger — the card itself is redrawn as one full-width grid tile in its place (gridFullRowClass, or a windowed line of its own), the cards after it re-flowing. No fold primitive draws a grid cell changing its span, so the card and the tile's summary state their expanded state themselves.",
  },
] satisfies Exemptions;
