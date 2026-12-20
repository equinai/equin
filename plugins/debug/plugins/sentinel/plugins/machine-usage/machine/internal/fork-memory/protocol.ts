import type { AppPath } from "@plugins/infra/plugins/host-fs/plugins/user-path/core";
import type { ForkTree } from "./fork-tree-meter";

// The frames between a backend and its fork-memory worker: one request per
// reading, answered by id (two readers — the 30 s owner sampler and an opened
// Machine watcher card — may ask at once).

export type MainToWorkerFrame = {
  type: "measure";
  id: number;
  trees: ForkTree[];
  /**
   * Where the walks are kept across workers (`forkMemoryWalksDir`, created):
   * its walks file is read when the worker's meter starts, rewritten after
   * every reading.
   */
  walksDir: AppPath;
};

export type WorkerToMainFrame =
  | { type: "measured"; id: number; bytes: [pid: number, bytes: number][] }
  | { type: "failed"; id: number; error: string };
