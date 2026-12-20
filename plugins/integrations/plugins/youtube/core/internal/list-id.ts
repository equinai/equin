import { canParseUrl } from "@plugins/packages/plugins/floor-compat/core";

/** A playlist id as YouTube writes one: `PL…`, `OLAK5uy_…` (an album), `UU…`. */
const LIST_ID = /^[A-Za-z0-9_-]{10,64}$/;

/** Whether `value` reads as a playlist id that names a fixed list (not a Mix). */
export function isYoutubeListId(value: string): boolean {
  // `RD…` is a Mix: endless, and made for whoever watches — not a list to save.
  return LIST_ID.test(value) && !value.startsWith("RD");
}

/**
 * The playlist a YouTube URL is in (its `list=`: a watch page playing a
 * playlist or an album, a playlist's own page). Null for a URL with none, a
 * Mix (`RD…`), and the personal queues that are no list anyone else can read
 * (`WL` Watch later, `LL` Liked videos).
 */
export function youtubeListId(raw: string): string | null {
  if (!canParseUrl(raw)) return null;
  const list = new URL(raw).searchParams.get("list");
  return list !== null && isYoutubeListId(list) ? list : null;
}
