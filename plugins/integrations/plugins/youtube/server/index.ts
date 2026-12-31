import type { ServerPluginDefinition } from "@plugins/framework/plugins/server-core/core";

// Server-side YouTube through yt-dlp (the `youtube-audio` dependency this
// plugin declares), so it needs the computer. Whether a video plays in an embed
// is oEmbed's to say, and needs none: the `oembed` sub-plugin, which also lists
// the embedded player in the external-service catalogue for the same reason.
export { searchYouTube, searchYouTubeWith } from "./internal/search";
export type { SearchOptions, YouTubeSearchResult } from "./internal/search";
export {
  readVideoLengths,
  readVideoLengthsWith,
  VIDEO_LENGTHS_MAX_IDS,
} from "./internal/lengths";
export type { VideoLength, VideoLengthsOptions } from "./internal/lengths";
export {
  readPlaylist,
  readPlaylistWith,
  PLAYLIST_MAX_ITEMS,
  PlaylistItemSchema,
  PlaylistReadSchema,
} from "./internal/playlist";
export type {
  PlaylistItem,
  PlaylistRead,
  PlaylistOptions,
} from "./internal/playlist";

export default {
  description:
    "Server-side YouTube: searchYouTube(query, exec) lists YouTube's results for a query (id, title, channel, duration, views, verified, art track) through yt-dlp's flat search, readVideoLengths(ids, exec) how long up to 50 videos are (a flat search for each id, its own page for the few the search does not list; nothing downloaded or played; an unavailable video or a live stream answered as none, with YouTube's reason), and readPlaylist(listId, exec) a playlist's or an album's videos in its order (its own page read flat: id, title, channel, length; up to 500; a list that is gone or private answered as unavailable), from the on-demand `youtube-audio` dependency this plugin owns.",
} satisfies ServerPluginDefinition;
