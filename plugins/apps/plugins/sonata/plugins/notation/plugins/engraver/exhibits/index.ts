import { appExhibit } from "@plugins/plugin-meta/plugins/exhibits/core";
import { sonataApp } from "@plugins/apps/plugins/sonata/plugins/shell/core";

export default [
  appExhibit({
    id: "sonata-engraver/file",
    label: "Engraved sheet music — any MusicXML file",
    home: sonataApp,
    widths: [900],
    load: () => import("./internal/engraved-file"),
  }),
];
