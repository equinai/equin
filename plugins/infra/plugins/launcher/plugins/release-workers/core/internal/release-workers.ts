import type { EnvKey } from "@plugins/infra/plugins/launcher/plugins/env-names/core";
import {
  BUNDLE_DIR_SUFFIX,
  bundledScriptName,
} from "@plugins/infra/plugins/paths/plugins/repo-root/core";

/** One Bun Worker entry of the backend, vendored on disk by a release. */
export interface ReleaseWorker {
  label: string;
  /** The entry's source, repo-relative. */
  entry: string;
  /** The key the backend reads the vendored file's path from. */
  env: EnvKey;
}

/**
 * The backend's Bun Worker entries. `bun build --compile` does not embed a
 * `new Worker(new URL(...))` entry, so a release bundles each to a standalone
 * `.js` at `releaseWorkerFile`, and its host spawns from there.
 */
export const RELEASE_WORKERS: readonly ReleaseWorker[] = [
  // The cluster sentinel: sampler + duress-latch lifecycle (worker-host.ts).
  {
    label: "sentinel worker",
    entry: "plugins/debug/plugins/sentinel/server/internal/worker/entry.ts",
    env: "SENTINEL_WORKER_JS",
  },
  // machine-usage's Postgres memory-map walk (fork-memory/host.ts).
  {
    label: "fork-memory worker",
    entry:
      "plugins/debug/plugins/sentinel/plugins/machine-usage/machine/internal/fork-memory/entry.ts",
    env: "FORK_MEMORY_WORKER_JS",
  },
];

/**
 * Where a release holds this worker, relative to the release's root: inside a
 * directory `repo-root` answers as a root (`BUNDLE_DIR_SUFFIX`), at the entry's
 * own repo-relative path. Built from `repo-root`'s names, so a worker cannot be
 * put where `repo-root` refuses to load.
 */
export function releaseWorkerFile(worker: ReleaseWorker): string {
  return `workers${BUNDLE_DIR_SUFFIX}/${bundledScriptName(worker.entry)}`;
}
