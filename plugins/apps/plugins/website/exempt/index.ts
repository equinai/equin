import type { Exemptions } from "@plugins/framework/plugins/tooling/plugins/exempt/core";

export default [
  {
    rule: "surface-parts/no-spacing-in-feature",
    paths: ["."],
    kind: "debt",
    task: "task-1795999952-4462c1",
    reason:
      "Not migrated to surface parts yet: 8 files state their own insets (padding or margin classes, <Inset>). The entry goes when this app is built from parts.",
  },
  {
    rule: "surface-parts:no-spacing-in-feature-css",
    paths: ["."],
    kind: "debt",
    task: "task-1795999952-4462c1",
    reason:
      "Not migrated to surface parts yet: 31 stylesheets declare padding or margin. The entry goes when this app is built from parts.",
  },
  {
    rule: "surface-parts:no-spacing-in-feature-css",
    paths: [
      "plugins/pages/plugins/foundations/web/internal/cards/crossapp.css",
    ],
    kind: "local-part",
    part: "CrossAppPicture",
    tried: [
      {
        part: "primitives/css/grid",
        lacks:
          "a component: the picture is HTML its script writes, where no React part renders; and its one grid is a row track that opens from no height",
      },
    ],
    reason:
      "The Foundations page's drawn picture of one app's view opening inside another: an animated illustration, not a list of anything.",
  },
  {
    rule: "surface-parts:no-spacing-in-feature-css",
    paths: [
      "plugins/pages/plugins/foundations/web/internal/cards/dataview.css",
    ],
    kind: "local-part",
    part: "DataViewPicture",
    tried: [
      {
        part: "primitives/css/grid",
        lacks:
          "a component: the picture is HTML its script writes, where no React part renders",
      },
    ],
    reason:
      "The Foundations page's drawn picture of a DataView switching between its table, gallery, board and chart: an illustration at picture size, not the DataView.",
  },
  {
    rule: "surface-parts:no-spacing-in-feature-css",
    paths: [
      "plugins/pages/plugins/story/plugins/essay/web/components/story-essay.css",
    ],
    kind: "local-part",
    part: "EssayFigures",
    tried: [
      {
        part: "primitives/css/grid",
        lacks:
          "a component where the figures are drawn: their script builds the DOM and animates its rows; and a row's two words as wide as they are with a line filling what is left between them: Grid draws equal columns",
      },
    ],
    reason:
      "The essay's figures: the nested frictions, the chain the reader clicks through, and the two backlogs side by side. The first nest stands still and is React; it keeps the rows of the animated nests it is compared with.",
  },
  {
    rule: "css:no-hand-built-shape:grid",
    paths: [
      "plugins/pages/plugins/story/plugins/data-views/web/internal/styles.ts",
    ],
    kind: "debt",
    task: "task-1798849948-r97r20",
    reason:
      "The data-views essay's picture of the Claude app, ported verbatim from its prototype (proto-1794207359-w7ez6h) as HTML its script writes inside a shadow root, where no React part renders: Grid cannot draw it. A local part once the check accepts one on a module.",
  },
  {
    rule: "css:no-hand-built-shape:sideways-scroll",
    paths: [
      "plugins/pages/plugins/story/plugins/data-views/web/internal/styles.ts",
    ],
    kind: "debt",
    task: "task-1798849948-r97r20",
    reason:
      "The data-views essay's picture of the Claude app, ported verbatim from its prototype (proto-1794207359-w7ez6h) as HTML its script writes inside a shadow root, where no React part renders: Scroll cannot draw it. A local part once the check accepts one on a module.",
  },
  {
    rule: "css:no-hand-built-shape:hover-reveal",
    paths: [
      "plugins/pages/plugins/story/plugins/data-views/web/internal/styles.ts",
    ],
    kind: "debt",
    task: "task-1798849948-r97r20",
    reason:
      "The data-views essay's picture of the Claude app, ported verbatim from its prototype (proto-1794207359-w7ez6h) as HTML its script writes inside a shadow root, where no React part renders: hover-reveal cannot draw it. A local part once the check accepts one on a module.",
  },
  {
    rule: "surface-parts:no-spacing-in-feature-css",
    paths: ["plugins/pages/plugins/privacy/web/components/privacy.css"],
    kind: "local-part",
    part: "PrivacyRecords",
    tried: [
      {
        part: "primitives/css/grid",
        lacks:
          "two unequal columns aligned across every row (a term as wide as the widest, its meaning taking the rest), one column on a phone: Grid draws equal columns (task-1798849431-gu2fna)",
      },
    ],
    reason:
      "The privacy page's list of what a visit records: a term, then what it means, on hairlines.",
  },
  {
    rule: "surface-parts:no-spacing-in-feature-css",
    paths: ["plugins/pages/plugins/tips/web/components/tips.css"],
    kind: "local-part",
    part: "TipsGrid",
    tried: [
      {
        part: "primitives/css/grid",
        lacks:
          "a column count that steps at set widths (three, two under 960px, one under 760px): Grid's count is fixed, or follows one cell width, which no single width matches here (task-1798849431-gu2fna)",
      },
    ],
    reason: "The tips page's cards, three to a row, then two, then one.",
  },
] satisfies Exemptions;
