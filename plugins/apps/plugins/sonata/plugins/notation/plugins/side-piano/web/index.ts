import type { PluginDefinition } from "@plugins/framework/plugins/web-sdk/core";
import { SonataSheet } from "@plugins/apps/plugins/sonata/plugins/notation/web";
import { sidePianoPicture } from "./components/picture";
import { SidePiano } from "./components/side-piano";

export default {
  description:
    "Learning aid of the printed sheet: a piano standing beside each line, its white keys level with the staff's lines and spaces, lit by the notes sounding or pointed at. It reads the clef and the octave sign in force there.",
  contributions: [
    SonataSheet.Aid({
      id: "side-piano",
      label: "Piano beside the staff",
      group: "reading",
      picture: sidePianoPicture,
      defaultOn: true,
      under: SidePiano,
      wideGutter: true,
    }),
  ],
} satisfies PluginDefinition;
