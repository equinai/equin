import type { Exemptions } from "@plugins/framework/plugins/tooling/plugins/exempt/core";

export default [
  {
    rule: "line/no-raw-single-line-provider",
    paths: ["web/components/media-player.tsx"],
    kind: "sanctioned",
    reason:
      "The player is a fresh flow root with its own box (media-player.css), like a floating panel: it resets the host's single-line contract to false at its root, never asserts a line.",
  },
  {
    rule: "react-compiler:no-silent-skips",
    paths: ["web/components/media-player.tsx"],
    kind: "debt",
    task: "task-1795087496-4w8ni5",
    reason:
      "Left uncompiled by the React Compiler — LiveMediaPlayer (unsupported syntax: Handle TryStatement without a catch clause).",
  },
  {
    rule: "surface-parts/no-spacing-in-feature",
    paths: ["."],
    kind: "debt",
    task: "task-1795999952-4462c1",
    reason:
      "Not migrated to surface parts yet: 1 file states its own insets (padding or margin classes, <Inset>). The entry goes when this app is built from parts.",
  },
  {
    rule: "surface-parts:no-spacing-in-feature-css",
    paths: ["."],
    kind: "debt",
    task: "task-1795999952-4462c1",
    reason:
      "Not migrated to surface parts yet: 1 stylesheet declares padding or margin. The entry goes when this app is built from parts.",
  },
  {
    rule: "css:no-hand-built-shape:hover-reveal",
    paths: ["web/internal/media-player.css"],
    kind: "debt",
    task: "task-1797266017-3g911e",
    reason:
      "Hand-built hover reveal in CSS that primitives/hover-reveal draws; not yet moved onto it.",
  },
] satisfies Exemptions;
