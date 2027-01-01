import type { Exemptions } from "@plugins/framework/plugins/tooling/plugins/exempt/core";

export default [
  {
    rule: "ids:pk-declared",
    paths: ["server/internal/tables-events.ts"],
    kind: "debt",
    task: "task-1791405297096-jyzsmk",
    reason:
      "A trigger table built by infra/events' defineTriggerEvent, whose shared column set (events/server/internal/base-columns.ts) keys every *_triggers table by a bare uuid. Phase 6 of the unified prefixed ids keys them all at once (uuid -> text + a declared kind) in that one file; delete this entry then.",
  },
  {
    rule: "timer/no-unlisted-timer",
    paths: ["central/internal/refresh-loop.ts"],
    kind: "sanctioned",
    reason:
      "The central runtime has no job queue, so its one periodic task (refresh OAuth tokens before they expire) can only be a timer.",
  },
  {
    rule: "namespace:legacy-host",
    paths: ["central/internal/oauth-flow.test.ts"],
    kind: "sanctioned",
    reason:
      "Pins that a Connect started from main's old address posts its result back there, not to the address main is handed out under.",
  },
  {
    rule: "product-name:legacy-id",
    paths: ["central/internal/oauth-flow.test.ts"],
    kind: "sanctioned",
    reason:
      "Pins that a Connect started from main's old address posts its result back there, not to the address main is handed out under.",
  },
  {
    rule: "react-compiler:no-silent-skips",
    paths: [
      "web/components/account-detail.tsx",
      "web/components/accounts-pane.tsx",
      "web/components/connect-button.tsx",
      "web/components/grant-access-button.tsx",
      "web/components/oauth-client-setup.tsx",
      "web/components/permission-probes.tsx",
    ],
    kind: "debt",
    task: "task-1795087496-4w8ni5",
    reason:
      "Left uncompiled by the React Compiler — account-detail.tsx: IntegrationAccount (calls a hook carried as a value), AccountControls (unsupported syntax: Handle TryStatement with a finalizer ('finally') clause); accounts-pane.tsx: AccountsPane (calls a hook inside a function expression), AccountSummary (calls a hook carried as a value), AccountStatus (calls a hook carried as a value); connect-button.tsx: ConnectButton (unsupported syntax: Handle TryStatement with a finalizer ('finally') clause); grant-access-button.tsx: GrantAccessButton (unsupported syntax: Handle TryStatement with a finalizer ('finally') clause); oauth-client-setup.tsx: OAuthClientSetup (unsupported syntax: Handle TryStatement without a catch clause); permission-probes.tsx: RequirementProbe (calls each requirement's useEnabled, a hook carried as a value — one probe component per contribution, as health-report's StatusProbe).",
  },
  {
    rule: "surface-parts/no-spacing-in-feature",
    paths: [
      "plugins/privileged-access/web/components/main-write-watch-view.tsx",
      "web/components/account-detail.tsx",
      "web/components/accounts-pane.tsx",
    ],
    kind: "debt",
    task: "task-1795999952-4462c1",
    reason:
      "Every pane is on the pane part; what is left is content inside a pane (a caption's and a heading's px-md, a warning box's p-md, a bullet list's pl-4). The rest of the plugin is linted.",
  },
] satisfies Exemptions;
