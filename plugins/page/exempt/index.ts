import type { Exemptions } from "@plugins/framework/plugins/tooling/plugins/exempt/core";

export default [
  {
    rule: "surface-parts/no-spacing-in-feature",
    paths: ["."],
    kind: "debt",
    task: "task-1795999952-4462c1",
    reason:
      "Not migrated to surface parts yet: 41 files state their own insets (padding or margin classes, <Inset>). The entry goes when this app is built from parts.",
  },
  {
    rule: "hover-reveal-safety/no-hand-hover-reveal",
    paths: [
      "plugins/editor/web/components/block-rail.tsx",
      "plugins/container/web/components/container-corner-label.tsx",
    ],
    kind: "debt",
    task: "task-1798849740-405pv6",
    reason:
      "Two reveals hover-reveal doesn't draw. The rail shows at 60%, and on touch only beside the block holding the caret, where every hover-reveal target shows. A card's corner name answers to the card's frame, drawn by another plugin around blocks with hover-reveal targets of their own: the primitive's one shared group would show theirs too.",
  },
] satisfies Exemptions;
