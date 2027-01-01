import type { PluginDefinition } from "@plugins/framework/plugins/web-sdk/core";
import { SonataSheet } from "@plugins/apps/plugins/sonata/plugins/notation/web";
import {
  namePicture,
  signatureNotesPicture,
  togetherPicture,
} from "./components/pictures";
import { readPointer } from "./components/reading";
import { HOVER } from "./internal/read";

export default {
  description:
    "Hover aids of the printed sheet, one reading of the pointer behind three switches: name the note, line or space at its height, show every note struck together in both hands, and show what the key signature alters on every line.",
  contributions: [
    SonataSheet.Aid({
      id: HOVER.name,
      label: "Name notes, lines and spaces",
      group: "hover",
      picture: namePicture,
      defaultOn: true,
      read: readPointer,
    }),
    SonataSheet.Aid({
      id: HOVER.together,
      label: "Show notes played together",
      group: "hover",
      picture: togetherPicture,
      defaultOn: true,
      read: readPointer,
    }),
    SonataSheet.Aid({
      id: HOVER.signature,
      label: "Key signature’s notes",
      group: "hover",
      picture: signatureNotesPicture,
      defaultOn: true,
      read: readPointer,
    }),
  ],
} satisfies PluginDefinition;
