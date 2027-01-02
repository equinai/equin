import type { PluginDefinition } from "@plugins/framework/plugins/web-sdk/core";
import { SonataRoll } from "@plugins/apps/plugins/sonata/plugins/piano-roll/plugins/marks/web";
import { LevelNow } from "./components/level-now";
import { loudnessPicture, tempoPicture } from "./components/pictures";
import { hasLoudness, loudnessSigns } from "./internal/loudness";
import { hasTempoWords, tempoSigns } from "./internal/tempo";

export default {
  description:
    "What a score says between its notes, on the piano roll: the dynamics, hairpins and words of expression in a column at the right of the notes, with the level in force at its foot, and the words about speed at the left.",
  contributions: [
    SonataRoll.Mark({
      id: "loudness",
      label: "Loudness",
      group: "playing",
      picture: loudnessPicture,
      defaultOn: true,
      about:
        "How loud to play, at the right of the notes: the level, and where it grows or fades. The level in force stays beside the keyboard.",
      inSong: hasLoudness,
      signs: loudnessSigns,
      foot: LevelNow,
    }),
    SonataRoll.Mark({
      id: "tempo-words",
      label: "Tempo words",
      group: "playing",
      picture: tempoPicture,
      defaultOn: true,
      about:
        "The words about speed, such as Andante or rit., at the left of the notes.",
      inSong: hasTempoWords,
      signs: tempoSigns,
    }),
  ],
} satisfies PluginDefinition;
