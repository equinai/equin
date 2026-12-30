import type { PluginDefinition } from "@plugins/framework/plugins/web-sdk/core";
import { Pane } from "@plugins/primitives/plugins/pane/web";
import { opensPane } from "@plugins/primitives/plugins/app-shell/web";
import { symbol } from "@plugins/ui/plugins/icons/core";
import { JukeboxShell } from "@plugins/apps/plugins/jukebox/plugins/shell/web";
import { ThemeEngine } from "@plugins/ui/plugins/theme-engine/web";
import { listenPane } from "./components/listen-pane";
import { jukeboxHeroTheme } from "./internal/hero-theme";

export default {
  description:
    "The Jukebox's Listen home — the app's index pane and the sidebar's Listen entry: a hero with the library's counts, Shuffle everything and Rediscover (songs saved before 2017, shuffled); Stations, one card per genre (root tag) with its cover mosaic and song count, opening the genre, a round Shuffle over the cover on hover; and a shelf per saved view (This month, years ago — while it holds a song —, Forgotten gems, Recently saved): a dozen of its songs (a pick that changes daily, the latest saves in order), each playing the shelf from it, under a title that opens the whole view ('See all N ›').",
  contributions: [
    Pane.Register({ pane: listenPane }),
    ThemeEngine.SubTheme(jukeboxHeroTheme),
    JukeboxShell.Sidebar({
      id: "listen",
      title: "Listen",
      icon: symbol("home"),
      opens: opensPane(listenPane, {}),
    }),
  ],
  slots: { "jukebox-home": listenPane },
} satisfies PluginDefinition;
