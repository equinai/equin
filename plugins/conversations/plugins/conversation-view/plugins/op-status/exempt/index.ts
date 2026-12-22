import type { Exemptions } from "@plugins/framework/plugins/tooling/plugins/exempt/core";

export default [
  {
    rule: "surface-parts:no-spacing-in-feature-css",
    paths: ["web/internal/activity.css"],
    kind: "local-part",
    part: "OwnOpHead",
    tried: [
      {
        part: "primitives/css/surface-parts",
        lacks:
          "a folding Part.Card head draws a chevron before its title and keeps its second line (`meta`) outside the trigger; here the whole head is the trigger, a headline with the op's five phases under it while folded, and no chevron",
      },
    ],
    reason:
      "The head of the activity panel (prototype proto-1797892842-vh43nt, `.me`): the card's rows run edge to edge, so the card itself has no inset, and its head states its own 14px / 16px and the room after the list's options trigger.",
  },
] satisfies Exemptions;
