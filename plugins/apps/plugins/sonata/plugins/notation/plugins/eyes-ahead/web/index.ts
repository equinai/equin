import type { PluginDefinition } from "@plugins/framework/plugins/web-sdk/core";
import { ConfigV2 } from "@plugins/config_v2/web";
import { SonataSheet } from "@plugins/apps/plugins/sonata/plugins/notation/web";
import { eyesAheadConfig } from "../shared/config";
import { EyesAheadControls } from "./components/controls";
import { Cover } from "./components/cover";
import { eyesAheadPicture } from "./components/picture";
import { EYES_AHEAD_WHY } from "./internal/readers";

export default {
  description:
    "Learning aid of the printed sheet, Eyes ahead: hides the notes already played and the next few, by note or whole bar, leaving the empty staff, a ghost or a card. Pointing at it while paused shows the music again.",
  contributions: [
    ConfigV2.WebRegister({ descriptor: eyesAheadConfig }),
    SonataSheet.Aid({
      id: "eyes-ahead",
      label: "Eyes ahead",
      group: "reading",
      picture: eyesAheadPicture,
      about: EYES_AHEAD_WHY,
      defaultOn: false,
      controls: EyesAheadControls,
      over: Cover,
    }),
  ],
} satisfies PluginDefinition;
