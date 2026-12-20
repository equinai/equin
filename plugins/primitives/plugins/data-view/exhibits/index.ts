import { appExhibit } from "@plugins/plugin-meta/plugins/exhibits/core";

// App exhibits: a real DataView reads the field-type slots (cells, groupings,
// filter operators), so it needs the running app. Fixture rows, no writes:
// view edits are drafts and open fold rows are device-local.
export default [
  appExhibit({
    id: "data-view/fold-by",
    label: "Fold by a field (one row per bundle, inside day sections)",
    widths: [420, 720, 1080],
    load: () => import("./internal/fold-by"),
  }),
  appExhibit({
    id: "data-view/owned-list",
    label:
      "A DataView in a scroller the scroll owner owns: list, list not owned, table",
    widths: [1280],
    load: () => import("./internal/owned-list"),
  }),
  appExhibit({
    id: "data-view/list-dense-media",
    label:
      'A mock\'s dense media row: two-line list rows, trailing column vs stackedTrailing "slots"',
    widths: [960],
    load: () => import("./internal/list-dense-media"),
  }),
  appExhibit({
    id: "data-view/drop-rings",
    label:
      "Drop rings: a folder row, a section's empty space, a section header and an empty section's band",
    widths: [520],
    load: () => import("./internal/drop-rings"),
  }),
  appExhibit({
    id: "data-view/many-groups",
    label:
      "A grouped surface of 784 small nested sections (2,990 cards): what a grouped view pays per group",
    widths: [1280],
    load: () => import("./internal/many-groups"),
  }),
];
