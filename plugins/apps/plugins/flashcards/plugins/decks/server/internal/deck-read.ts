import { eq } from "drizzle-orm";
import type { NodePgDatabase } from "drizzle-orm/node-postgres";
import { deckIdKind, NO_SUCH_DECK, type DeckRead } from "../../core";
import { _flashcardsDecks } from "./tables";

/** One deck's row, as `readDeck` hands it to its read. */
export type DeckRow = typeof _flashcardsDecks.$inferSelect;

/**
 * The one lookup every read keyed by a deck id goes through: `read` runs on
 * the deck's row when `rawId` names a deck, and its value is the `found`
 * answer; an id that names none — not a deck id, or no row (a stale link, a
 * deck deleted while open) — answers `no-such-deck`, never throws.
 */
export async function readDeck<T>(
  exec: Pick<NodePgDatabase, "select">,
  rawId: string,
  read: (deck: DeckRow) => Promise<T>,
): Promise<DeckRead<T>> {
  if (!deckIdKind.is(rawId)) return NO_SUCH_DECK;
  const [deck] = await exec
    .select()
    .from(_flashcardsDecks)
    .where(eq(_flashcardsDecks.id, rawId));
  if (deck === undefined) return NO_SUCH_DECK;
  return { kind: "found", value: await read(deck) };
}
