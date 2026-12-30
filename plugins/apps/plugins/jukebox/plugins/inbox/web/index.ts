import type { PluginDefinition } from "@plugins/framework/plugins/web-sdk/core";
import { Pane } from "@plugins/primitives/plugins/pane/web";
import { opensPane } from "@plugins/primitives/plugins/app-shell/web";
import { symbol } from "@plugins/ui/plugins/icons/core";
import { JukeboxShell } from "@plugins/apps/plugins/jukebox/plugins/shell/web";
import {
  FileUnderArtistAction,
  FileUnderTagAction,
  InboxActions,
  inboxPane,
  PlayInboxAction,
  useInboxSongPlaying,
} from "./components/inbox-pane";
import { useInboxCount } from "./components/inbox-count";
import { JukeboxPlayerSlots } from "@plugins/apps/plugins/jukebox/plugins/player/web";
import { ThemeEngine } from "@plugins/ui/plugins/theme-engine/web";
import { jukeboxInboxTheme } from "./internal/inbox-theme";
import { SongInboxLink } from "./components/song-inbox-link";

export default {
  description:
    "The Jukebox's Inbox — the sidebar's Inbox entry (its count) and its pane: the songs not filed yet, newest first, as a DataView (sorted; searched from the app's top search), each row filed in one press under its suggested known artist (the artist it was saved with, or one whose name is in its title) or under a tag picked from the tag tree (it then leads the song's tags); File all N known artists files every suggested song at once (server side, the whole inbox); Listen through plays the inbox; a box on top adds a song by pasting its link (titled from the link — a YouTube video's own title —, into the inbox; a link already saved says so). The player bar's title opens the Inbox for a song not filed yet (JukeboxPlayerSlots.SongPlace).",
  contributions: [
    Pane.Register({ pane: inboxPane }),
    ThemeEngine.SubTheme(jukeboxInboxTheme),
    JukeboxPlayerSlots.SongPlace({ match: "inbox", component: SongInboxLink }),
    JukeboxShell.Sidebar({
      id: "inbox",
      title: "Inbox",
      icon: symbol("inbox"),
      opens: opensPane(inboxPane, {}),
      useCount: useInboxCount,
    }),
    InboxActions({
      id: "play",
      zone: "primary",
      useActive: useInboxSongPlaying,
      component: PlayInboxAction,
    }),
    InboxActions({ id: "file-artist", component: FileUnderArtistAction }),
    InboxActions({ id: "file-tag", component: FileUnderTagAction }),
  ],
  slots: { "jukebox-inbox": inboxPane, "inbox-actions": InboxActions },
} satisfies PluginDefinition;
