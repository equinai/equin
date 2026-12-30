import { appExhibit } from "@plugins/plugin-meta/plugins/exhibits/core";

export default [
  appExhibit({
    id: "place/card-refresh-failed",
    label: "Place card, refresh failed",
    widths: [320, 640],
    load: () => import("./internal/card-refresh-failed"),
  }),
];
