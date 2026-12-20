export {
  songLengthClock,
  SONG_LENGTH_STATES,
  type SongLengthState,
} from "./internal/song-length";
export {
  jukeboxSongIdKind,
  jukeboxArtistIdKind,
  jukeboxTagIdKind,
  jukeboxListenIdKind,
  type JukeboxSongId,
  type JukeboxArtistId,
  type JukeboxTagId,
} from "./internal/id-kinds";
export { jukeboxSongFields, jukeboxArtistFields } from "./internal/fields";
export {
  jukeboxSongsEntityRef,
  jukeboxArtistsEntityRef,
  jukeboxTagsEntityRef,
} from "./internal/entity-refs";
export {
  JukeboxSongRecordSchema,
  type JukeboxSongRecord,
  JukeboxArtistSchema,
  type JukeboxArtist,
  JukeboxTagSchema,
  type JukeboxTag,
} from "./internal/schema";
export {
  jukeboxSongs,
  type JukeboxSong,
  jukeboxArtists,
  jukeboxTags,
  jukeboxTagTree,
} from "./internal/resources";
export {
  addSong,
  AddSongBodySchema,
  type AddSongBody,
  AddSongResultSchema,
  type AddSongResult,
  addSongs,
  AddSongsBodySchema,
  type AddSongsBody,
  AddSongsResultSchema,
  type AddSongsResult,
  deleteSongs,
  SONGS_BATCH_MAX,
  updateSong,
  UpdateSongBodySchema,
  type UpdateSongBody,
  deleteSong,
  replaceSongVideo,
  ReplaceSongVideoBodySchema,
  type ReplaceSongVideoBody,
  ReplaceSongVideoResultSchema,
  type ReplaceSongVideoResult,
} from "./internal/endpoints";
export {
  ImportFileSchema,
  type ImportFile,
  ImportSongSchema,
  type ImportSong,
} from "./internal/import-file";
export { artistKey } from "./internal/artist-key";
export { songOfVideo, type VideoSong } from "./internal/video-title";
export { suggestTagsForArtist } from "./internal/tag-suggestions";
export { songSourceOf } from "./internal/source";
export {
  DEAD_VIDEO_STATUSES,
  isDeadVideo,
  resolveVideoStatus,
  reportVideoRefused,
} from "./internal/video-status";
export {
  jukeboxLibraryShape,
  LibraryShapeSchema,
  type LibraryShape,
  type LibraryShapeTag,
  type LibraryShapeArtist,
  TAG_COVERS_MAX,
  jukeboxPlaylist,
  PlaylistQuerySchema,
  type PlaylistQuery,
  type PlaylistScope,
  type PlaylistGroup,
  PLAYLIST_ORDER_FIELDS,
  PLAYLIST_MAX,
  type Playlist,
} from "./internal/library-reads";
export {
  jukeboxVideoNames,
  VIDEO_NAMES_MAX,
  type VideoName,
  type VideoNames,
  type VideoNamesQuery,
} from "./internal/video-names";
export {
  jukeboxVideoFacts,
  type VideoFacts,
  type VideoFactsQuery,
  type VideoEvidence,
} from "./internal/video-facts";
export {
  SAVED_VIEW_IDS,
  SAVED_VIEWS,
  type SavedViewId,
  type SavedView,
  type SavedViewContext,
  type SongsWhere,
  isSavedViewId,
  savedViewFilter,
  RECENTLY_SAVED_COUNT,
  FORGOTTEN_BEFORE_YEAR,
  STALE_AFTER_DAYS,
} from "./internal/saved-views";
export {
  suggestArtist,
  type ArtistSuggestionWhy,
  jukeboxInboxSuggestions,
  InboxSuggestionsSchema,
  type InboxSuggestions,
  type InboxSuggestion,
  fileSuggestedInbox,
} from "./internal/inbox";
export {
  jukeboxExplore,
  ExploreSchema,
  type Explore,
  EXPLORE_FIRST_YEAR,
  TOP_ARTISTS_COUNT,
  sweepVideos,
} from "./internal/explore";
export {
  ListenKindSchema,
  type ListenKind,
  LISTEN_PLAY_THRESHOLD_S,
  listenPlayThreshold,
  recordListen,
} from "./internal/listens";
export {
  jukeboxRecentSearches,
  recordSearch,
  RECENT_SEARCHES_MAX,
  type RecentSearches,
} from "./internal/searches";
