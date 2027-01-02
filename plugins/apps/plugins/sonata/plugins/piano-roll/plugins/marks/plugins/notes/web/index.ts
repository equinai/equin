import type { PluginDefinition } from "@plugins/framework/plugins/web-sdk/core";
import { SonataRoll } from "@plugins/apps/plugins/sonata/plugins/piano-roll/plugins/marks/web";
import {
  articulationPicture,
  ornamentsPicture,
  secondVoicePicture,
} from "./components/pictures";
import { articulationSigns, hasArticulation } from "./internal/articulation";
import { hasOrnaments, ornamentSigns } from "./internal/ornaments";
import {
  hasSecondVoice,
  isSecondVoice,
  secondVoiceSigns,
} from "./internal/second-voice";

export default {
  description:
    "What a score writes on its notes, on the piano roll: how each is touched (staccato, tenuto, accent), its ornaments (trill, mordent, turn, grace note, rolled chord, fermata), and a second melody of the same hand in its own colour.",
  contributions: [
    SonataRoll.Mark({
      id: "articulation",
      label: "Articulation",
      group: "playing",
      picture: articulationPicture,
      defaultOn: true,
      about:
        "How to touch a note, just under it: a dot for short, a line for held, a chevron for stronger.",
      inSong: hasArticulation,
      signs: articulationSigns,
    }),
    SonataRoll.Mark({
      id: "ornaments",
      label: "Ornaments",
      group: "playing",
      picture: ornamentsPicture,
      defaultOn: true,
      about: "Trills, turns, grace notes, rolled chords and fermatas.",
      inSong: hasOrnaments,
      signs: ornamentSigns,
    }),
    SonataRoll.Mark({
      id: "second-voice",
      label: "Second voice",
      group: "reading",
      picture: secondVoicePicture,
      defaultOn: true,
      about: "A second melody in the same hand has its own colour.",
      inSong: hasSecondVoice,
      secondColor: isSecondVoice,
      signs: secondVoiceSigns,
    }),
  ],
} satisfies PluginDefinition;
