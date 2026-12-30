import { z } from "zod";
import { db } from "@plugins/database/server";
import { defineSupervisedJob } from "@plugins/infra/plugins/jobs/plugins/supervised-job/server";
import { defineWarmup } from "@plugins/infra/plugins/warmup/server";
import { defineLogSink } from "@plugins/primitives/plugins/log-channels/server";
import {
  countTokenSets,
  loadReadyIndexIdentity,
} from "@plugins/apps/plugins/chord/plugins/song-index/server";
import { createBuildAsker } from "./ask-build";
import { CATALOG_SHAPE, foldCatalog } from "./fold-catalog";
import {
  catalogCodeDigest,
  readCatalogStamp,
  writeStoredCatalog,
} from "./stored-catalog";

const catalogLog = defineLogSink({
  id: "chord-catalog",
  description:
    "Chord catalog builds: which song index each was built from, its row count and how long the read and the fold took.",
});

/**
 * Build the chord catalog from the whole loaded index and store it, in a
 * detached child: ~88k rows to decode and fold, which held main's event loop
 * for 2.2 s when the first read after every restart did it in the backend.
 *
 * `code` is the digest of the code the asker runs. A backend main has just left
 * still dispatches for ~20 s, from the previous checkout: such a child would
 * find its own catalog stored and call the request done. So a child whose code
 * is not the one asked for fails, and the attempts (~3, 7, 20, 55 s apart)
 * outlast that backend. They also cover a child killed or a database refusing.
 * `lock` is the whole request, so a run for the previous code or index never
 * swallows this one.
 */
export const buildCatalogJob = defineSupervisedJob({
  name: "chord.catalog.build",
  description:
    "Sorts every chord of the loaded song index into the chord trainer's tracks and sections, so the app opens without counting them again.",
  input: z.object({ indexKey: z.string(), code: z.string() }),
  channel: catalogLog,
  activity: { title: "Build the chord catalog", doing: "Building" },
  acrossSwitch: {
    finish:
      "it stamps the catalog with the code that built it, so a backend running other code sees the difference and asks for its own",
  },
  lock: ({ indexKey, code }) => `${indexKey}/${code}`,
  runAttempts: 5,
  async run({ indexKey, code }, { log, exec }) {
    const codeDigest = await catalogCodeDigest();
    if (codeDigest !== code) {
      throw new Error(
        `started from another checkout: asked for the catalog of code ${code}, this child runs ${codeDigest}`,
      );
    }
    const stamp = await readCatalogStamp(db, indexKey);
    if (stamp?.codeDigest === code) {
      log(`already built for ${indexKey}`);
      return;
    }
    const started = performance.now();
    const sets = await countTokenSets(exec, { shape: CATALOG_SHAPE });
    const read = performance.now();
    const catalog = foldCatalog(sets);
    const folded = performance.now();
    // Asked after the count: the identity is unique per load, so finding the
    // one the request was made for proves no load emptied the rows since. The
    // first read of what another load brings asks for its catalog.
    const loaded = await loadReadyIndexIdentity();
    if (loaded !== indexKey) {
      log(
        `not stored: ${indexKey} was asked for, ${loaded ?? "no index"} is loaded`,
      );
      return;
    }
    await writeStoredCatalog(db, { indexKey, codeDigest }, catalog);
    log(
      `built for ${indexKey}: ${sets.length} chord sets read in ${Math.round(read - started)} ms, folded in ${Math.round(folded - read)} ms`,
    );
  },
});

const ask = createBuildAsker({
  enqueue: (request) => buildCatalogJob.enqueue(request),
  now: () => performance.now(),
});

/** Ask for the catalog of the loaded index, folded by this backend's code (`createBuildAsker`: not twice at once). */
export async function requestCatalogBuild(indexKey: string): Promise<void> {
  await ask({ indexKey, code: await catalogCodeDigest() });
}

/**
 * Asks ahead of the first read, once per boot, when the sorting rules changed
 * (or nothing is stored): two one-row reads otherwise. An optimization — a read
 * that finds no current catalog asks by itself (`catalog.ts`).
 */
export const checkCatalogWarmup = defineWarmup({
  name: "chord.catalog.check",
  description:
    "Asks for the chord catalog to be built again when the rules that sort chords changed since it was stored.",
  scope: "worktree",
  run: async () => {
    const indexKey = await loadReadyIndexIdentity();
    if (indexKey === null) return;
    const stamp = await readCatalogStamp(db, indexKey);
    if (stamp?.codeDigest === (await catalogCodeDigest())) return;
    await requestCatalogBuild(indexKey);
  },
});
