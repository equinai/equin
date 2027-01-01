import { defineConfig } from "@plugins/config_v2/core";
import { enumField } from "@plugins/fields/plugins/enum/plugins/config/core";

/** The keyboard under each line of the sheet, for every song. */
export const sheetKeyboardConfig = defineConfig({
  fields: {
    range: enumField({
      label: "Keys",
      description: "The octaves the piece uses, or the whole piano.",
      options: [
        { value: "piece", label: "This piece" },
        { value: "all", label: "All 88" },
      ],
      default: "piece",
    }),
  },
});
