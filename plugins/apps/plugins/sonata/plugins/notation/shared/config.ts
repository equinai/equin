import { defineConfig } from "@plugins/config_v2/core";
import { boolField } from "@plugins/fields/plugins/bool/plugins/config/core";
import { dynamicFlagsField } from "@plugins/fields/plugins/dynamic-flags/plugins/config/core";
import { enumField } from "@plugins/fields/plugins/enum/plugins/config/core";
import { intField } from "@plugins/fields/plugins/int/plugins/config/core";

/** How the sheet is laid out: one long sheet, or pages that turn. */
export type SheetLayout = "scroll" | "pages";

/** The range of the note size, in percent. */
export const NOTE_SIZE = { min: 70, max: 180, step: 10, default: 110 } as const;

/**
 * How the sheet music is shown, for every song. Kept per user, like the other
 * lenses' display options.
 */
export const notationConfig = defineConfig({
  fields: {
    layout: enumField({
      label: "Layout",
      description: "One long sheet that scrolls, or pages that turn.",
      options: [
        { value: "scroll", label: "Scroll" },
        { value: "pages", label: "Pages" },
      ],
      default: "scroll",
    }),
    noteSize: intField({
      label: "Note size",
      description: "Size of the printed music, in percent.",
      ...NOTE_SIZE,
    }),
    aidsOn: boolField({
      label: "Learning aids",
      description: "Show the learning aids that are switched on.",
      default: true,
    }),
    // The options are the `SonataSheet.Aid` contributions, each with its default.
    aids: dynamicFlagsField({
      label: "Learning aids shown",
      description:
        "What helps on the sheet while playing, reading and hovering.",
    }),
  },
  // What the sheet drawn from a song's notes needed; the printed sheet is the
  // document's own.
  retiredFields: {
    staffLayout: { reason: "The sheet has the staves its document prints." },
    splitPitch: { reason: "The document says which staff a note is on." },
    separateVoices: { reason: "The document writes its own voices." },
    showChordSymbols: {
      reason: "The printed sheet has the chord symbols its document prints.",
    },
  },
});
