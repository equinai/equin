import { defineConfig } from "@plugins/config_v2/core";
import { boolField } from "@plugins/fields/plugins/bool/plugins/config/core";
import { dynamicFlagsField } from "@plugins/fields/plugins/dynamic-flags/plugins/config/core";

/** Which marks of the sheet the piano roll shows, for every song. */
export const rollMarksConfig = defineConfig({
  fields: {
    marksOn: boolField({
      label: "Sheet marks",
      description: "Show the sheet marks that are switched on.",
      default: true,
    }),
    // The options are the `SonataRoll.Mark` contributions, each with its default.
    marks: dynamicFlagsField({
      label: "Sheet marks shown",
      description: "What the piano roll shows of what the sheet writes.",
    }),
  },
});
