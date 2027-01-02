import type { Exemptions } from "@plugins/framework/plugins/tooling/plugins/exempt/core";

export default [
  {
    rule: "surface-parts/no-spacing-in-feature",
    // The panes are `Part.Pane`s and the section cards `Part.Card`s: what is
    // listed is content inside them, which waits on the frozen content parts.
    paths: [
      "plugins/attempt-view/web/components/attempt-pane.tsx",
      "plugins/automations/web/components/prompt-section.tsx",
      "plugins/decisions/plugins/page-block/web/components/task-decisions-block.tsx",
      "plugins/decisions/web/components/submit-bar.tsx",
      "plugins/decisions/web/components/task-decisions-panel.tsx",
      "plugins/background-supervisors/plugins/pane/web/components/events-section.tsx",
      "plugins/background-supervisors/plugins/pane/web/components/role-detail.tsx",
      "plugins/background-supervisors/plugins/pane/web/components/setting-row.tsx",
      "plugins/task-description/web/components/description-view.tsx",
      "plugins/task-draft-form/web/components/chain-connector.tsx",
      "plugins/task-draft-form/web/components/task-draft-form.tsx",
      "plugins/task-events/web/components/task-events.tsx",
      "plugins/task-preprompt/web/components/preprompt-pill.tsx",
      "plugins/task-triage/web/components/triage-card.tsx",
    ],
    kind: "debt",
    task: "task-1795999952-4462c1",
    reason:
      "Content inside Tasks' panes and cards that still states its own insets (padding or margin classes, <Inset>). The surfaces themselves are parts; the rest of the app is linted.",
  },
  {
    rule: "surface-parts:no-spacing-in-feature-css",
    paths: [
      "plugins/background-supervisors/plugins/spend/web/components/spend.css",
    ],
    kind: "debt",
    task: "task-1795999952-4462c1",
    reason:
      "The spend breakdown's own stylesheet declares padding: content inside a pane, which the surfaces-only pilot left as written.",
  },
  {
    rule: "billing:no-undeclared-host",
    paths: ["machine/internal/repo-info.ts"],
    kind: "sanctioned",
    reason:
      "Builds the repository's github.com web address from the git remote, for links the user opens: never fetched.",
  },
  {
    rule: "css:no-hand-built-shape:grid",
    paths: [
      "plugins/background-supervisors/plugins/spend/web/components/spend.css",
    ],
    kind: "debt",
    task: "task-1798849740-405pv6",
    reason:
      "The spend card's legend: 176px columns, as many as fit, shrinking (to 128px) only when the row is narrower than one, with a 3px row gap and a 12px column gap. Grid's columns stretch to the row (minCellWidth) or never shrink (cellWidth), and it takes one gap for both ways.",
  },
] satisfies Exemptions;
