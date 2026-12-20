import { defineHostPool } from "@plugins/infra/plugins/host/plugins/host-admission/server";
import {
  HOST_POOLS,
  type Priority,
} from "@plugins/infra/plugins/host/plugins/host-admission/core";
import type { SpawnResult } from "@plugins/infra/plugins/spawn/core";

/** Spawns the copy: tier chosen by the gate, not the caller. */
export type CopySpawn = (
  argv: string[],
  opts: { timeoutMs: number },
) => Promise<SpawnResult>;

/**
 * Admits one seed copy: runs `fn` once it may copy, handing it the spawn to
 * copy with. A required parameter of `adoptDepStore`, so a test passes its own
 * and never takes the host's slot.
 */
export type SeedCopyGate = <T>(
  priority: Priority,
  fn: (spawn: CopySpawn) => Promise<T>,
  // Cancels the wait for the slot; the copy itself is bounded by its timeout.
  signal?: AbortSignal,
) => Promise<T>;

// One seed copy at a time, host-wide (host-admission's `dep-store-copy`,
// sized there). A copy is ~140k per-file APFS clones: filesystem metadata
// load no CPU or memory window counts. 2026-12-20 12:57–13:29, 2–4 ran at
// once (launches' and spare refills') and main's reads took 0.7–1.4 s;
// lstat ×3,000 max 155 ms with none running, 1,077 ms with two
// (task-1797773143-ytvy0p). Foreground holder: launches queue on the slot,
// and a darwinbg spare-refill copy ran 142–389 s against 30–75 s.
const copyPool = defineHostPool({
  id: "dep-store-copy",
  size: HOST_POOLS["dep-store-copy"].size,
  holder: "foreground",
});

export const seedCopyGate: SeedCopyGate = (priority, fn, signal) =>
  copyPool.run((slot) => fn((argv, opts) => slot.spawn(argv, opts)), {
    priority,
    signal,
  });
