import { defineConfig } from "@plugins/config_v2/core";
import { boolField } from "@plugins/fields/plugins/bool/plugins/config/core";
import { enumField } from "@plugins/fields/plugins/enum/plugins/config/core";
import { floatField } from "@plugins/fields/plugins/float/plugins/config/core";

/**
 * How much the grid rules stand out from the lane, in picker order. `strength`
 * scales the look's own rule strengths (see `strengthenGridInk`): 1 is the look
 * as designed.
 */
export const GRID_CONTRASTS = [
  { value: "subtle", label: "Subtle", strength: 1 },
  { value: "medium", label: "Medium", strength: 2.5 },
  { value: "strong", label: "Strong", strength: 5 },
] as const;

/**
 * The strength of a config read. `enumField` types as `string`, its schema
 * having already refused an unknown value — so one arriving here is a defect,
 * and throws.
 */
export function gridStrengthOf(value: string): number {
  const contrast = GRID_CONTRASTS.find((c) => c.value === value);
  if (!contrast) {
    throw new Error(`gridStrengthOf: unknown grid contrast "${value}"`);
  }
  return contrast.strength;
}

/**
 * Piano-roll display options.
 *
 *  - `showNoteNames` — render each falling bar's note name inside it
 *    (Synthesia-style). Spelling follows the score's key signature, so
 *    accidentals read in the key the song is written in (Eb vs D#).
 *  - `gridContrast` — how visible the grid rules are, over any look.
 *  - `spread` — vertical zoom of the falling notes. The persisted DEFAULT/
 *    committed value; the live value is ephemeral transport state the toolbar
 *    jog-wheel and pinch/scroll gestures drive (see the Sonata context's
 *    `spread`). Bounds mirror the geometry's `SPREAD_MIN`/`SPREAD_MAX`; kept as
 *    literals here because `shared/` can't import the web geometry module.
 */
export const pianoRollConfig = defineConfig({
  fields: {
    showNoteNames: boolField({
      label: "Note names in bars",
      description: "Show each note's name inside its falling bar, like Synthesia.",
      default: false,
    }),
    gridContrast: enumField({
      label: "Grid contrast",
      description:
        "How visible the grid lines are, to help follow a note down to its key.",
      options: GRID_CONTRASTS.map(({ value, label }) => ({ value, label })),
      default: "subtle",
    }),
    spread: floatField({
      label: "Note spread (zoom)",
      description:
        "Vertical zoom of the falling notes (1 = default). Higher spreads them out, Synthesia-style. Drag the toolbar wheel or pinch / Ctrl+scroll over the roll to adjust.",
      default: 1,
      min: 0.4,
      max: 3,
      step: 0.05,
    }),
  },
});
