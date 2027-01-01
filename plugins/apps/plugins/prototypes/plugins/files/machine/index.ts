import type { MachinePluginDefinition } from "@plugins/framework/plugins/server-core/core";
import { createPrototype } from "../core";
import { FileRootLocation } from "@plugins/infra/plugins/paths/plugins/data-files/machine";
import { keptScansDir } from "../data-dirs";
import { PrototypeHistoryStore, PrototypeKeptScans } from "../server";
import { keptScansFiles } from "../server/internal/kept-scans-root";
import { handleCreate } from "./internal/create";
import { gitHistory } from "./internal/history-provider";
import { checkpointRecordsJob } from "./internal/checkpoint-job";
import { diskKeptScans } from "./internal/kept-scans";

export default {
  description:
    "Prototype files, desktop half: provides the PrototypeHistoryStore host service as one private git repo per prototype under _history/ (the store ./equin prototype log|checkpoint|restore read too), provides PrototypeKeptScans as files in the prototypes-scans cache dir — the listings with their journal mark (written by main alone), and the scans, one file per digest of the scanning code — with FSEvents' history as the tree's change journal (so a restart lists and reads only the folders that moved since the last checkpoint; main's prototypes.checkpoint-records job moves that mark every 5 minutes), and mints new prototypes from the running checkout's prototypes/_template/ (POST /api/prototypes, needsMachine).",
  contributions: [
    PrototypeHistoryStore.provide(gitHistory),
    PrototypeKeptScans.provide(diskKeptScans),
    FileRootLocation(keptScansFiles, keptScansDir),
  ],
  httpRoutes: {
    [createPrototype.route]: handleCreate,
  },
  register: [checkpointRecordsJob],
} satisfies MachinePluginDefinition;
