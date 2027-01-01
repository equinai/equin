// The light run's declared weight, held to what light runs measure.
//
// A batched run's weight needs no check: it is derived from the same log
// (`../server/internal/worker-units.ts`). Host admission's `PER_UNIT_BYTES`
// used to be judged here too, as the batched run's mean per unit spent. With
// the units derived as the typical weight in quanta, rounded up, a ratio
// under one quantum is normal, so it would fail on a right value.

import { statHistory } from "@plugins/infra/plugins/file-sink/core";
import { HOLDER_PEAK_WINDOW_MS } from "@plugins/infra/plugins/host/plugins/host-admission/core";
import { formatBytes } from "@plugins/packages/plugins/proc-rusage/core";
import { wallNow } from "@plugins/packages/plugins/deadline/core";
import type {
  Check,
  CheckResult,
} from "@plugins/framework/plugins/tooling/core";
import { TYPE_CHECK_LIGHT_PEAK_BYTES } from "../core";
import {
  readWorkerMemory,
  WORKER_MEMORY_FILE as MEMORY_FILE,
  type WorkerMemoryLog,
  type WorkerMemoryRecord,
} from "../shared/worker-memory-log";

export type { WorkerMemoryRecord };

/**
 * A light run's peak, as `TYPE_CHECK_LIGHT_PEAK_BYTES` is defined: the worker
 * of a keyed run admitted through `type-check-light` (it runs no batches).
 * An escalated run's light attempt is not recorded on its own, so it is not here.
 */
export function lightTreePeak(r: WorkerMemoryRecord): number | null {
  if (r.admission !== "light" || (r.mode ?? "keyed") !== "keyed") return null;
  return r.workerBytes;
}

/** How far the declared peak may sit from the measured mean before it is stale. */
export const WEIGHT_TOLERANCE = 0.2;
/** Fewer runs than this in the window cannot judge a mean. */
export const MIN_SAMPLES = 5;

/** The verdict on the light run's declared peak, given the light runs' peaks. Pure. */
export function judgeLightWeight(
  peaks: readonly number[],
  peakBytes: number,
): CheckResult {
  if (peaks.length < MIN_SAMPLES) {
    return {
      ok: false,
      inconclusive: true,
      message: `only ${peaks.length} light type-check runs recorded in the last 14 days (${MEMORY_FILE}); ${MIN_SAMPLES} are needed to judge the weight.`,
    };
  }
  const sorted = [...peaks].sort((a, b) => a - b);
  const mean = sorted.reduce((s, p) => s + p, 0) / sorted.length;
  if (Math.abs(mean - peakBytes) <= WEIGHT_TOLERANCE * peakBytes)
    return { ok: true };
  const p50 = sorted[Math.floor(sorted.length / 2)]!;
  return {
    ok: false,
    message: `TYPE_CHECK_LIGHT_PEAK_BYTES is ${formatBytes(peakBytes)}, more than ${WEIGHT_TOLERANCE * 100} % from the measured mean — ${sorted.length} light type-check runs (the worker, no batches): mean ${formatBytes(mean)}, p50 ${formatBytes(p50)}, max ${formatBytes(sorted.at(-1)!)}.`,
    hint: "Re-derive it from these records (type-check core/worker-weight.ts) and say where it came from beside it; never move it by a guessed offset.",
  };
}

/** The verdict on the log as read: every line readable, and the light weight current. Pure. */
export function judgeLog({
  records,
  unreadable,
}: WorkerMemoryLog): CheckResult {
  const light = judgeLightWeight(
    records.map(lightTreePeak).filter((p): p is number => p !== null),
    TYPE_CHECK_LIGHT_PEAK_BYTES,
  );
  if (unreadable === 0) return light;
  // The spawner derives weights from this log and skips what it cannot
  // read; said here, or a writer bug would empty it in silence.
  return {
    ok: false,
    message: [
      `${unreadable} line(s) of the last 14 days in ${MEMORY_FILE} cannot be read as a worker memory record: batched type-check runs are weighed without them.`,
      ...(light.ok ? [] : [light.message]),
    ].join("\n"),
    hint: "Find what wrote them (shared/worker-memory-log.ts is the one writer): a torn append, or a record shape this checkout does not know.",
  };
}

export const workerWeightCheck: Check = {
  id: "type-check:worker-weight-measured",
  description:
    "The light type-check run's declared peak (TYPE_CHECK_LIGHT_PEAK_BYTES) agrees within 20 % with the last 14 days of measured footprints on this host, and every line of those days reads.",
  // About this machine's record of runs, not the tree: every checkout's runs
  // land in the one host log.
  scope: "host",
  async cacheSignature(): Promise<string> {
    const files = (await statHistory(MEMORY_FILE)).map(
      (f) => `${f.bornKey}:${f.bytes}`,
    );
    // The window slides with the day, so a verdict holds for that day only.
    const day = Math.floor(Date.now() / (24 * 3600 * 1000));
    return [
      ...files,
      `day:${day}`,
      `light:${TYPE_CHECK_LIGHT_PEAK_BYTES}`,
    ].join("\n");
  },
  run: async () => {
    return judgeLog(
      await readWorkerMemory(wallNow("lookback") - HOLDER_PEAK_WINDOW_MS),
    );
  },
};
