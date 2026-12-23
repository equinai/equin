import type { MachinePluginDefinition } from "@plugins/framework/plugins/server-core/core";
import {
  pianoSessionsCatchUp,
  pianoSessionsWatcher,
  startIngest,
  stopIngest,
} from "./internal/ingest";

export default {
  description:
    "Recorded piano sessions, desktop half: indexes the files the piano recorder (the dev.equin.piano-recorder login service) writes, on every new file and once after boot.",
  register: [pianoSessionsWatcher, pianoSessionsCatchUp],
  onReady: startIngest,
  onShutdown: stopIngest,
} satisfies MachinePluginDefinition;
