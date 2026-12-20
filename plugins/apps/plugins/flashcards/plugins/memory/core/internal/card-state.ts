import type { CardRecord } from "./live";

/** What is remembered of a card at a moment: never asked, its rest over, or resting. */
export const CARD_STATES = ["new", "ready", "resting"] as const;
export type CardState = (typeof CARD_STATES)[number];

/**
 * A card's state at `nowMs` from its record in the deck's direction (null:
 * never asked in it). Ready from the instant its rest ends, as `isReady`.
 */
export function cardState(record: CardRecord | null, nowMs: number): CardState {
  if (record === null) return "new";
  return record.dueAt <= nowMs ? "ready" : "resting";
}
