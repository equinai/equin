import type { ServerPluginDefinition } from "@plugins/framework/plugins/server-core/core";

// Server-side YouTube: whether a video plays in an embed (oEmbed), and search
// (yt-dlp, the `youtube-audio` dependency this plugin declares).
export { checkOembed } from "./internal/oembed";
export type { OembedCheck, OembedMeta } from "./internal/oembed";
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
    "Server-side YouTube: checkOembed(videoId) asks oEmbed whether a video plays in an embed (status code mapped by the core's statusFromOembedCode, plus the title and channel of a 200), and searchYouTube(query, exec) lists YouTube's results for a query (id, title, channel, duration, views, verified, art track) through yt-dlp's flat search, and readVideoLengths(ids, exec) how long up to 50 videos are (a flat search for each id, its own page for the few the search does not list; nothing downloaded or played; an unavailable video or a live stream answered as none, with YouTube's reason), and readPlaylist(listId, exec) a playlist's or an album's videos in its order (its own page read flat: id, title, channel, length; up to 500; a list that is gone or private answered as unavailable), from the on-demand `youtube-audio` dependency this plugin owns.",
} satisfies ServerPluginDefinition;
