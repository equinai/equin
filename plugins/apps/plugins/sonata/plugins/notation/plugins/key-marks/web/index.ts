import type { PluginDefinition } from "@plugins/framework/plugins/web-sdk/core";
import { SonataSheet } from "@plugins/apps/plugins/sonata/plugins/notation/web";
import { BlackKeys, KeySignatureTint } from "./components/key-marks";
import { blackKeysPicture, signaturePicture } from "./components/pictures";

export default {
  description:
    "Learning aids of the printed sheet, both in one quiet neutral: the heads of the notes played on black keys, and the lines and spaces the key signature alters.",
  contributions: [
    SonataSheet.Aid({
      id: "black-keys",
      label: "Mark black keys",
      group: "reading",
      picture: blackKeysPicture,
      defaultOn: false,
      under: BlackKeys,
    }),
    SonataSheet.Aid({
      id: "signature-tint",
      label: "Tint the key signature’s lines",
      group: "reading",
      picture: signaturePicture,
      defaultOn: false,
      under: KeySignatureTint,
    }),
  ],
} satisfies PluginDefinition;
