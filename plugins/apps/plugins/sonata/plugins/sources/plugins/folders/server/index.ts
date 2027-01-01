import type { ServerPluginDefinition } from "@plugins/framework/plugins/server-core/core";
import { ConfigV2 } from "@plugins/config_v2/server";
import { LiveColumns } from "@plugins/network/plugins/live/server";
import { midiFoldersConfig } from "../shared/config";
import { dismissRefusedSongFile } from "../shared/refused";
import {
  handleDismissRefusedSongFile,
  refusedSongFilesServed,
} from "./internal/refused";
import { folderSongCountServed } from "./internal/song-count";
import { songFile } from "./internal/tables";

export { SongFiles } from "./internal/formats";
export type { SongFileFormat, SongFileRead } from "./internal/formats";

export default {
  description:
    "Watched song folders, every host's half: registers the watched-folder list (a config_v2 listField) and the kinds of file they take, each contributed by its source as a SongFiles.Format, owns the sonata_songs_ext_file side-table (the file a song mirrors, and whether it is gone — exposed to every list of songs), and serves each folder's imported-song count (sonata.midi-folders.song-count) and the files that could not be imported (sonata.refused-song-files, with a dismiss endpoint). Watching, importing and probing the folders is the machine/ half's.",
  httpRoutes: {
    [dismissRefusedSongFile.route]: handleDismissRefusedSongFile,
  },
  contributions: [
    ConfigV2.Register({ descriptor: midiFoldersConfig }),
    LiveColumns.Expose(songFile),
    ...folderSongCountServed.declare,
    ...refusedSongFilesServed.declare,
  ],
} satisfies ServerPluginDefinition;
