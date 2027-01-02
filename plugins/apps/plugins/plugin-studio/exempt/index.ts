import type { Exemptions } from "@plugins/framework/plugins/tooling/plugins/exempt/core";

export default [
  {
    rule: "surface-parts/no-spacing-in-feature",
    paths: [
      "plugins/compositions/plugins/release/plugins/release-logs/web/components/release-log-section.tsx",
      "plugins/compositions/web/components/compositions-list.tsx",
      "plugins/compositions/web/components/diff-delta.tsx",
      "plugins/contributions/web/components/contributions-view.tsx",
      "plugins/explorer/web/components/explorer-view.tsx",
      "plugins/graph/web/components/graph-view.tsx",
    ],
    kind: "debt",
    task: "task-1795999952-4462c1",
    reason:
      "A pane's own content still states an inset: the strips above a list (the compositions list's block padding and part-at-text rows, the explorer's stats band, the contributions pane's tab and filter strips), the graph canvas's floating controls, a diff chip and a log section's foot. Every pane of this app's own plugins is on the pane part; the rest of the app is linted.",
  },
  {
    rule: "hover-reveal-safety/no-hand-hover-reveal",
    paths: [
      "plugins/explorer/plugins/membership/web/components/membership-band.tsx",
      "plugins/explorer/plugins/child-count/web/components/child-count-badge.tsx",
    ],
    kind: "debt",
    task: "task-1798849740-405pv6",
    reason:
      "The row's pin / graph buttons and its child count take no room until the row is hovered; hover-reveal's targets keep their width at rest, which would push the row's badges and cut its name.",
  },
] satisfies Exemptions;
