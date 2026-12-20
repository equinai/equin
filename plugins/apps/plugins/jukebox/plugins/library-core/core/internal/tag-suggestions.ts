/**
 * The tags to offer for a new song by `artistId`: the tags that artist's
 * other songs carry, the one most of them carry first (ties in the shape's
 * order), at most `max`. None for an artist the library does not know.
 */
export function suggestTagsForArtist<TagId extends string>(
  shape: {
    readonly artists: readonly {
      readonly id: string;
      readonly tags: readonly { readonly id: TagId; readonly songs: number }[];
    }[];
  },
  artistId: string | null,
  max = 3,
): TagId[] {
  if (artistId === null) return [];
  const artist = shape.artists.find((a) => a.id === artistId);
  if (artist === undefined) return [];
  return artist.tags
    .map((tag, index) => ({ tag, index }))
    .sort((a, b) => b.tag.songs - a.tag.songs || a.index - b.index)
    .slice(0, max)
    .map(({ tag }) => tag.id);
}
