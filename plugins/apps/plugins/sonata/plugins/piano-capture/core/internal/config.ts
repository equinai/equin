import { defineConfig } from "@plugins/config_v2/core";
import { boolField } from "@plugins/fields/plugins/bool/plugins/config/core";

/** Whether the piano recorder runs on this computer: its login service's `setting`. */
export const pianoCaptureConfig = defineConfig({
  name: "piano-capture",
  fields: {
    enabled: boolField({
      label: "Record my piano",
      description:
        "Save everything played on a digital piano connected to this Mac, by cable or Bluetooth. Recording starts with the first note and stops after 3 minutes of silence. The recordings stay on this computer. macOS only.",
      default: false,
    }),
  },
});
