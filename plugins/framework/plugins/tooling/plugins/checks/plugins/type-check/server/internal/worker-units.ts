import {
  HOLDER_PEAK_WINDOW_MS,
  type Grant,
} from "@plugins/infra/plugins/host/plugins/host-admission/core";
import { wallNow } from "@plugins/packages/plugins/deadline/core";
import {
  batchedRunUnits,
  TYPE_CHECK_LIGHT_UNITS,
  type TscMode,
} from "../../core";
import {
  readWorkerMemory,
  type WorkerMemoryRecord,
} from "../../shared/worker-memory-log";

/**
 * The most a batched run held at once: a batch beside the worker, or the
 * worker alone at its largest. Null for a run that says nothing of the full
 * profile's batches: one that batched nothing, one on the one-unit profile,
 * one recorded before the log said what was held at once, and a dual run
 * (admitted at a weight of its own, its worker holding two walks).
 */
export function batchedTreePeak(r: WorkerMemoryRecord): number | null {
  if (r.admission === "light" || r.mode === "dual") return null;
  if (r.profile !== "full" || r.batches?.treeBytes === undefined) return null;
  return Math.max(r.workerBytes, r.batches.treeBytes);
}

/**
 * The units of its holder's grant a worker spends, by the pool that admits it:
 * a light run its small programs; a dual run the whole grant, its holder being
 * admitted for it alone (`plugins/backstop`); any other heavy run what this
 * host's batched runs were measured to hold (`batchedRunUnits`), read now. A
 * heavy run is not known to batch before it has run, so one that does not
 * (about two in three, mean 3.5 GB in the two weeks to 2027-01-01) is weighed
 * as if it did. The
 * one place a spawner gets a weight from, so a run cannot be admitted at
 * another's.
 */
export async function workerUnits(
  mode: TscMode,
  pool: "light" | "heavy",
  grant: Grant,
): Promise<number> {
  if (pool === "light") return TYPE_CHECK_LIGHT_UNITS;
  if (mode === "dual") return grant.units;
  const { records } = await readWorkerMemory(
    wallNow("lookback") - HOLDER_PEAK_WINDOW_MS,
  );
  return batchedRunUnits(
    records.map(batchedTreePeak).filter((p): p is number => p !== null),
  );
}
