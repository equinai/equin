import type { PluginDefinition } from "@plugins/framework/plugins/web-sdk/core";
import { IdKinds } from "@plugins/ids/web";
import {
  jukeboxArtistIdKind,
  jukeboxSongIdKind,
  jukeboxTagIdKind,
  jukeboxListenIdKind,
} from "../core";

export {
  useJukeboxArtists,
  useJukeboxTags,
  useAddSong,
  useAddSongs,
  useDeleteSongs,
  useUpdateSong,
  useDeleteSong,
  useReplaceSongVideo,
  useReportVideoRefused,
  useRecordListen,
  useFileSuggestedInbox,
  useSweepVideos,
  useRecordSearch,
} from "./internal/hooks";

export default {
  description:
    "Contract layer for the Jukebox app, web half: the live artists and tag-tree hooks and the song mutations (add — by link alone too, or several in one write —, edit, delete — several too —, file the inbox's suggested songs, sweep the videos not checked yet). The songs are read through `jukeboxSongs` (core) — a DataView's live source.",
  contributions: [
    IdKinds.Kind({ kind: jukeboxSongIdKind }),
    IdKinds.Kind({ kind: jukeboxArtistIdKind }),
    IdKinds.Kind({ kind: jukeboxTagIdKind }),
    IdKinds.Kind({ kind: jukeboxListenIdKind }),
  ],
} satisfies PluginDefinition;
