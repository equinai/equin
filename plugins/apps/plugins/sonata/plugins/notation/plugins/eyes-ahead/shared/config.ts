import { defineConfig } from "@plugins/config_v2/core";
import { enumField } from "@plugins/fields/plugins/enum/plugins/config/core";
import { intField } from "@plugins/fields/plugins/int/plugins/config/core";

/** How many notes may be hidden before they are played. */
export const AHEAD = { min: 0, max: 8, step: 1, default: 2 } as const;

/** What Eyes ahead hides, and what it leaves, for every song. */
export const eyesAheadConfig = defineConfig({
  fields: {
    ahead: intField({
      label: "Hidden before you play",
      description: "How many notes are hidden before they are played.",
      ...AHEAD,
    }),
    by: enumField({
      label: "Hide by",
      description: "Up to the last hidden note, or the whole of its bar.",
      options: [
        { value: "note", label: "Note" },
        { value: "bar", label: "Whole bar" },
      ],
      default: "note",
    }),
    leave: enumField({
      label: "Leave",
      description:
        "What is left of the hidden music: the empty staff, a ghost of the notes, or a card over them.",
      options: [
        { value: "staff", label: "Staff" },
        { value: "ghost", label: "Ghost" },
        { value: "card", label: "Card" },
      ],
      default: "staff",
    }),
  },
});
