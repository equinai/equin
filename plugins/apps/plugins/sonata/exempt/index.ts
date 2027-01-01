import type { Exemptions } from "@plugins/framework/plugins/tooling/plugins/exempt/core";

export default [
  {
    rule: "surface-parts/no-spacing-in-feature",
    paths: [
      "plugins/audio/plugins/engine/web/components/volume-control.tsx",
      "plugins/chord-chart/web/components/chord-chart.tsx",
      "plugins/library/web/components/now-playing-bar.tsx",
      "plugins/library/web/components/onboarding.tsx",
      "plugins/library/web/components/player-header.tsx",
      "plugins/library/web/components/section-pane.tsx",
      "plugins/library/web/components/song-library.tsx",
      "plugins/library/web/components/song-peek.tsx",
      "plugins/library/web/components/song-title-field.tsx",
      "plugins/library/web/panes.tsx",
      "plugins/mini-player/web/components/mini-player.tsx",
      "plugins/player/web/components/parts.tsx",
      "plugins/primitives/plugins/jog-wheel/web/internal/jog-wheel.tsx",
      "plugins/primitives/plugins/toolbar-control/web/internal/toolbar-control.tsx",
      "plugins/progress/plugins/loop/web/components/loop-roll-edge.tsx",
      "plugins/progress/plugins/loop/web/components/loop-roll-region.tsx",
      "plugins/progress/plugins/scrubber/web/components/label-lane.tsx",
      "plugins/progress/plugins/sections/web/components/section-label.tsx",
      "plugins/recording/web/components/recording-video.tsx",
      "plugins/rich/plugins/circle-of-fifths/web/components/circle-of-fifths.tsx",
      "plugins/rich/plugins/key-chip/web/components/key-chip.tsx",
      "plugins/rich/plugins/rhythm-controls/web/components/hand-block.tsx",
      "plugins/rich/plugins/swing/web/components/swing-chip.tsx",
      "plugins/songsheet/web/components/songsheet-line.tsx",
      "plugins/songsheet/web/components/songsheet.tsx",
      "plugins/sources/plugins/midi/plugins/folders/web/internal/folder-notice.tsx",
      "plugins/sources/plugins/midi/plugins/folders/web/internal/folder-path.tsx",
      "plugins/sources/plugins/midi/plugins/folders/web/internal/folders-settings.tsx",
      "plugins/sources/plugins/midi/web/loader.tsx",
      "plugins/sources/plugins/musicxml/web/loader.tsx",
      "plugins/sources/plugins/ultimate-guitar/plugins/alignment/web/components/alignment-status.tsx",
      "plugins/sources/plugins/ultimate-guitar/plugins/alignment/web/components/video-replace.tsx",
      "plugins/track-mixer/web/components/track-mixer-panel.tsx",
      "plugins/transpose/web/components/transpose-control.tsx",
    ],
    kind: "debt",
    task: "task-1795999952-4462c1",
    reason:
      "Files that still state their own insets: content inside the player, its header bands and popovers, the library's sections and onboarding, the sources' loaders and settings. The library pane (layout fill, the theme's content inset) and the player's and the song peek's state arms (layout flow) are on the pane part; the immersive player and the ready song peek (their own header bands, no PaneChrome) are not. The rest of the app is linted.",
  },
  {
    rule: "surface-parts:no-spacing-in-feature-css",
    paths: ["."],
    kind: "debt",
    task: "task-1795999952-4462c1",
    reason:
      "Not migrated to surface parts yet: 6 stylesheets declare padding or margin. The entry goes when this app is built from parts.",
  },
  {
    rule: "css:no-hand-built-shape:grid",
    paths: [
      "plugins/chord-chart/web/components/chord-chart.css",
      "plugins/rich/plugins/readout-keyboard/web/components/chord-keyboard-row.css",
      "plugins/sources/plugins/chord-grid/web/chord-grid.css",
    ],
    kind: "debt",
    task: "task-1797265992-7axnr8",
    reason:
      "Hand-built grid in CSS that <Grid> (primitives/css/grid) draws; not yet moved onto it, or declared a local part naming what Grid lacks.",
  },
  {
    rule: "hover-reveal-safety/no-hand-hover-reveal",
    paths: [
      "plugins/primitives/plugins/toolbar-control/web/internal/hover-expand.tsx",
    ],
    kind: "debt",
    task: "task-1797265992-7axnr8",
    reason:
      "Hand-built hover reveal (hidden at rest, shown on hover) that primitives/hover-reveal draws; not yet moved onto it.",
  },
] satisfies Exemptions;
