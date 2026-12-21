import { z } from "zod";

/**
 * What a read keyed by a deck id answers: the value, or that there is no
 * such deck. A deck id comes from a URL or a page that outlived the deck (a
 * stale link, a deck deleted while open), so "no such deck" is an answer the
 * page draws as gone, never a loader crash. The server reads every such
 * value through `readDeck` (decks server), which answers this union.
 */
export type DeckRead<T> =
  { readonly kind: "found"; readonly value: T } | typeof NO_SUCH_DECK;

/** The answer for an id that names no deck (not a deck id, or no row). */
export const NO_SUCH_DECK = { kind: "no-such-deck" } as const;

/** The schema of a deck-keyed live value whose found answer is `value`. */
export function deckReadSchema<T extends z.ZodType>(value: T) {
  return z.discriminatedUnion("kind", [
    z.object({ kind: z.literal("found"), value }),
    z.object({ kind: z.literal("no-such-deck") }),
  ]);
}

type FoundValues<T extends Record<string, DeckRead<unknown>>> = {
  readonly [K in keyof T]: Extract<T[K], { kind: "found" }>["value"];
};

/**
 * Several reads of one deck as one: every value when each found the deck,
 * else `no-such-deck` (the deck is gone for one, so for all).
 */
export function allFound<T extends Record<string, DeckRead<unknown>>>(
  reads: T,
): DeckRead<FoundValues<T>> {
  const values: Record<string, unknown> = {};
  for (const [key, read] of Object.entries(reads)) {
    if (read.kind === "no-such-deck") return NO_SUCH_DECK;
    values[key] = read.value;
  }
  return { kind: "found", value: values as FoundValues<T> };
}
