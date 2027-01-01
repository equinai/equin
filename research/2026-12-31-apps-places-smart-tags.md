# Places: smart tags and Unsorted rows

## Context

Asked by the user on /places:

1. Tags the app works out itself (restaurant price, permanently closed), which
   can still be set or overridden by hand.
2. A row under each nested tag for the places that sit directly in it, and the
   same at the top level for places with no category tag. Automatic tags do not
   count as a category.

Main's data on 2026-12-31 (979 places), after the tag tree was reworked that
day (86 tags, up to three levels):

| Fact | Count |
|---|---|
| Google says permanently closed | 59 |
| Tagged "Permanently closed" by hand | 3 (2 of them also closed for Google) |
| With a food Google type | 364 |
| With a Price tag, all set by hand | 38 ("40€" 15, "100+€" 23) |
| Directly in a tag that has sub-tags | Bar 36, Restaurant 33, History 12, Activities 6, Art 1 |
| With no category tag | 0 |

## Design

### One function says which tags a place shows

`shownTags(place, tree)` in `places-core/core` returns, derived at read:

- the stored `tags` (only what the user or save-time Google types put there),
- the smart tags: `override ?? value from Google`,
- the Unsorted ids (below).

Nothing derived is stored, so nothing can drift. Every place is already loaded
in the browser and filtered there, so sidebar counts, filters, presets, search
panel and advanced filter all read this one list. Every reader of `place.tags`
moves to it, `ask/machine/internal/format.ts` included.

### Smart tags

- `place_tags.smart`: nullable enum `closed | price-1 | price-2 | price-3 |
  price-4`, unique where set. The tag stays ordinary otherwise: name, colour,
  icon, position are the user's.
- `places.price_level`: nullable, Google's 1-4. `places.price_checked_at`: when
  Google was asked, so a place it has no price for is not asked again.
- `places.smart_overrides`: `{ closed?: boolean, price?: 1|2|3|4|null }`. Key
  absent = automatic; `price: null` = "no price", chosen by the user.
- `updatePlace` gets a `smart` patch. A smart tag id in `tags` is refused.
- Closed has one reader, `isClosed(place)`: the grey pin, the card's closure
  pill and the tag then agree, override included (`place-visual.ts`,
  `place-card.tsx`).
- `place_tags.on_pin`: boolean, default true; whether the tag adds its colour to
  a pin. A "Show on pins" switch in every tag's ⋯ menu (`rowMenuExtra`), except
  Been / Want to go. `ringColors` skips a tag with it off; its chip and its row
  keep their colour. Set by the migration (the user's decision): on for €€€ and
  €€€€, off for € and €€; also off for Permanently closed, whose pin is grey.
- Smart tags come last in `shownTags`, so a price is never a pin's main colour
  while the place has another coloured tag. They never give a pin its icon.

Migration of the existing tags (the user's decisions): "Permanently closed"
becomes `closed`. The four price tags are named €, €€, €€€, €€€€: "40€" is
renamed €€€ (`price-3`), "100+€" is renamed €€€€ (`price-4`), € and €€ are
created under Price. The 41 taggings made by hand become overrides and leave
`tags`: none is lost, and they win where Google disagrees. The starter tree
(`seed-tags.ts`) gets the same tags.

Expected on main's food places, from Google's levels read on 2026-12-31:
€ 132, €€ 92, €€€ 34 (15 by hand), €€€€ 27 (23 by hand), no price 82.

### Getting the price

- `priceLevel` is an Enterprise field: 1,000 free calls a month, the app stops
  at 950; none of that SKU was used in December.
- Asked once per place, then kept for good: never refreshed (the user's
  decision, for a personal app). The monthly refresh keeps its present mask and
  never touches the price; it goes on updating `business_status`.
- One job fetches it for every place with a food Google type and no
  `price_checked_at`: the existing ones on main (up to 364 calls), and each new
  one when it is saved. It stops at the budget line; what is left stays due.
- `place-details/CLAUDE.md` says price is never stored, citing Google's terms.
  Update that doc with this decision.

### Unsorted

- `unsortedTagId(parentId | null)` and the derivation go in
  `tag-tree/engine/core`, so Jukebox and Flashcards can use it later. Only
  Places turns it on.
- Under a parent: the place carries the parent and none of its descendants.
  At the root: it carries no tag other than Been / Want to go / smart tags.
- They are virtual options of the tags field, children of their parent, so
  `has-nested` / `lacks-nested` and saved presets work with no new operator.
- `TagPickerPanel` gets an `unsorted` option: a muted row, last under its
  parent and last at the root. It can be picked and excluded, not renamed,
  dragged, dropped on or given sub-tags. The "+ Tag" picker does not show it.
- A row hides when no place at all is in it, at the root too; a filter that
  brings its count to 0 leaves it in place, faint, like any tag. A row that is
  picked or excluded stays. No row under Price.

### Place card

- A smart chip carries the existing ✨. Clicking the price opens a menu: the
  four levels, No price, and "Automatic (Google: €€)".
- Overridden: no ✨, tooltip "Set by you. Google says €€".
- × on Permanently closed means "not closed"; "+ Tag" sets it by hand.

## Files

- `places-core`: `core/internal/{fields,tag-tree,endpoints}.ts`,
  `server/internal/{tables,tag-edits,places-repo,seed-tags}.ts`,
  `machine/internal/{google-places,refresh,refresh-job}.ts`
- `places-map`: `web/internal/{fields.tsx,place-visual.ts}`,
  `web/components/{tag-sidebar,tag-chip,tag-picker,place-card}.tsx`,
  `core/internal/sidebar-filter.ts`
- `tag-tree/engine/core/internal/tree.ts`, `tag-tree/picker/web`
- `google-maps/places-api`: the details mask

## Order

1. Unsorted rows. 2. Smart tags with Closed (data already there). 3. Price.
One task, one conversation.

## Verification

- Unit: `shownTags` (override beats Google, `null` price, Unsorted at each
  level, smart tags not a category), sidebar filter with Unsorted ids, the
  migration on a fixture with hand-set tags.
- Browser script: pick Bar › Unsorted, count equals the list; empty rows absent; override a
  price and return to automatic; mark a closed place open, pin loses its grey.
- On a fork of main's data: the Unsorted counts above, no root row, Permanently closed 60, all 38
  hand-set prices unchanged.
- Price fetch tested against a fake client; the backfill runs on main only.
