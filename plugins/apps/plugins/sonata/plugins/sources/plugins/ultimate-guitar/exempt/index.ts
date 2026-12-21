import type { Exemptions } from "@plugins/framework/plugins/tooling/plugins/exempt/core";

export default [
  {
    rule: "no-db-backed-notify",
    paths: [
      "machine/internal/tab-served.ts",
      "machine/internal/search-served.ts",
    ],
    kind: "sanctioned",
    reason:
      "ugTab and ugSearch are a third party's answer to one question (`fixed`), read from UG's mobile API and nowhere else. The check reaches Postgres only through the ultimate-guitar billing client's generic body (its metering deps); that service counts nothing (cost free, limits uncounted), so its fetch never touches the database — no write can make an answer stale.",
  },
  {
    rule: "ids:pk-declared",
    paths: ["server/internal/tables-tab-saved.ts"],
    kind: "debt",
    task: "task-1791405297096-jyzsmk",
    reason:
      "A trigger table built by infra/events' defineTriggerEvent, whose shared column set (events/server/internal/base-columns.ts) keys every *_triggers table by a bare uuid. Phase 6 of the unified prefixed ids keys them all at once (uuid -> text + a declared kind) in that one file; delete this entry then.",
  },
  {
    rule: "react-compiler:no-silent-skips",
    paths: ["web/components/ug-import-dialog.tsx", "web/loader.tsx"],
    kind: "debt",
    task: "task-1795087496-4w8ni5",
    reason:
      "Left uncompiled by the React Compiler — ug-import-dialog.tsx: UgImportDialog (unsupported syntax: Handle TryStatement without a catch clause); loader.tsx: UltimateGuitarLoader (unsupported syntax: Handle TryStatement with a finalizer ('finally') clause).",
  },
] satisfies Exemptions;
