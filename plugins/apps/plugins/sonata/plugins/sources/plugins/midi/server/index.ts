import type { ServerPluginDefinition } from "@plugins/framework/plugins/server-core/core";
import { LiveColumns } from "@plugins/network/plugins/live/server";
import { rawEndpointHandler } from "@plugins/infra/plugins/endpoints/server";
import { SongFiles } from "@plugins/apps/plugins/sonata/plugins/sources/plugins/folders/server";
import { createMidiSong, getSongMidiCover } from "../shared/endpoints";
import { handleCreateMidiSong } from "./internal/routes";
import { songMidiRowsServed } from "./internal/resources";
import { handleMidiCover } from "./internal/cover";
import { songMidi } from "./internal/tables";
import { seedMidiStarters, reconcileSeededStarters } from "./internal/seed";
import { backfillContentHashes, readMidiSongFile } from "./internal/import";
import { midiFileExtensions } from "./internal/file-extensions";

export { songMidi } from "./internal/tables";
export { MIDI_SOURCE_ID } from "../shared/constants";
export { importMidiSong } from "./internal/import";
export type { ImportMidiSongInput } from "./internal/import";

export default {
  description:
    "Owns the sonata_songs_ext_midi side-table: per-song MIDI attachment + track count. Creates MIDI-backed songs, serves each song's MIDI row as the lookup-only live collection sonata.midi (what the player hydrates the song from), exposes its track count to every list of songs (LiveColumns.Expose), imports the .mid and .midi files of the watched folders (SongFiles.Format), serves each song's falling-notes cover (GET …/midi/cover/<version>.svg, drawn by covers), and seeds the bundled public-domain MIDI starters at boot (Bach's C-major prelude written from notes; Mendelssohn, Scriabin and Grieg as Mutopia Project files).",
  httpRoutes: {
    [createMidiSong.route]: handleCreateMidiSong,
    [getSongMidiCover.route]: rawEndpointHandler(
      getSongMidiCover,
      handleMidiCover,
    ),
  },
  contributions: [
    LiveColumns.Expose(songMidi),
    ...songMidiRowsServed.declare,
    SongFiles.Format({
      extensions: midiFileExtensions,
      read: readMidiSongFile,
    }),
  ],
  onReady: async () => {
    await seedMidiStarters();
    // Drop managed seed songs no longer in STARTERS (renamed/removed starters).
    // After seeding so newly-added ids are never transiently absent.
    await reconcileSeededStarters();
    await backfillContentHashes();
  },
} satisfies ServerPluginDefinition;
