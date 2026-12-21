import { z } from "zod";
import {
  deckReadSchema,
  nodeIdKind,
  NODES_PER_DECK_MAX,
} from "@plugins/apps/plugins/flashcards/plugins/decks/core";
import { liveValue } from "@plugins/network/plugins/live/core";
import { cappedList } from "@plugins/packages/plugins/list-bound/core";
import { presetIdKind } from "./id-kinds";

/** The most presets one deck holds (read whole per deck). */
export const PRESETS_PER_DECK_MAX = 24;
/** The longest name a preset has. */
export const PRESET_NAME_MAX = 40;

export const PresetNodeIdsSchema = cappedList(nodeIdKind.schema, {
  max: NODES_PER_DECK_MAX,
});

export const PresetSchema = z.object({
  id: presetIdKind.schema,
  name: z.string(),
  /**
   * The sections saved, as they were picked (a section counts with
   * everything under it). One deleted since is still listed: close it over
   * the deck's tree (`closeChecked`), which drops what is gone.
   */
  nodeIds: PresetNodeIdsSchema,
  /** Its distinct cards known (step ≥ 1) in the deck's current direction. */
  known: z.number().int().min(0),
  total: z.number().int().min(0),
});
export type Preset = z.infer<typeof PresetSchema>;

/**
 * One deck's presets, oldest first, each with how much of it is known in the
 * deck's current direction: `useLive(flashcardsPresets, { deckId })`. What is
 * known is the cards' own (memory), so a preset reads the same whatever was
 * picked and played since it was saved. Pushed again on every answer, deck
 * edit and settings change. An id that names no deck answers `no-such-deck`.
 */
export const flashcardsPresets = liveValue("flashcards.presets", {
  schema: deckReadSchema(
    cappedList(PresetSchema, { max: PRESETS_PER_DECK_MAX }),
  ),
  params: ["deckId"],
});
