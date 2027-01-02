import type { Exemptions } from "@plugins/framework/plugins/tooling/plugins/exempt/core";

export default [
  {
    rule: "surface-parts/no-spacing-in-feature",
    paths: [
      "plugins/curriculum/web/components/chords-section.tsx",
      "plugins/song-index/web/components/song-index-gate.tsx",
      "plugins/trainer/web/components/progress-panel.tsx",
      "plugins/trainer/web/components/song-card.tsx",
    ],
    kind: "debt",
    task: "task-1795999952-4462c1",
    reason:
      "Content that still states its own insets: the chords section, the progress panel and the song card (inside their cards), and the song index gate's centred state (a stand-in that pads itself). The trainer pane is on the pane part (layout page, rollout batch 5). The rest of the app is linted.",
  },
  {
    rule: "surface-parts:no-spacing-in-feature-css",
    paths: ["."],
    kind: "debt",
    task: "task-1795999952-4462c1",
    reason:
      "Not migrated to surface parts yet: 2 stylesheets declare padding or margin. The entry goes when this app is built from parts.",
  },
] satisfies Exemptions;
