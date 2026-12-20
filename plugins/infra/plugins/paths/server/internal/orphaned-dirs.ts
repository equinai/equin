import type { Namespace } from "@plugins/infra/plugins/namespace/core";
import { thisProcessMayMoveSharedData } from "../../core/internal/data-dir";
import {
  recordOrphanTombstones,
  settleOrphanTombstones,
  soleDeclarationsOf,
  type OrphanSettlement,
  type SoleDeclarations,
} from "../../core/internal/data-dirs-manifest";
import { orphanedDataDirs } from "../../data-dirs";
import { loadDeclaredDataDirs } from "./declared-data-dirs";

/**
 * Read what `namespace` alone may own under the data root — call BEFORE its
 * registry dir (and with it its manifest) is removed; record it with
 * {@link recordOrphanedDataDirs} after. See `core/internal/data-dirs-manifest.ts`.
 */
export function readSoleDeclarations(
  namespace: Namespace,
): Promise<SoleDeclarations> {
  return soleDeclarationsOf(namespace);
}

/** Tombstone what {@link readSoleDeclarations} found, for main's boot to settle. */
export function recordOrphanedDataDirs(sole: SoleDeclarations): Promise<void> {
  return recordOrphanTombstones(orphanedDataDirs.path, sole);
}

/**
 * Main's boot: settle every tombstone against what main's OWN code declares
 * (each `data-dirs/index.ts` loaded strictly — a module that fails to load
 * throws here rather than reading as a directory nothing declares) and every
 * live namespace's manifest. Anything else is a no-op: only the process
 * allowed to move shared data quarantines it.
 */
export async function settleOrphanedDataDirs(): Promise<
  OrphanSettlement[] | "not-the-mover"
> {
  if (!(await thisProcessMayMoveSharedData())) return "not-the-mover";
  const loaded = await loadDeclaredDataDirs({ strict: true });
  const declared = new Set<string>();
  for (const item of loaded) {
    declared.add(`${item.spec.kind}/${item.spec.name}`);
    for (const move of item.spec.movedFrom ?? []) declared.add(move.from);
  }
  return settleOrphanTombstones({ dir: orphanedDataDirs.path, declared });
}

/** One line for the boot log. */
export function describeOrphanSettlements(
  settled: readonly OrphanSettlement[],
): string {
  return settled
    .map((s) => {
      switch (s.outcome) {
        case "owned":
          return `${s.key}: declared again by ${s.by}`;
        case "gone":
          return `${s.key}: gone`;
        case "waiting":
          return `${s.key}: unowned, quarantined after ${s.until}`;
        case "quarantined":
          return `${s.key}: quarantined to ${s.to} (last declared by ${s.lastDeclaredBy})`;
      }
    })
    .join("; ");
}
