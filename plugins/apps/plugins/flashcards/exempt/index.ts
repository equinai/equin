import type { Exemptions } from "@plugins/framework/plugins/tooling/plugins/exempt/core";

export default [
  {
    rule: "css:no-hand-built-shape:hover-reveal",
    paths: ["plugins/generate/web/components/generate-more.css"],
    kind: "sanctioned",
    reason:
      "The user decided (D63, dec-1798849163-91qiok) that phones don't show the 10 more button on every lesson row; primitives/hover-reveal always shows its target on touch, so this reveal stays hand-written.",
  },
] satisfies Exemptions;
