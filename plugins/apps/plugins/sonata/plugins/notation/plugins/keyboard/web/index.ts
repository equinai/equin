import type { PluginDefinition } from "@plugins/framework/plugins/web-sdk/core";
import { ConfigV2 } from "@plugins/config_v2/web";
import { SonataSheet } from "@plugins/apps/plugins/sonata/plugins/notation/web";
import { sheetKeyboardConfig } from "../shared/config";
import { FallingNotes, FALLING_STRIP } from "./components/falling-notes";
import { fallingPicture, keyboardPicture } from "./components/pictures";
import { RangeControl } from "./components/range-control";
import { KEYBOARD_STRIP, SheetKeyboard } from "./components/sheet-keyboard";

export default {
  description:
    "Learning aids of the printed sheet: a keyboard under each line, lit by the notes sounding or pointed at (the keys of the piece or all 88, laid out by pitch-layout, Jankó included), and the notes about to be played falling onto it.",
  contributions: [
    ConfigV2.WebRegister({ descriptor: sheetKeyboardConfig }),
    SonataSheet.Aid({
      id: "keyboard",
      label: "Keyboard under each line",
      group: "playing",
      picture: keyboardPicture,
      defaultOn: true,
      below: { height: KEYBOARD_STRIP, component: SheetKeyboard },
      lightsNotes: true,
      controls: RangeControl,
    }),
    SonataSheet.Aid({
      id: "falling-notes",
      label: "Falling notes",
      group: "playing",
      picture: fallingPicture,
      defaultOn: false,
      needs: "keyboard",
      below: { height: FALLING_STRIP, component: FallingNotes },
    }),
  ],
} satisfies PluginDefinition;
