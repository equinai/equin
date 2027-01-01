import type { PluginDefinition } from "@plugins/framework/plugins/web-sdk/core";
import { SonataSheet } from "@plugins/apps/plugins/sonata/plugins/notation/web";
import { symbolsPicture } from "./components/picture";
import { readSymbol } from "./components/reading";

export default {
  description:
    "Hover aid of the printed sheet: what the sign, word or line at the pointer is called and what to do at the piano (clefs, accidentals, rests, articulations, ornaments, dynamics, pedal, octave and repeat signs, slurs, hairpins, tempo and expression words). One it has no explanation for says nothing.",
  contributions: [
    SonataSheet.Aid({
      id: "explain-symbols",
      label: "Explain signs and words",
      group: "hover",
      picture: symbolsPicture,
      defaultOn: true,
      about:
        "Point at a sign, a word or a line to read what it is called and what to do.",
      read: readSymbol,
    }),
  ],
} satisfies PluginDefinition;
