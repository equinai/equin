import { z } from "zod";
import { Rank } from "@plugins/primitives/plugins/rank/core";
import {
  tagDescendants,
  unsortedTagIds,
  withUnsortedTags,
  type NamedTagNode,
} from "@plugins/tag-tree/plugins/engine/core";
import type { TagRole } from "./tag-tree";

// Smart tags: tags the app sets on a place from what Google says of it —
// Permanently closed, and one of four price levels — unless the user decided
// otherwise. They are ordinary rows of the tag tree (renamed, recoloured and
// moved like any other), found by their `smart` column. A place never stores
// one in `tags`: which it carries is derived at read (`showPlace`) from Google's
// facts and the user's `smartOverrides`, so the two can never drift.

/** What a tag stands for; at most one tag holds each. */
export const SMART_TAGS = [
  "closed",
  "price-1",
  "price-2",
  "price-3",
  "price-4",
] as const;
export type SmartTag = (typeof SMART_TAGS)[number];

export const PRICE_LEVELS = [1, 2, 3, 4] as const;
export type PriceLevel = (typeof PRICE_LEVELS)[number];
const PriceLevelSchema = z.union([
  z.literal(1),
  z.literal(2),
  z.literal(3),
  z.literal(4),
]);

/** The user's own word over Google's; an absent key follows Google. */
export const SmartOverridesSchema = z.object({
  closed: z.boolean().optional(),
  /** `none`: the user says it has no price. */
  price: z.union([PriceLevelSchema, z.literal("none")]).optional(),
});
export type SmartOverrides = z.infer<typeof SmartOverridesSchema>;

/** An edit of the overrides: a key left out is unchanged, `auto` follows Google again. */
export const SmartOverridesPatchSchema = z.object({
  closed: z.union([z.boolean(), z.literal("auto")]).optional(),
  price: z
    .union([PriceLevelSchema, z.literal("none"), z.literal("auto")])
    .optional(),
});
export type SmartOverridesPatch = z.infer<typeof SmartOverridesPatchSchema>;

export function patchSmartOverrides(
  current: SmartOverrides,
  patch: SmartOverridesPatch,
): SmartOverrides {
  const closed = patch.closed ?? current.closed;
  const price = patch.price ?? current.price;
  return {
    ...(closed === undefined || closed === "auto" ? {} : { closed }),
    ...(price === undefined || price === "auto" ? {} : { price }),
  };
}

/** The part of a place the smart tags are derived from. */
export interface SmartFacts {
  readonly businessStatus: string | null;
  readonly priceLevel: number | null;
  readonly smartOverrides: SmartOverrides;
}

/** Whether Google says the place is permanently closed. */
export function googleClosed(place: Pick<SmartFacts, "businessStatus">) {
  return place.businessStatus === "CLOSED_PERMANENTLY";
}

/** Google's price for the place; null when it has none (or says it is free). */
export function googlePrice(
  place: Pick<SmartFacts, "priceLevel">,
): PriceLevel | null {
  return PRICE_LEVELS.find((l) => l === place.priceLevel) ?? null;
}

/** Whether the place is permanently closed: the user's word, else Google's. */
export function isClosed(
  place: Pick<SmartFacts, "businessStatus" | "smartOverrides">,
): boolean {
  return place.smartOverrides.closed ?? googleClosed(place);
}

/** The place's price: the user's word, else Google's; null for none. */
export function placePrice(
  place: Pick<SmartFacts, "priceLevel" | "smartOverrides">,
): PriceLevel | null {
  const own = place.smartOverrides.price;
  return own === undefined ? googlePrice(place) : own === "none" ? null : own;
}

/** The part of a tag these helpers read. */
export interface SmartTagNode extends NamedTagNode {
  readonly smart: SmartTag | null;
  readonly role: TagRole | null;
}

/** The level a price tag stands for; null for any other tag. */
export function priceLevelOf(tag: {
  readonly smart: SmartTag | null;
}): PriceLevel | null {
  return PRICE_LEVELS.find((l) => tag.smart === `price-${l}`) ?? null;
}

/** The override that puts a smart tag on a place by hand. */
export function smartPatchFor(smart: SmartTag): SmartOverridesPatch {
  return smart === "closed"
    ? { closed: true }
    : { price: priceLevelOf({ smart })! };
}

/** The smart tags a place carries, as tag ids (a smart tag the tree lacks is left out). */
export function smartTagIds(
  place: SmartFacts,
  tags: readonly SmartTagNode[],
): string[] {
  const price = placePrice(place);
  const carried: SmartTag[] = [
    ...(price === null ? [] : ([`price-${price}`] as const)),
    ...(isClosed(place) ? (["closed"] as const) : []),
  ];
  return carried.flatMap((smart) => {
    const tag = tags.find((t) => t.smart === smart);
    return tag === undefined ? [] : [tag.id];
  });
}

/** Whether a tag only groups smart tags (Price): it is never put on a place itself. */
export function isSmartGroup(
  tag: SmartTagNode,
  tags: readonly SmartTagNode[],
): boolean {
  const under = tagDescendants(tag.id, tags);
  return under.length > 0 && under.every((t) => t.smart !== null);
}

/** Whether a tag files a place under a category: not a role, not a smart tag. */
export function isCategoryTag(
  tag: SmartTagNode,
  tags: readonly SmartTagNode[],
): boolean {
  return tag.role === null && tag.smart === null && !isSmartGroup(tag, tags);
}

/**
 * A place as every surface reads it: `tags` holds what it is shown, counted
 * and filtered by — the stored ones, then the smart ones, then its Unsorted
 * ones (`tag-tree/engine`) — and `ownTags` the stored ones, which are what an
 * edit sends back.
 */
export type Shown<P> = P & { readonly ownTags: string[] };

export function showPlace<P extends SmartFacts & { readonly tags: string[] }>(
  place: P,
  tags: readonly SmartTagNode[],
): Shown<P> {
  return {
    ...place,
    ownTags: place.tags,
    tags: [
      ...place.tags,
      ...smartTagIds(place, tags),
      ...unsortedTagIds(place.tags, tags, (t) => isCategoryTag(t, tags)),
    ],
  };
}

/**
 * The tree plus the Unsorted tags in `present` — those some place is in, and
 * those a filter names — so an empty one is not listed.
 */
export function withUnsorted<
  T extends SmartTagNode & {
    readonly onPin: boolean;
    readonly icon: unknown;
    readonly googleTypes: readonly string[];
  },
>(tags: readonly T[], present: Iterable<string>): readonly T[] {
  const like = tags[0];
  if (like === undefined) return tags;
  return withUnsortedTags(
    tags,
    present,
    (node) => ({
      ...like,
      ...node,
      icon: null,
      googleTypes: [],
      role: null,
      smart: null,
      onPin: false,
    }),
    // Two steps past the last real tag: the draft row of a new one goes between.
    (last) => {
      const next = Rank.between(last === null ? null : Rank.from(last), null);
      return Rank.between(next, null).toString();
    },
  );
}
