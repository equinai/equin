import type { Exemptions } from "@plugins/framework/plugins/tooling/plugins/exempt/core";

export default [
  {
    rule: "surface-parts/no-spacing-in-feature",
    paths: [
      "plugins/code-review/web/components/code-review-section.tsx",
      "plugins/code-review/web/components/review-file-row.tsx",
      "plugins/plugin-changes/plugins/file-changes/web/components/file-changes-section.tsx",
      "plugins/plugin-changes/web/components/plugin-change-card.tsx",
      "web/panes.tsx",
      "web/source.tsx",
    ],
    kind: "debt",
    task: "task-1795999952-4462c1",
    reason:
      "Content inside the review pane that still states its own insets (padding classes, <Inset>): the source tab strip and its error line, file rows, change cards. The pane is on the pane part; the rest of the app is linted.",
  },
] satisfies Exemptions;
