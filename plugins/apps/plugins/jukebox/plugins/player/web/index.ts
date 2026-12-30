import type { PluginDefinition } from "@plugins/framework/plugins/web-sdk/core";
import { ConfigV2 } from "@plugins/config_v2/web";
import { BackgroundMusic } from "@plugins/music/plugins/background/web";
import { jukeboxApp } from "@plugins/apps/plugins/jukebox/plugins/shell/core";
import { JukeboxShell } from "@plugins/apps/plugins/jukebox/plugins/shell/web";
import { jukeboxPlayerConfig } from "../shared/config";
import { JukeboxPlayer } from "./components/jukebox-player";
import { PlayerBar } from "./components/player-bar";
import {
  useJukeboxMusicAvailable,
  useJukeboxMusicTitle,
  useJukeboxTrackSkip,
} from "./internal/music";
import { ThemeEngine } from "@plugins/ui/plugins/theme-engine/web";
import { jukeboxTransportTheme } from "./internal/transport-theme";
import { jukeboxSongNamesTheme } from "./internal/song-names-theme";
import { JUKEBOX_MUSIC_SOURCE } from "./internal/source";
import { JukeboxPlayerSlots } from "./internal/song-links";

export { useJukeboxPlayer, type JukeboxPlayer } from "./internal/public";
export {
  JukeboxPlayerSlots,
  type SongLinkProps,
  type SongPlaceKind,
} from "./internal/song-links";
export { SongNames } from "./components/song-names";
export { SongLinkButton } from "./components/song-link";

export default {
  description:
    "The Jukebox player: one play queue for every tab and device (the server's jukebox.playback, read live), and one YouTube player per page — the `jukebox` background music source's Player, rendered at the page root, so playback outlives the app's views and follows Keep playing across apps; its iframe lives on a stage parked off screen and moved (Element.moveBefore, never reloaded) into the player bar's picture. Every page shows the shared queue and drives it (play a list from a song, play next, add to queue, previous / next, jump — each move awaited until this page reads it back before sound starts); one page makes the sound: the page whose player plays reports itself (device, playing, where in which song) and becomes the active page, another page starting the Jukebox takes the sound from it (the page it took it from pauses), a page not playing pauses the active page remotely, and its player bar says 'Playing on <device>' with Play here — the song starts there where the other page is now; a page whose music stops, or that goes away (a beacon on pagehide), releases its place. Asked to play with nothing ever queued, the player shuffles the whole library (the idle bar's round Play starts the recently saved songs instead); the player bar under every view (JukeboxShell.BottomBar: thumbnail — on the page playing, a click grows it and the bar, animated, into the video —, title — opening the song's folder, dispatched on the song read live through JukeboxPlayerSlots.SongPlace by where it is kept (tag: the library opens its first tag; inbox: the Inbox; neither: plain) —, artist — opening its artist through JukeboxPlayerSlots.SongArtist —, ⏮ ▶ ⏭, where the song is — the band's top line, seekable on the page playing (read-only from the shared position on a page while another plays) — 'Playing from <scope> · n / N · 0:21 / 2:44', the scope's name opening the view the queue was started from, Queue); the queue panel; the media session with next / previous, and the music button's title, offer and ⏮ / ⏭ (the source's useTrackSkip), all from the shared queue; YouTube autoplay — past the queue's end, YouTube's Mix for its last song ('∞ YouTube autoplay · after <song>', its picks — on the page playing them — marked when in the library, ＋ Save into the inbox, the Autoplay switch, a config on by default); a refused video is reported to the dead-video ledger (library-core) and skipped. useJukeboxPlayer() is what the library starts playback with.",
  contributions: [
    ConfigV2.WebRegister({ descriptor: jukeboxPlayerConfig }),
    ThemeEngine.SubTheme(jukeboxTransportTheme),
    ThemeEngine.SubTheme(jukeboxSongNamesTheme),
    BackgroundMusic.Source({
      id: JUKEBOX_MUSIC_SOURCE,
      app: jukeboxApp,
      kind: "Songs",
      useTitle: useJukeboxMusicTitle,
      useAvailable: useJukeboxMusicAvailable,
      useTrackSkip: useJukeboxTrackSkip,
      Player: JukeboxPlayer,
      // The player puts its song in the media session, with next / previous.
      ownsMediaSession: true,
    }),
    JukeboxShell.BottomBar({ id: "player-bar", component: PlayerBar }),
  ],
  slots: JukeboxPlayerSlots,
} satisfies PluginDefinition;
