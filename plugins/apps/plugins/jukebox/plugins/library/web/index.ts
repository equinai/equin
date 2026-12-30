import type { PluginDefinition } from "@plugins/framework/plugins/web-sdk/core";
import { Pane } from "@plugins/primitives/plugins/pane/web";
import { opensPane } from "@plugins/primitives/plugins/app-shell/web";
import { symbol } from "@plugins/ui/plugins/icons/core";
import { JukeboxShell } from "@plugins/apps/plugins/jukebox/plugins/shell/web";
import { JukeboxPlayerSlots } from "@plugins/apps/plugins/jukebox/plugins/player/web";
import { SongArtistLink, SongTagLink } from "./internal/song-links";
import { allSongsPane, artistPane, tagPane } from "./internal/panes";
import {
  AddToQueueAction,
  GoToArtistAction,
  OpenSourceAction,
  PlayNextAction,
  PlaySongAction,
  SongActions,
  useSongPlaying,
} from "./internal/song-actions";
import { SongInfoAction } from "./internal/song-info";
import { SongInfo } from "./internal/song-info-slots";
import { SavedViewActions } from "./internal/saved-view-slots";
import { TagTreeRegion } from "./components/tag-tree";
import { songPresentation } from "./internal/fields";
import { savedViewCount, savedViewPane } from "./internal/saved-views";
import { searchPane } from "./internal/search/search-pane";
import { LibrarySearch } from "./internal/search/library-search";
import {
  SAVED_VIEW_IDS,
  SAVED_VIEWS,
} from "@plugins/apps/plugins/jukebox/plugins/library-core/core";

export { savedViewPane, useSavedViewFilters } from "./internal/saved-views";
export { useLibraryLinks } from "./internal/panes";
export { useLibraryReads } from "./internal/library-reads";
export { usePlayScope, type PlayRequest } from "./internal/play";
export { pageToolbar } from "./internal/page-toolbar";
export { Mosaic } from "./internal/headers";
export { songCover } from "./internal/song-view";
export { SongInfo } from "./internal/song-info-slots";
export {
  SavedViewActions,
  type SavedViewActionProps,
} from "./internal/saved-view-slots";
// The row action set: other plugins add a song's actions to it.
export { SongActions } from "./internal/song-actions";

export default {
  description:
    "The Jukebox library: the sidebar's All songs entry and Tags region — the one nested tag tree (a neutral mark, no colours, a song count and a hover Shuffle per tag) with the artists of each tag nested under it (those with more than one song, at most six, then \"N more artists\" / \"Show fewer\"; the open artist always listed) — and the song view each opens: a DataView over the songs scoped to all songs, a tag (its sub-tags' songs too) or an artist, as a list or a gallery of YouTube stills (a dead video dimmed), grouped by artist (an avatar per group, one-song unknown artists folded into Other artists), genre, year saved or source. The saved views — This month, years ago (saved in this month of an earlier year), Forgotten gems (saved before 2016), Recently saved (the last 150 saves), Not on YouTube, Broken links (every song whose video is dead) — each a sidebar entry (and a housekeeping view opened from Explore: Saved twice) with its count and a whole song view of its own (its own grouping and order), whose Play / Shuffle play what it shows, and what the SavedViewActions slot adds to its header (find-video's Find new videos on Broken links). A tag's header shows its cover mosaic, counts and Shuffle; an artist's its avatar, counts, Play / Shuffle and its tags. Row actions: Play (the scope from the row, in the view's order), Play next, Add to queue, Go to artist, Open on YouTube, Info (a card of what is known about the song: its bookmark title, link with Copy, when it was saved, its tags, its listens, and whether its YouTube video plays — the player's and oEmbed's dated evidence, a removed video said so, with what the SongInfo.DeadActions slot offers — find-video's Find a new video —; a replaced video says when, its old link kept as \"Was …\"); a group header's Play plays the whole group read from the server. The player bar's title opens the playing song's first tag and its artist line the song's artist (JukeboxPlayerSlots.SongPlace / SongArtist). The app's search (JukeboxShell.Search, the top strip): songs (ranked: title start, a title word's start, in the title, the artist, a tag), artists and tags as you type, each word matched in a song's title, artist or tags; recent searches before typing; Everywhere / In <the open tag, artist or saved view>; a song plays from the search's songs, an artist or a tag opens (Shuffle beside), Show all N songs opens the search pane — every song of the search as a song view, its header the query, its count, the artists and tags it names, Play all / Shuffle. The songs lists themselves no longer carry a search box.",
  contributions: [
    songPresentation,
    JukeboxPlayerSlots.SongPlace({ match: "tag", component: SongTagLink }),
    JukeboxPlayerSlots.SongArtist({
      match: "artist",
      component: SongArtistLink,
    }),
    Pane.Register({ pane: allSongsPane }),
    Pane.Register({ pane: tagPane }),
    Pane.Register({ pane: artistPane }),
    Pane.Register({ pane: savedViewPane }),
    Pane.Register({ pane: searchPane }),
    JukeboxShell.Search({ id: "library", component: LibrarySearch }),
    ...SAVED_VIEW_IDS.filter(
      (viewId) => SAVED_VIEWS[viewId].listed === "sidebar",
    ).map((viewId) =>
      JukeboxShell.Sidebar({
        id: `view-${viewId}`,
        title: SAVED_VIEWS[viewId].short,
        icon: SAVED_VIEWS[viewId].icon,
        opens: opensPane(savedViewPane, { viewId }),
        useCount: savedViewCount(viewId),
      }),
    ),
    JukeboxShell.Sidebar({
      id: "all-songs",
      title: "All songs",
      icon: symbol("library-music"),
      opens: opensPane(allSongsPane, {}),
    }),
    JukeboxShell.Sidebar({
      id: "tags",
      title: "Tags",
      icon: symbol("sell"),
      component: TagTreeRegion,
      rail: "cells",
    }),
    SongActions({
      id: "play",
      zone: "primary",
      useActive: useSongPlaying,
      component: PlaySongAction,
    }),
    SongActions({ id: "play-next", component: PlayNextAction }),
    SongActions({ id: "add-to-queue", component: AddToQueueAction }),
    SongActions({ id: "go-to-artist", component: GoToArtistAction }),
    SongActions({ id: "open-source", component: OpenSourceAction }),
    SongActions({ id: "info", component: SongInfoAction }),
  ],
  slots: {
    "jukebox-songs": allSongsPane,
    "jukebox-tag": tagPane,
    "jukebox-artist": artistPane,
    "jukebox-view": savedViewPane,
    "jukebox-search": searchPane,
    "song-actions": SongActions,
    "song-info-dead-actions": SongInfo.DeadActions,
    "saved-view-actions": SavedViewActions,
  },
} satisfies PluginDefinition;
