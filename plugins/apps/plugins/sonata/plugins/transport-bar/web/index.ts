import type { PluginDefinition } from "@plugins/framework/plugins/web-sdk/core";
import {
  sonataPlayerPane,
  songPeekPane,
} from "@plugins/apps/plugins/sonata/plugins/library/web";
import { SonataPlayer } from "@plugins/apps/plugins/sonata/plugins/player/web";
import { ThemeEngine } from "@plugins/ui/plugins/theme-engine/web";
import { TempoWheel } from "./components/tempo-wheel";
import { TransportPlay } from "./components/transport-play";
import { sonataTransportTheme } from "./internal/transport-theme";

export default {
  description:
    "Sonata transport controls: the play/pause button at the head of the player's transport strip (togglePlay, count-in aware) and the playback-speed jog wheel in the player header (and the song peek's), folded to its readout at rest.",
  contributions: [
    ThemeEngine.SubTheme(sonataTransportTheme),
    SonataPlayer.Transport({ id: "play", component: TransportPlay }),
    sonataPlayerPane.Actions({ id: "speed", component: TempoWheel }),
    songPeekPane.Actions({ id: "speed", component: TempoWheel }),
  ],
} satisfies PluginDefinition;
