# places-core

## A place's name, and places Google does not know

- **`placeName(place)`** (core) is the name every surface shows, searches and
  sorts by: the user's `title` when set, else `name`. Never spell
  `title ?? name` anywhere else.
- **Google place**: `googlePlaceId` set, `name` is Google's (re-fetched with
  its details by `places.refresh-details`, which never writes `title`),
  `title` the user's own name over it (null shows Google's; a title equal to
  Google's name is stored as null).
- **Custom place** (`isCustomPlace`: `googlePlaceId` null): a pin the user
  named and placed (a closed venue, a bunker, an event). `name` is the user's;
  `title`, `primaryType`, `mapsUrl`, `businessStatus`, `googleLostAt` are null and `types`
  empty — the `places_custom_no_google` CHECK makes any other pairing
  unwritable. The refresh job skips it; Haiku picks its icon from the name.
- **Lost Google place** (`googleLostAt` set): the refresh got NOT_FOUND for
  its `googlePlaceId` — Google retired the id and names no successor. The row
  keeps its last snapshot and is never re-linked automatically (a successor
  found by searching is a guess for the user to confirm); a later successful
  refresh clears it.
- **Writes**: `insertPlace(NewPlace, extras)` is the one insert, `NewPlace` =
  `{kind:"google", snapshot, title?} | {kind:"custom", name, address, lat,
  lng}` (Save, `POST /api/places/custom-places`, the Mapstr import's
  `replaceAllPlaces`). `PATCH /api/places/places/:id` takes `title` (a Google
  place's title — null/blank clears; a custom place's name — blank refused)
  and `location` (a custom place's pin only; refused on a Google place).

## The tag tree

`place_tags` is a `tag-tree` tree (`plugins/tag-tree`): `placeTagsEntityRef =
tagTreeEntityRef("place_tags", { idKind: placeTagIdKind, extraFields })` — the
base tag columns plus `googleTypes` (Google place types that auto-set the tag
on save), `role` (`been` / `want`, unique where set), `smart` (below, unique
where set) and `onPin` ("Show on pins": whether its colour is a slice of its
places' pins). The table is
`defineTagTreeTable` with the rank column named `tree_rank` (a fractional
`rank_text` key; migration `place_tags_tree_rank` replaced the integer `rank`,
keeping each parent's order). `placeTagTree` (`:tree` id `places`) is served
with `serveTagTree`: carriers `placeTagsCarrier` (a deleted tag is replaced on
every place by its parent and leaves `autoTags`), `editableExtras:
["googleTypes", "onPin"]`, and `refuseDelete` for a role or a smart tag. Every tag write goes
through the engine's `/api/tag-trees/places/…` endpoints; Places has none of
its own.

- Generic tree helpers (`tagPath`, `tagColor`, `flattenTagTree`,
  `tagDescendants`, `isTagUnder`, `wouldCycle`, `tagPathLabel`, …) are the
  engine's — import its core barrel. `core/internal/tag-tree.ts` keeps only the
  Places semantics over `PlaceTagNode`: `TAG_ROLES`, `tagIdByRole`,
  `isRoleTag`, `placeFlags`, `ringColors`, `mainColor`, `NEUTRAL_PLACE_COLOR`,
  `autoTagsFor`, `tagPlaceCounts` (= `rolledUpTagCounts` over the places).
- The starter tree (`SEED_TAGS`, `seed-tags.ts`) is small and standard: Want
  to go / Been (by role), Favorites, Food › Restaurant / Café / Bar, Museum ›
  Art, Sights, Nature, Nightlife & shows, Shopping, Price › € / €€ / €€€ / €€€€, Permanently closed. It
  is written only on an empty `place_tags` (the `places.seed-tags` warm-up), so
  changing it never touches an install that has tags. `replaceAllPlaces` seeds
  it too, unless the import brings its own tree (the Mapstr import seeds
  `MAPSTR_TREE`, the Mapstr categories its tags map onto). Every seeding
  (`seedTagTree`) mints each rank with `Rank.between(previousSibling, null)`.

## Smart and Unsorted tags

Plan: `research/2026-12-31-apps-places-smart-tags.md`. All of it is pure, in
`core/internal/smart-tags.ts` (tested).

- **A smart tag** (`place_tags.smart`: `closed`, `price-1` … `price-4`) is a
  tag of the tree the app sets itself. **A place never stores one**: which it
  carries is derived at read from Google's facts (`businessStatus`,
  `priceLevel`) and `smartOverrides`, the user's own word, which wins.
  `isClosed(place)` / `placePrice(place)` are the one reading of that: never
  test `businessStatus` for a permanent closure.
- **Writes**: `PATCH …/places/:id` takes `smart: { closed?, price? }`, `"auto"`
  following Google again. A smart tag among `tags` is refused (400);
  `insertPlace` turns one an import brings into an override.
- **`usePlaces()` returns `ShownPlace`s** (`showPlace`): `tags` is what a place
  is shown, counted and filtered by — its own, then the smart ones, then its
  Unsorted ones (`tag-tree/engine`'s derived tags; `withUnsorted` adds their
  rows to the tree) — and `ownTags` what is stored. An edit sends `ownTags`,
  never `tags`. A role, a smart tag and Price are no category
  (`isCategoryTag`): a place with only those is Unsorted at the root.
- **The price is asked once per place and kept for good** (the user's
  decision; the monthly refresh never touches it): `places.fetch-price` after a
  save, `places.fetch-prices` for every food or drink place never asked
  (`priceCheckedAt` null) — on main's first boot with it, then monthly for
  what an earlier run left at the free allowance's step-down line.

<!-- AUTOGENERATED:BEGIN — do not edit; regenerated by `./equin build` -->

## Plugin reference

- Description: Contract layer for the Places app, web half: the live places and tag-tree hooks, the Google Places search read, the search history (read, record, remove), and the place mutations (tag writes are the tag-tree engine's, on placeTagTree). Contract layer for the Places app, portable half: the places / place_tags entities, the starter tag tree seeded on an empty install, the live places and tags collections, custom places (a named pin with no Google place behind it), the user's own title over Google's name, place CRUD, the search history (the Google places opened from a search, newest first, at most 50 — one row per place, carrying the query that found it), the tag tree served through the tag-tree engine (a deleted tag's children and places move to its parent; Been / Want to go and the smart tags cannot be deleted), and the job that picks each new place's Material Symbols icon through the host's PlaceIconPicker (Haiku on the computer; none on a browser host, where a pin keeps its tag's icon).
- Web:
  - Contributes:
    - `IdKinds.Kind` "place"
    - `IdKinds.Kind` "psh"
    - `IdKinds.Kind` "ptag"
  - Uses:
    - `ids.IdKinds`
    - `infra/endpoints.useEndpointMutation`
    - `network/live.LiveRowResult`
    - `network/live.useLive`
    - `network/live/live-state.mapResource`
    - `network/live/live-state.ResourceResult`
    - `network/live/live-state.useCombinedResources`
    - `tag-tree/engine.useTagTree`
  - Exports (values):
    - `useCreateCustomPlace`
    - `useDeletePlace`
    - `useDeletePlaceSearch`
    - `usePlaceRow`
    - `usePlaces`
    - `usePlaceSearch`
    - `usePlaceSearchHistory`
    - `usePlaceTags`
    - `useRecordPlaceSearch`
    - `useRegeneratePlaceIcon`
    - `useSavePlace`
    - `useUpdatePlace`
- Server:
  - Contributes:
    - `ids.kind` "place"
    - `ids.kind` "psh"
    - `ids.kind` "ptag"
    - `resource.declare` "places.places.all"
    - `resource.declare` "places.places.all:rows"
    - `resource.declare` "places.search"
    - `resource.declare` "places.search-history"
    - `resource.declare` "places.search-history:groups"
    - `resource.declare` "places.search-history:rows"
    - `resource.declare` "places.tags.all"
    - `resource.declare` "places.tags.all:rows"
    - `tag-tree.tree` "places"
    - `host-service:places.icon-picker` "places.icon-picker"
  - Uses:
    - `database.db`
    - `database.DbExecutor`
    - `database.writeAtomically`
    - `ids.IdKinds`
    - `infra/endpoints.HttpError`
    - `infra/endpoints.implement`
    - `infra/entities.defaultNow`
    - `infra/entities.defineEntity`
    - `infra/jobs.defineJob`
    - `infra/jobs.JobCtx`
    - `infra/warmup.defineWarmup`
    - `network/live.serveCollection`
    - `tag-tree/engine.defineTagTreeTable`
    - `tag-tree/engine.serveTagTree`
    - `tag-tree/engine.TagTrees`
    - `ui/icons/saved-sources.defineSavedIconSource`
  - DB schema: `plugins/apps/plugins/places/plugins/places-core/server/internal/tables.ts`
  - Exports (types):
    - `ImportedPlace`
    - `InsertPlaceExtras`
    - `InsertPlaceResult`
    - `NewPlace`
    - `SeedTag`
    - `SeedTagKey`
  - Exports (values):
    - `insertPlace`
    - `PlaceIconPicker`
    - `replaceAllPlaces`
    - `seedStarterPlaceTags`
  - Register:
    - `defineJob('places.icon.generate')`
    - `defineWarmup('places.seed-tags')`
  - Resources:
    - `places.places.all` (keyed)
    - `places.places.all:rows` (keyed, point)
    - `places.search` (invalidate, fixed, capped: PLACES_SEARCH_MAX_SUGGESTIONS, capped: PLACES_SEARCH_MAX_RESULTS)
    - `places.search-history` (keyed, window)
    - `places.search-history:groups` (push)
    - `places.search-history:rows` (keyed, point)
    - `places.tags.all` (keyed)
    - `places.tags.all:rows` (keyed, point)
  - Routes:
    - `POST /api/places/custom-places`
    - `PATCH /api/places/places/:id`
    - `DELETE /api/places/places/:id`
    - `POST /api/places/search-history`
    - `DELETE /api/places/search-history/:id`
- Machine:
  - Uses:
    - `conversations/runtime-sdk.heldAtClaudeLimit`
    - `infra/endpoints.implementMachine`
    - `integrations/google-maps.getPlacesClient`
    - `integrations/google-maps/places-api.autocomplete`
    - `integrations/google-maps/places-api.PLACE_PRICE_SKU`
    - `integrations/google-maps/places-api.placeDetails`
    - `integrations/google-maps/places-api.placePriceLevel`
    - `integrations/google-maps/places-api.searchText`
    - `network/live.serveValue`
  - Exports (values): `searchPlaces`
  - Register:
    - `defineJob('places.refresh-details')`
    - `defineJob('places.fetch-price')`
    - `defineJob('places.fetch-prices')`
    - `defineWarmup('places.prices')`
  - Routes:
    - `POST /api/places/places`
    - `POST /api/places/places/:id/icon`
- Core:
  - Uses: 43 symbols — full list in [REFERENCE.md](./REFERENCE.md)
    - `tag-tree/engine` ×11
    - `fields` ×4
    - `integrations/google-maps/places-api` ×4
    - `fields/text/config` ×3
    - `ids` ×3
    - `network/live` ×3
    - `integrations/google-maps/usage` ×2
    - `packages/list-bound` ×2
    - `ui/icons/saved-names` ×2
    - `fields/bool/config.boolField`
    - `fields/date/config.dateField`
    - `fields/int/config.intField`
    - `fields/json/config.jsonField`
    - `fields/location.locationField`
    - `fields/tags/config.tagsField`
    - `infra/endpoints.defineEndpoint`
    - `infra/entities.entityRef`
    - `primitives/rank.Rank`
  - Exports (types):
    - `CreateCustomPlaceBody`
    - `Place`
    - `PlaceBounds`
    - `PlaceId`
    - `PlacePosition`
    - `PlaceSearchHistoryEntry`
    - `PlaceSearchHistoryId`
    - `PlaceSearchQuery`
    - `PlaceSearchResult`
    - `PlaceTag`
    - `PlaceTagId`
    - `PlaceTagNode`
    - `PriceLevel`
    - `RecordPlaceSearchBody`
    - `RegeneratePlaceIconResult`
    - `SavePlaceBody`
    - `SavePlaceResult`
    - `SearchRung`
    - `ShownPlace`
    - `SmartOverrides`
    - `SmartOverridesPatch`
    - `SmartTag`
    - `TagRole`
    - `UpdatePlaceBody`
  - Exports (values):
    - `autoTagsFor`
    - `createCustomPlace`
    - `CreateCustomPlaceBodySchema`
    - `deletePlace`
    - `deletePlaceSearch`
    - `googleClosed`
    - `googlePrice`
    - `isCategoryTag`
    - `isClosed`
    - `isCustomPlace`
    - `isRoleTag`
    - `isSmartGroup`
    - `mainColor`
    - `MapsNotConfiguredSchema`
    - `NEUTRAL_PLACE_COLOR`
    - `patchSmartOverrides`
    - `PLACE_SEARCH_HISTORY_KEPT`
    - `PlaceBoundsSchema`
    - `placeFields`
    - `placeFlags`
    - `placeIdKind`
    - `placeName`
    - `PlacePositionSchema`
    - `placePrice`
    - `places`
    - `PLACES_SEARCH_MAX_RESULTS`
    - `PLACES_SEARCH_MAX_SUGGESTIONS`
    - `placesByGoogleId`
    - `PlaceSchema`
    - `placeSearch`
    - `placeSearchHistory`
    - `placeSearchHistoryEntityRef`
    - `placeSearchHistoryFields`
    - `placeSearchHistoryIdKind`
    - `PlaceSearchQuerySchema`
    - `PlaceSearchResultSchema`
    - `placesEntityRef`
    - `placeTagIdKind`
    - `placeTags`
    - `PlaceTagSchema`
    - `placeTagsEntityRef`
    - `placeTagTree`
    - `PRICE_LEVELS`
    - `priceLevelOf`
    - `recordPlaceSearch`
    - `RecordPlaceSearchBodySchema`
    - `regeneratePlaceIcon`
    - `RegeneratePlaceIconResultSchema`
    - `ringColors`
    - `savePlace`
    - `SavePlaceBodySchema`
    - `SavePlaceResultSchema`
    - `SEARCH_RUNGS`
    - `searchRung`
    - `showPlace`
    - `SMART_TAGS`
    - `smartPatchFor`
    - `tagIdByRole`
    - `tagPlaceCounts`
    - `updatePlace`
    - `UpdatePlaceBodySchema`
    - `withUnsorted`
- Cross-plugin:
  - Imported by:
    - `apps/places/ask`
    - `apps/places/fixtures`
    - `apps/places/mapstr-import`
    - `apps/places/page-overlay`
    - `apps/places/place-details`
    - `apps/places/places-core/no-icon-picker`
    - `apps/places/places-map`
    - `apps/website/demos/workspace/story`
    - `apps/website/promo-film/seed`
- Exemptions:
  - Exempts itself from:
    - `no-db-backed-notify` — `machine/internal/resources.ts` (sanctioned)
    - `investigate:failures-registered` — `core/internal/resources.ts` (sanctioned)
    - `boundaries:machine-portable-declaration` — `machine/internal/price-job.ts` (sanctioned)
- Test helpers:
  - Core: `@plugins/apps/plugins/places/plugins/places-core/core/testing`
    - `testPlace` — A saved place for a test: a Google place named after its Google id, at (0, 0), untagged — `over` sets whatever the test is about.
- Sub-plugins:
  - **`no-icon-picker`** (excluded) — The place icons of a host without a model: provides the PlaceIconPicker host service as nothing to pick with — there is no Claude CLI to ask, so a new place keeps drawing its main tag's icon, the…

<!-- AUTOGENERATED:END -->
