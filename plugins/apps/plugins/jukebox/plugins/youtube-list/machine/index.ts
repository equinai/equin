import type { MachinePluginDefinition } from "@plugins/framework/plugins/server-core/core";
import { readYoutubeList } from "../core";
import { handleReadYoutubeList } from "./internal/handlers";
import { youtubeListJob } from "./internal/read-job";

export default {
  description:
    "A YouTube playlist's videos read to be saved as Jukebox songs, desktop half: POST /api/jukebox/youtube-lists (needsMachine) marks the list reading and starts jukebox.youtube-list, a supervised job whose child runs yt-dlp's flat listing of the playlist's page (up to 200 videos; a list that is gone or private is recorded with YouTube's reason).",
  register: [youtubeListJob],
  httpRoutes: {
    [readYoutubeList.route]: handleReadYoutubeList,
  },
} satisfies MachinePluginDefinition;
