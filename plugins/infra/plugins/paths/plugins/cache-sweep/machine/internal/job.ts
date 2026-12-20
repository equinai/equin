import { z } from "zod";
import { defineJob } from "@plugins/infra/plugins/jobs/server";
import { loadDeclaredDataDirs } from "@plugins/infra/plugins/paths/server";
import { wallNow } from "@plugins/packages/plugins/deadline/core";
import { Log } from "@plugins/primitives/plugins/log-channels/server";
import { sweepCacheDir } from "./sweep";

const log = Log.channel("cache-sweep");

const mb = (bytes: number) => (bytes / 1e6).toFixed(1);

/**
 * Daily: sweep every cache dir that declares a `sweep`. The dirs are
 * host-wide, so one sweeper is enough: main-only (`perWorktree` unset).
 * Every dir is swept even when one fails; the run then fails naming each.
 */
export const cacheSweepJob = defineJob({
  name: "paths.cache-sweep",
  description:
    "Keeps every cache folder that declares a sweep within its bound: removes files unused past its age, then the oldest past its size cap, and what dead writes left.",
  hold: "seconds",
  // Cron payloads are built from `input.parse({})`, so this must parse `{}`.
  input: z.object({}),
  event: z.never(),
  dedup: "singleton",
  schedule: { cron: "50 5 * * *" }, // daily at 05:50 UTC
  async run() {
    const dirs = await loadDeclaredDataDirs({ strict: true });
    const failures: Error[] = [];
    for (const dir of dirs) {
      const sweep = dir.spec.sweep;
      if (sweep === undefined) continue;
      const ref = `${dir.spec.kind}/${dir.spec.name}`;
      try {
        const r = await sweepCacheDir(dir.path, sweep, wallNow("retention"));
        log.publish(
          `${ref}: removed ${r.removed} (${mb(r.removedBytes)} MB), kept ${mb(r.keptBytes)} MB`,
        );
      } catch (err) {
        failures.push(
          new Error(
            `${ref}: ${err instanceof Error ? err.message : String(err)}`,
            {
              cause: err,
            },
          ),
        );
      }
    }
    if (failures.length > 0)
      throw new AggregateError(
        failures,
        `cache sweep failed for ${failures.length} dir(s): ${failures.map((f) => f.message).join("; ")}`,
      );
  },
});
