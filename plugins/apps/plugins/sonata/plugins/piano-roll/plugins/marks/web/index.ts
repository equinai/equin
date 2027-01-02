import type { PluginDefinition } from "@plugins/framework/plugins/web-sdk/core";
import { sonataIcons } from "@plugins/apps/plugins/sonata/plugins/primitives/plugins/icons/core";
import { Sonata } from "@plugins/apps/plugins/sonata/plugins/shell/web";
import { ConfigV2 } from "@plugins/config_v2/web";
import { DynamicFlags } from "@plugins/fields/plugins/dynamic-flags/plugins/config/web";
import { rollMarksConfig } from "../shared/config";
import { explainPicture } from "./components/pictures";
import {
  RollDisplaySection,
  RollMarksSwitch,
  useRollShown,
} from "./components/roll-display-section";
import { SonataRoll } from "./slots";
import { useRollMarkOptions } from "./use-roll-marks";

export { RollCorner } from "./components/roll-corner";
export { RollColumn, RollFoot } from "./components/roll-column";
export { RollMarks, StandingSign } from "./components/roll-marks";
export { SignExplainer } from "./components/sign-explainer";
export { RollSignLayer } from "./components/sign-layer";
export { groupBy } from "./internal/group-by";
export { rimmedInk } from "./internal/ink";
export { PIANO_ROLL_DISPLAY } from "./display-id";
export { useSecondColor } from "./use-second-color";
export type { LaidSign, RollSign, RollSpace } from "./roll-sign";
export {
  SonataRoll,
  type RollCornerProps,
  type RollMarkContribution,
  type RollMarkGroup,
} from "./slots";

export default {
  description:
    "The marks of the sheet on the piano roll: the SonataRoll.Mark slot, whose contributions each give a switch in the Piano roll display section and signs laid behind or over the falling notes, or standing in the roll's corner or at the foot of its loudness column. Owns that section and its stored switches, the layers the roll mounts (RollMarks, RollSignLayer), which draw only what is near the screen, and the hover that names a sign and says what to do.",
  contributions: [
    ConfigV2.WebRegister({ descriptor: rollMarksConfig }),
    DynamicFlags.Options({
      field: rollMarksConfig.fields.marks,
      useOptions: useRollMarkOptions,
    }),
    Sonata.Section({
      id: "roll-display",
      label: "Piano roll display",
      icon: sonataIcons.icon("piano-roll"),
      area: "player",
      component: RollDisplaySection,
      actions: RollMarksSwitch,
      useAvailable: useRollShown,
    }),
    SonataRoll.Mark({
      id: "explain",
      label: "Explain the signs",
      group: "hover",
      picture: explainPicture,
      defaultOn: true,
      about: "Point at a sign: its name, then what to do at the piano.",
      explains: true,
    }),
  ],
  slots: { ...SonataRoll },
} satisfies PluginDefinition;
