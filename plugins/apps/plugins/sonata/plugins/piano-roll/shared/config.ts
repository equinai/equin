import { defineConfig } from "@plugins/config_v2/core";
import { boolField } from "@plugins/fields/plugins/bool/plugins/config/core";
import { enumField } from "@plugins/fields/plugins/enum/plugins/config/core";
import { floatField } from "@plugins/fields/plugins/float/plugins/config/core";

/**
 * How the roll's pitch axis is marked behind the notes:
 *
 *  - `lines` — a rule at every C and F. `strength` scales the look's own rule
 *    strengths (see `strengthenGridInk`): 1 is the look as designed.
 *  - `bands` — no pitch rules; the C-to-F groups wear the look's faint tint and
 *    the F-to-C ones stay bare, so the two alternate. `strength` scales the
 *    tint: 1 is the look's own. Bar rules stay the look's.
 */
export type GridStyle =
  { kind: "lines"; strength: number } | { kind: "bands"; strength: number };

/** Every grid the roll can be drawn with, in picker order. */
export const GRID_STYLES = [
  {
    value: "barely",
    label: "Barely visible bands",
    style: { kind: "bands", strength: 0.4 },
  },
  {
    value: "faint",
    label: "Faint bands",
    style: { kind: "bands", strength: 0.65 },
  },
  {
    value: "soft",
    label: "Soft bands",
    style: { kind: "bands", strength: 1 },
  },
  {
    value: "clear",
    label: "Clear bands",
    style: { kind: "bands", strength: 1.55 },
  },
  {
    value: "subtle",
    label: "Subtle lines",
    style: { kind: "lines", strength: 1 },
  },
  {
    value: "medium",
    label: "Medium lines",
    style: { kind: "lines", strength: 2.5 },
  },
  {
    value: "strong",
    label: "Strong lines",
    style: { kind: "lines", strength: 5 },
  },
] as const satisfies readonly {
  value: string;
  label: string;
  style: GridStyle;
}[];

/**
 * The style of a config read. `enumField` types as `string`, its schema having
 * already refused an unknown value — so one arriving here is a defect, and
 * throws.
 */
export function gridStyleOf(value: string): GridStyle {
  const grid = GRID_STYLES.find((g) => g.value === value);
  if (!grid) throw new Error(`gridStyleOf: unknown grid "${value}"`);
  return grid.style;
}

/**
 * Piano-roll display options.
 *
 *  - `showNoteNames` — render each falling bar's note name inside it
 *    (Synthesia-style). Spelling follows the score's key signature, so
 *    accidentals read in the key the song is written in (Eb vs D#).
 *  - `gridContrast` — how the grid behind the notes is drawn, over any look.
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
      label: "Grid",
      description:
        "How the grid behind the notes is drawn, to help follow a note down to its key.",
      options: GRID_STYLES.map(({ value, label }) => ({ value, label })),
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
