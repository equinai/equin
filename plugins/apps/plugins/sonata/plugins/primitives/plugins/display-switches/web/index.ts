import type { PluginDefinition } from "@plugins/framework/plugins/web-sdk/core";

export {
  DisplaySwitches,
  MasterSwitch,
  type DisplaySwitch,
  type PictureGround,
} from "./internal/display-switches";

export default {
  description:
    "The switches of a display's section in the song panel, shared by the sheet and the piano roll: one row per thing a display can draw (a small picture, a name, an (i), a switch, settings or a note under it) in titled groups, and the master switch of the section's header, which keeps the choices.",
} satisfies PluginDefinition;
