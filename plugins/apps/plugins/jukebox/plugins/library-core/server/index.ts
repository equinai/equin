import type { ServerPluginDefinition } from "@plugins/framework/plugins/server-core/core";
import { IdKinds } from "@plugins/ids/server";
import { TagTrees } from "@plugins/tag-tree/plugins/engine/server";
import { DerivedTable } from "@plugins/database/plugins/derived-tables/server";
import { jukeboxVideoSaves } from "./internal/video-saves";
import { jukeboxVideoLinked } from "./internal/tables-video-linked-event";
import { jukeboxSongListens } from "./internal/song-listens";
import {
  addSong,
  addSongs,
  deleteSong,
  deleteSongs,
  fileSuggestedInbox,
  jukeboxArtistIdKind,
  jukeboxSongIdKind,
  jukeboxTagIdKind,
  jukeboxListenIdKind,
  recordListen,
  replaceSongVideo,
  reportVideoRefused,
  sweepVideos,
  updateSong,
  recordSearch,
} from "../core";
import {
  handleRecordSearch,
  jukeboxRecentSearchesServed,
} from "./internal/searches";
import {
  handleAddSong,
  handleAddSongs,
  handleDeleteSong,
  handleDeleteSongs,
  handleRecordListen,
  handleReplaceSongVideo,
  handleReportVideoRefused,
  handleSweepVideos,
  handleUpdateSong,
} from "./internal/handlers";
import {
  jukeboxArtistsServed,
  jukeboxSongsServed,
  jukeboxTagsServed,
} from "./internal/resources";
import { jukeboxTagTreeServed } from "./internal/tag-tree";
import {
  jukeboxLibraryShapeServed,
  jukeboxPlaylistServed,
} from "./internal/library-reads";
import { jukeboxExploreServed } from "./internal/explore";
import {
  jukeboxVideoFactsServed,
  jukeboxVideoNamesServed,
  sweepVideosJob,
} from "./internal/videos";
import {
  handleFileSuggestedInbox,
  jukeboxInboxSuggestionsServed,
} from "./internal/inbox";

export { importSongs, type ImportSongsResult } from "./internal/import";
export {
  recordVideoLengths,
  videosWithoutLength,
  type RecordedLength,
} from "./internal/lengths";
export { _jukeboxSongs } from "./internal/tables";
export { insertListens, type SongListen } from "./internal/listens";
export { jukeboxVideoLinked } from "./internal/tables-video-linked-event";
export { jukeboxTagTreeServed } from "./internal/tag-tree";

export default {
  description:
    "Contract layer for the Jukebox app, server half: the jukebox_songs / jukebox_artists / jukebox_tags tables, the live songs window (artist and genre joined in, so a rename reaches every row), the whole artists and tags sets, the song writes (add into the inbox — or filed, when it comes with a tag —, add or delete several in one write (a playlist saved, and undone), edit title / artist by name / tags / inbox, delete — an artist left with no song is deleted), the tag tree served through the tag-tree engine, importSongs (a generic songs file, idempotent by link), and the jukebox_video_saves rollup (per video, how many songs link to it — the songs window's saves), the dead-video ledger jukebox_videos (the player's refusal, POST /api/jukebox/videos/:videoId/refused, recorded with oEmbed's answer and resolved to a verdict the songs window joins in as videoStatus, plus each video's length read without playing it — kept once read, so a removed video's song keeps it — joined in as the song's length, the jukebox.videoLinked event every write linking a song to a video emits (add, import, a replaced video) for the machine half's length job, and read per video as jukebox.video-facts — each source's evidence with its date and the video's name, for a song's info card); the library's shape (jukebox.library-shape: per tag its rolled-up song / artist counts and cover, per artist its songs, inbox count, tags and avatar) and its playlists (jukebox.playlist: a scope's playable songs — all, a tag, an artist, a saved view or the inbox — one group of it, in the song view's order — read on demand by Play, Shuffle and a group's play); a song added by its link alone is titled from it (a YouTube video's own title through oEmbed); the inbox's suggestions (jukebox.inbox-suggestions: each inbox song's likely known artist — its own, or one named in its title) and POST /api/jukebox/inbox/file-suggested, which files every suggested song under its artist in one write; Explore's numbers (jukebox.explore: totals, songs per year and per genre × year, the most-saved artists, and the housekeeping counts — saved twice, not on YouTube, broken links (a dead video), videos not checked yet) the listens log jukebox_listens (POST /api/jukebox/songs/:id/listens — a play or a skip, written by the player) and its per-song rollup jukebox_song_listens (plays, skips, last played — the songs window's playCount, skipCount, lastPlayedAt), the recent searches (jukebox_searches, read as jukebox.recent-searches, written by POST /api/jukebox/searches as a search is acted on: the latest 5, each once), and the jukebox.videos.sweep job (POST /api/jukebox/videos/sweep) that asks oEmbed about every video not checked yet, 8 in flight.",
  httpRoutes: {
    [addSong.route]: handleAddSong,
    [addSongs.route]: handleAddSongs,
    [deleteSongs.route]: handleDeleteSongs,
    [updateSong.route]: handleUpdateSong,
    [deleteSong.route]: handleDeleteSong,
    [replaceSongVideo.route]: handleReplaceSongVideo,
    [reportVideoRefused.route]: handleReportVideoRefused,
    [recordListen.route]: handleRecordListen,
    [fileSuggestedInbox.route]: handleFileSuggestedInbox,
    [sweepVideos.route]: handleSweepVideos,
    [recordSearch.route]: handleRecordSearch,
  },
  register: [sweepVideosJob, jukeboxVideoLinked],
  contributions: [
    IdKinds.Kind({ kind: jukeboxSongIdKind }),
    IdKinds.Kind({ kind: jukeboxArtistIdKind }),
    IdKinds.Kind({ kind: jukeboxTagIdKind }),
    IdKinds.Kind({ kind: jukeboxListenIdKind }),
    ...jukeboxSongsServed.declare,
    ...jukeboxArtistsServed.declare,
    ...jukeboxTagsServed.declare,
    ...jukeboxLibraryShapeServed.declare,
    ...jukeboxPlaylistServed.declare,
    ...jukeboxVideoNamesServed.declare,
    ...jukeboxVideoFactsServed.declare,
    ...jukeboxInboxSuggestionsServed.declare,
    ...jukeboxExploreServed.declare,
    ...jukeboxRecentSearchesServed.declare,
    TagTrees.Tree(jukeboxTagTreeServed),
    DerivedTable(jukeboxVideoSaves),
    DerivedTable(jukeboxSongListens),
  ],
} satisfies ServerPluginDefinition;
