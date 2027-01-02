import type { Exemptions } from "@plugins/framework/plugins/tooling/plugins/exempt/core";

export default [
  {
    rule: "surface-parts:no-spacing-in-feature-css",
    paths: ["web/components/section-picker.css"],
    kind: "local-part",
    part: "SectionPicker",
    tried: [
      {
        part: "primitives/tree",
        lacks:
          "the tree's rows are its own renderer's; a section line is a hover pill bleeding past the column, with a fold caret, a tri-state box, the title, a known bar and its percentage in fixed tracks",
      },
      {
        part: "primitives/css/grid",
        lacks:
          "Grid's tracks are equal (cols) or sized from one cell width; a section line is five unequal tracks (18px, 20px, the title, 84px, 38px) shared by every level through subgrid",
      },
    ],
    reason:
      "The section picker's lines (prototype proto-1796941087-qzib19, .tn): each a hover pill bleeding past the column by its own inset, a level's caret and tri-state box indented under its parent's — a picker row no tree part draws.",
  },
  {
    rule: "surface-parts:no-spacing-in-feature-css",
    paths: ["web/components/face-picker.css"],
    kind: "local-part",
    part: "FacePicker",
    tried: [
      {
        part: "primitives/css/toggle-chip",
        lacks:
          "a chip box a theme can size (34px tall, 12px in, a 1.5px line, the card's fill at rest): only a DataView's quick filter reads such tokens (task-1798847140-03mgan)",
      },
    ],
    reason:
      "The Show / Recall faces (prototype proto-1796941087-qzib19, .chip): ToggleChips in the prototype's pill — its height, padding, line and resting fill. Their rows are Stack and Cluster.",
  },
  {
    rule: "surface-parts:no-spacing-in-feature-css",
    paths: ["web/components/preset-bar.css"],
    kind: "local-part",
    part: "PresetBar",
    tried: [
      {
        part: "primitives/css/ui-kit",
        lacks:
          "one pill holding a main press and small round icon buttons: ButtonGroup's pill is separate segments, each with its own fill and hover and a seam between them (task-1798847140-03mgan)",
      },
      {
        part: "primitives/css/badge",
        lacks:
          "buttons inside the chip: its trailing slot holds a graphic, and the whole chip is one press (task-1798847140-03mgan)",
      },
    ],
    reason:
      "A preset (prototype proto-1796941087-qzib19, .preset): one pill with its apply press, its known share, an update shown on hover and a delete; the dashed Save pill and the name field that replaces it share its box. Their row is a Cluster.",
  },
] satisfies Exemptions;
