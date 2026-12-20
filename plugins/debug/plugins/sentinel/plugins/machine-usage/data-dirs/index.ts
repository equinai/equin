import { defineDataDir } from "@plugins/infra/plugins/paths/core";

/**
 * The fork-memory walks (`walks.json`): each Postgres process's last region
 * walk, keyed by its pid, start time and footprint — written by a fork-memory
 * worker after every reading, read by the next worker to start (a backend
 * restart), which re-walks only the processes whose stamp moved since. Facts
 * about process incarnations, true whoever wrote them, so every backend's
 * worker shares the one file. `cache`: deleted, the next reading walks every
 * process once.
 */
export const forkMemoryWalksDir = defineDataDir({
  kind: "cache",
  name: "fork-memory-walks",
  owner: "debug/sentinel/machine-usage",
  description:
    "The Postgres processes' last memory-region walks, keyed by pid, start time and footprint, so a restarted backend's first machine-usage reading re-walks only what changed — rebuilt by one full walk when deleted",
  reclaim: { kind: "safe" },
});

export default [forkMemoryWalksDir];
