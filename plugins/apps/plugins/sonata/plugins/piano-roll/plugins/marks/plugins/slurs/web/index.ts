import type { PluginDefinition } from "@plugins/framework/plugins/web-sdk/core";
import { SonataRoll } from "@plugins/apps/plugins/sonata/plugins/piano-roll/plugins/marks/web";
import { slurPicture } from "./components/picture";
import { hasSlurs, slurSigns } from "./internal/slurs";

export default {
  description:
    "The score's slurs on the piano roll: a thin arc behind the notes, from the first to the last. One around others runs outside them, and a hand's second voice has its arcs on the left.",
  contributions: [
    SonataRoll.Mark({
      id: "slurs",
      label: "Slurs",
      group: "playing",
      picture: slurPicture,
      defaultOn: true,
      about: "An arc from the first to the last of the notes to play joined.",
      inSong: hasSlurs,
      signs: slurSigns,
    }),
  ],
} satisfies PluginDefinition;
