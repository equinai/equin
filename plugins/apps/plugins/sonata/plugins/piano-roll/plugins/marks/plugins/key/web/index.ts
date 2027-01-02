import type { PluginDefinition } from "@plugins/framework/plugins/web-sdk/core";
import { SonataRoll } from "@plugins/apps/plugins/sonata/plugins/piano-roll/plugins/marks/web";
import { KeyStaff } from "./components/key-staff";
import { outsidePicture, signaturePicture } from "./components/pictures";
import { hasKey, outsideKeySigns } from "./internal/outside-key";

export { accidentalTop, outsideKey } from "./internal/outside-key";

export default {
  description:
    "The key on the piano roll: a small staff in its corner with the key signature in force at the playhead, and a ♮, ♯ or ♭ beside each note that is not what the signature says.",
  contributions: [
    SonataRoll.Mark({
      id: "key-signature",
      label: "Key signature",
      group: "reading",
      picture: signaturePicture,
      defaultOn: true,
      about:
        "The sharps or flats the sheet writes once, at the start of each line: they hold for every note of that name.",
      inSong: hasKey,
      corner: KeyStaff,
    }),
    SonataRoll.Mark({
      id: "outside-key",
      label: "Notes outside the key",
      group: "reading",
      picture: outsidePicture,
      defaultOn: true,
      about:
        "A ♮, ♯ or ♭ beside each note that is not what the key signature says.",
      inSong: (score) => outsideKeySigns(score).length > 0,
      signs: outsideKeySigns,
    }),
  ],
} satisfies PluginDefinition;
