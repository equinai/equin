import type { PluginDefinition } from "@plugins/framework/plugins/web-sdk/core";
import { Pane } from "@plugins/primitives/plugins/pane/web";
import { opensPane } from "@plugins/primitives/plugins/app-shell/web";
import { symbol } from "@plugins/ui/plugins/icons/core";
import { JukeboxShell } from "@plugins/apps/plugins/jukebox/plugins/shell/web";
import { ThemeEngine } from "@plugins/ui/plugins/theme-engine/web";
import { jukeboxStatTheme } from "./internal/stat-theme";
import { explorePane } from "./components/explore-pane";

export default {
  description:
    "The Jukebox's Explore page and its sidebar entry: the library's numbers (songs, artists, the busiest year, the share that plays here); a genre × year heatmap of songs saved (one hue, darker for more; the oldest column '≤'13' holds everything saved before the bookmarks were imported in March 2013; a cell's tooltip names its count, a press shuffles that genre's songs of that year, a genre's name opens it); the most-saved artists as bars, each opening its artist; and housekeeping — songs saved twice, not on YouTube and broken links (a dead video), each opening its list, with the videos YouTube was not asked about yet and a button that checks them all in the background.",
  contributions: [
    Pane.Register({ pane: explorePane }),
    ThemeEngine.SubTheme(jukeboxStatTheme),
    JukeboxShell.Sidebar({
      id: "explore",
      title: "Explore",
      icon: symbol("insights"),
      opens: opensPane(explorePane, {}),
    }),
  ],
  slots: { "jukebox-explore": explorePane },
} satisfies PluginDefinition;
