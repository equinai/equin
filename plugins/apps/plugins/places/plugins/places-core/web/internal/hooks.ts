import { useMemo } from "react";
import { useEndpointMutation } from "@plugins/infra/plugins/endpoints/web";
import { useLive, type LiveRowResult } from "@plugins/network/plugins/live/web";
import {
  mapResource,
  useCombinedResources,
  type ResourceResult,
} from "@plugins/network/plugins/live/plugins/live-state/web";
import { useTagTree } from "@plugins/tag-tree/plugins/engine/web";
import {
  createCustomPlace,
  deletePlace,
  places,
  placeTagTree,
  showPlace,
  regeneratePlaceIcon,
  savePlace,
  placeSearch,
  updatePlace,
  placeSearchHistory,
  recordPlaceSearch,
  deletePlaceSearch,
  type Place,
  type PlaceTag,
  type ShownPlace,
  type PlaceSearchQuery,
} from "../../core";

/**
 * Every saved place, live: the whole set (newest first) — the map draws every
 * pin, and the surfaces filter on the client. Each with the tags it shows
 * (`showPlace`): its own, the smart ones Google's facts or the user decide, and
 * its Unsorted ones. So it is ready once both the places and the tree are.
 */
export function usePlaces(): ResourceResult<ShownPlace[]> {
  const read = useCombinedResources({
    places: useLive(places),
    tags: usePlaceTags(),
  });
  return useMemo(
    () => mapResource(read, (d) => d.places.map((p) => shown(p, d.tags))),
    [read],
  );
}

// Per place row and tree, so a place nothing changed keeps its identity (and
// the rows drawn from it) when another one's row arrives.
const shownRows = new WeakMap<
  Place,
  { tags: readonly PlaceTag[]; place: ShownPlace }
>();

function shown(place: Place, tags: readonly PlaceTag[]): ShownPlace {
  const kept = shownRows.get(place);
  if (kept !== undefined && kept.tags === tags) return kept.place;
  const next = showPlace(place, tags);
  shownRows.set(place, { tags, place: next });
  return next;
}

/** One place by id, live: pending, then found or determinately absent. */
export function usePlaceRow(placeId: string): LiveRowResult<Place> {
  return useLive(places, { id: placeId });
}

/**
 * The whole tag tree, live, as flat rows (rank order; `parentId` links them).
 * Its writes are `useTagTreeActions(placeTagTree)` (the tag-tree engine).
 */
export function usePlaceTags(): ResourceResult<PlaceTag[]> {
  return useTagTree(placeTagTree);
}

/**
 * The Google half of the Places search for `{ q, bias, session }` (the map box
 * the search is biased to; one session token per search round, passed again
 * to a save from a `names` answer). `null` reads nothing — pass it while the
 * debounced query is too short. The answer is a discriminated
 * `PlaceSearchResult` naming its rung of the downgrade ladder;
 * `maps-not-configured` renders `MapsAccessAction`, `limit-reached` says when
 * Google can be asked again.
 */
export function usePlaceSearch(query: PlaceSearchQuery | null) {
  return useLive(placeSearch, query);
}

/**
 * Save a picked Google place. Branch on the result's `kind`: `saved`,
 * `already-saved` (nothing changed), `limit-reached` (nothing asked until its
 * `resumesAt`), or `maps-not-configured`.
 */
export function useSavePlace() {
  return useEndpointMutation(savePlace);
}

/** Drop a custom place (a named pin, no Google place behind it); its icon follows. */
export function useCreateCustomPlace() {
  return useEndpointMutation(createCustomPlace);
}

/**
 * PATCH a place: its title (a custom place's name), a custom place's pin
 * position, its note or its tags (the whole list — Been / Want to go included).
 */
export function useUpdatePlace() {
  return useEndpointMutation(updatePlace);
}

export function useDeletePlace() {
  return useEndpointMutation(deletePlace);
}

/** Re-pick the place's icon with Haiku now (pending for the call's lifetime). */
export function useRegeneratePlaceIcon() {
  return useEndpointMutation(regeneratePlaceIcon);
}

/**
 * The latest `limit` entries of the search history, live, newest first: the
 * Google places opened from a search, each with the query that found it.
 */
export function usePlaceSearchHistory(limit: number) {
  return useLive(placeSearchHistory, { limit });
}

/** Record a Google place opened from a search (created, or moved to the top). */
export function useRecordPlaceSearch() {
  return useEndpointMutation(recordPlaceSearch);
}

/** Remove one search history entry. */
export function useDeletePlaceSearch() {
  return useEndpointMutation(deletePlaceSearch);
}
