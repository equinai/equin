import { appExhibit } from "@plugins/plugin-meta/plugins/exhibits/core";

// App exhibits: a real DataView reads the field-type slots and the view
// registry, so it needs the running app. Fixture rows, no writes: view edits
// are drafts.
export default [
  appExhibit({
    id: "gallery/many",
    label: "Gallery: 240 cards (windowed), and grouped by shelf",
    widths: [1280],
    load: () => import("./internal/many"),
  }),
  appExhibit({
    id: "gallery/open-in-place",
    label: "Gallery: a card opened in place (and the same records as rows)",
    widths: [1280],
    load: () => import("./internal/open-in-place"),
  }),
  appExhibit({
    id: "gallery/tile",
    label: "Gallery: tile cards — a centred mark over its words, no picture",
    widths: [1280],
    load: () => import("./internal/tile"),
  }),
];
