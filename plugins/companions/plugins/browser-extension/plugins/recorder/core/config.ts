import { defineConfig } from "@plugins/config_v2/core";
import { dirPathField } from "@plugins/fields/plugins/directory-path/plugins/config/core";

/**
 * Where the browser extension's recordings go: the folder set here, or — left
 * empty, the default — `recordings` inside the Agent output folder. The recorder's other choices
 * (size, audio, clicks, countdown) are the extension's own (kept in Chrome's
 * storage), so ⌥⇧R starts with the panel's last pick without asking equin.
 */
export const recorderConfig = defineConfig({
  name: "recorder",
  fields: {
    folder: dirPathField({
      label: "Recordings folder",
      description:
        "Where a tab recorded from the browser extension is saved, as an MP4 (with the pointer's moves and clicks inside it, for an editor). Empty: the recordings folder inside the Agent output folder.",
      // Empty on purpose: the default is derived (`recordings` in the Agent
      // output folder, launcher/agent-output), never a folder of its own in
      // the home directory.
      default: "",
    }),
  },
});
