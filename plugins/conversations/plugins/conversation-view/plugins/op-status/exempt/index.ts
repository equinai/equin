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
          "a folding Part.Card head draws a chevron before its title and keeps its second line (`meta`) outside the trigger; here the whole head is the trigger, a line ending in the chevron with the op's time bar under it while folded",
      },
    ],
    reason:
      "The head of the activity panel (prototype proto-1798020343-95lt6f, `.head`): the card's list pays its own inset, so the card has none, and its head states its own 9px / 14px and the room after the list's options trigger.",
  },
] satisfies Exemptions;
