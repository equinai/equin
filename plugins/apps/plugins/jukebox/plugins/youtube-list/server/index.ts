import type { ServerPluginDefinition } from "@plugins/framework/plugins/server-core/core";
import { jukeboxYoutubeListServed } from "./internal/served";
import { youtubeListRetention } from "./internal/retention";

// The lists' table and live read. Reading one runs yt-dlp, so it is the
// `machine/` half's.
export {
  beginYoutubeListRead,
  failYoutubeListRead,
  finishYoutubeListRead,
} from "./internal/writes";

export default {
  description:
    "A YouTube playlist's videos read to be saved as Jukebox songs, server half: the jukebox_youtube_lists table (one row per playlist — its state and its videos: id, title, channel, length) and its live read, jukebox.youtube-list; lists read more than 7 days ago are swept nightly.",
  contributions: [...jukeboxYoutubeListServed.declare],
  register: [youtubeListRetention],
} satisfies ServerPluginDefinition;
