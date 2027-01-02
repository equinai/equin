import type { Exemptions } from "@plugins/framework/plugins/tooling/plugins/exempt/core";

export default [
  {
    rule: "surface-parts:no-spacing-in-feature-css",
    paths: ["plugins/gallery/web/components/prompt-bar.css"],
    kind: "local-part",
    part: "PromptDock",
    tried: [
      {
        part: "primitives/css/surface-parts",
        lacks:
          "Part.Panel is a body its host floats; the prompt bar is a glass card centred over the bottom of the tiles under a fade, holding the prompt field over its setting pills, which no host floats",
      },
    ],
    reason:
      "The gallery's floating prompt bar: a glass card centred over the bottom of the tiles, under a fade, holding the prompt field over a row of setting pills and the Generate button — an overlay composer no part draws.",
  },
  {
    rule: "surface-parts:no-spacing-in-feature-css",
    paths: ["plugins/canvas/web/components/canvas-screen.css"],
    kind: "local-part",
    part: "CanvasStage",
    tried: [
      {
        part: "primitives/css/column",
        lacks:
          "Column stacks a rigid header, a scrolling body and a rigid footer; the stage sizes its images to fit the room left by the caption and the history strip, inset from the thread beside it",
      },
    ],
    reason:
      "The canvas's stage column (the request's images as large as fit, its caption and the thread's history strip, inset from the thread beside it) and the history's step chips, ringed around their thumbnails.",
  },
  {
    rule: "surface-parts:no-spacing-in-feature-css",
    paths: ["plugins/canvas/web/components/thread-side.css"],
    kind: "local-part",
    part: "ThreadComposer",
    tried: [
      {
        part: "primitives/css/surface-parts",
        lacks:
          "the thread column is AgentThread's once a thread exists; until then the composer stands at the foot of that same column, which is no pane and no panel",
      },
    ],
    reason:
      "The canvas's empty thread: the first-message composer sits at the foot of the thread column, inset from its edges, until a thread exists and AgentThread takes the column.",
  },
  {
    rule: "surface-parts:no-spacing-in-feature-css",
    paths: ["plugins/gallery/web/components/feed-view.css"],
    kind: "local-part",
    part: "ComparisonCard",
    tried: [
      {
        part: "primitives/css/surface-parts",
        lacks:
          "Part.Card's head is the app's section header row; the comparison card is the prompt over its lanes, inset from its hairline as the mockup draws it",
      },
    ],
    reason:
      "The Feed's comparison: one card holding the send's prompt over its lanes (one per (model, quality) pair, side by side), inset from its hairline like the mockup's card — no part draws a card of lanes.",
  },
  {
    rule: "surface-parts:no-spacing-in-feature-css",
    paths: ["plugins/canvas/web/components/pair-tag.css"],
    kind: "local-part",
    part: "PairTag",
    tried: [
      {
        part: "primitives/css/badge",
        lacks:
          "Badge has no on-media look (a glass capsule over a picture); parked as the on-media Badge (task-1797258302-rbvaaz)",
      },
      {
        part: "primitives/hover-reveal",
        lacks:
          "hover-reveal shows a control on hover and keeps it unclickable while hidden; this caption is never clickable and hides on hover, so the picture shows whole",
      },
    ],
    reason:
      "A comparison picture's (model, quality) pill on its bottom-left corner: a glass capsule over the image, its dot and label inset from its rounded ends.",
  },
  {
    rule: "surface-parts:no-spacing-in-feature-css",
    paths: ["plugins/canvas/web/components/model-mark.css"],
    kind: "local-part",
    part: "ModelMark",
    tried: [
      {
        part: "primitives/css/badge",
        lacks:
          "Badge has no on-media look (a glass chip over a picture); parked as the on-media Badge (task-1797258302-rbvaaz)",
      },
    ],
    reason:
      "A model's mark (its emoji and short word) in a tile's top-left corner: a glass chip over the image, its content inset from its rounded ends.",
  },
] satisfies Exemptions;
