import type { ServerPluginDefinition } from "@plugins/framework/plugins/server-core/core";

export { writeJukeboxFixture } from "./internal/write-library";

export default {
  description:
    "Jukebox fixtures, server half: writeJukeboxFixture writes a JukeboxFixture through the app's real write paths — the songs through importSongs (tag paths and artists found or created), each video's length through the length job's write, the plays through the listens log — so YouTube is asked nothing. Derives nothing else.",
} satisfies ServerPluginDefinition;
