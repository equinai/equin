import { rm } from "node:fs/promises";
import { z } from "zod";
import { readyNow } from "@plugins/infra/plugins/deps/deps";
import { defineJob } from "@plugins/infra/plugins/jobs/server";
import { exists } from "@plugins/packages/plugins/timed-fs/core";
import { wallNow } from "@plugins/packages/plugins/deadline/core";
import { Log } from "@plugins/primitives/plugins/log-channels/server";
import { OFFICE_EXTENSIONS } from "../../core";
import { libreoffice, libreofficePaths } from "../../deps";
import { officePdfCacheDir } from "../../data-dirs";
import {
  cacheDir,
  cachePath,
  removeSources,
  workDirPath,
  writeFailure,
} from "./cache";
import { pdfName, sourceName } from "./cache-state";
import { convertToPdf } from "./convert";
import { officePdfServed } from "./state";
import { sweepOfficePdfs } from "./sweep";

const log = Log.channel("file-viewer-office");

/**
 * Convert one waiting source (`<key>.src.<ext>`) to `<key>.pdf`.
 *
 * `dedup` by key, so a second upload of the same deck folds onto the pending
 * run. `serial`: one LibreOffice at a time per backend — a conversion takes a
 * core or more for seconds, and a mail thread can open several decks at once;
 * waiting in the queue's backlog is free, a second LibreOffice is not. (Per
 * backend, not per host — the limit thumbnails documents too.)
 *
 * Every verdict on the file (`timeout`, `unconvertible`) is a recorded state,
 * a successful run. Anything else — a host that cannot confine, a disk error,
 * an abort — fails the run loudly, after the source is removed so the state
 * is not left `converting`. The source is removed whatever happens; a run
 * killed with its process (a restart) leaves it, and the job's row re-runs it.
 */
export const convertOfficePdfJob = defineJob({
  name: "file-viewer-office.convert-pdf",
  description:
    "Converts an office file (a presentation) to PDF with LibreOffice, confined, for the file viewer's Slides preview.",
  hold: "minutes",
  inProcess:
    "A conversion lost to a restart re-runs from its row (the source stays in the cache until a run ends), and it is too short to pay a detached child's boot.",
  input: z.object({
    key: z.string().regex(/^[0-9a-f]{64}$/),
    ext: z.enum(OFFICE_EXTENSIONS),
  }),
  event: z.never(),
  dedup: { key: (input) => input.key },
  serial: true,
  // A normal conversion is 5–30 s; only past a minute is it worth a report.
  slowThresholdMs: 60_000,
  run: async ({ input, ctx }) => {
    const { key, ext } = input;
    const source = cachePath(sourceName(key, ext));
    const target = cachePath(pdfName(key));
    let workDir: string | null = null;
    try {
      // Converted already (another backend shares this cache), or the
      // source was taken by an earlier run of the same key: moot.
      if (await exists(target)) return;
      if (!(await exists(source))) return;
      const dep = await readyNow(libreoffice);
      // Removed since the upload: the state reads `needs-setup` again.
      if (dep.kind !== "ready") return;
      await cacheDir();
      workDir = workDirPath(key);
      const started = wallNow("human-time");
      const result = await convertToPdf({
        ...libreofficePaths(dep.ready),
        source,
        ext,
        workDir,
        target,
        signal: ctx.signal,
      });
      if (result.kind === "failed")
        await writeFailure(key, {
          kind: result.failure,
          message: result.message,
          identity: dep.ready.identity,
        });
      log.publish(
        `${key.slice(0, 12)}.${ext}: ${result.kind === "converted" ? "converted" : `failed (${result.failure})`} in ${wallNow("human-time") - started} ms (LibreOffice ran ${Math.round(result.ranMs)} ms, cpu ${result.cpuMs ?? "?"} ms)`,
      );
    } catch (err) {
      // Not a verdict on the file, and the run fails loudly (rethrown). An
      // abort (a restart, a cancel) records nothing: the row re-runs. Anything
      // else is recorded so the page that sent the deck says what happened
      // and offers Retry, rather than reading `missing` and waiting for ever.
      if (!ctx.signal.aborted) {
        const dep = await readyNow(libreoffice);
        if (dep.kind === "ready")
          await writeFailure(key, {
            kind: "error",
            message: err instanceof Error ? err.message : String(err),
            identity: dep.ready.identity,
          });
      }
      throw err;
    } finally {
      await removeSources(key);
      if (workDir !== null) await rm(workDir, { recursive: true, force: true });
      officePdfServed.notify({ key });
    }
  },
  // The run ended for good some other way (its worker died on its last
  // attempt): what it left must not read `converting`.
  onDead: async ({ input }) => {
    await removeSources(input.key);
    officePdfServed.notify({ key: input.key });
  },
});

/**
 * Daily: bound the converted-PDF cache — 30 days unused, then 1 GB, least
 * recently used first. The cache is host-wide; one sweeper is enough
 * (main-only, by its schedule).
 */
export const sweepOfficePdfsJob = defineJob({
  name: "file-viewer-office.sweep",
  description:
    "Deletes converted slide PDFs unused for 30 days, then the oldest past 1 GB, so the cache stays small.",
  hold: "seconds",
  input: z.object({}),
  event: z.never(),
  dedup: "singleton",
  schedule: { cron: "10 6 * * *" }, // daily at 06:10 UTC
  async run() {
    const r = await sweepOfficePdfs({
      dir: officePdfCacheDir.path,
      nowMs: wallNow("retention"),
    });
    const mb = (bytes: number) => (bytes / 1e6).toFixed(1);
    log.publish(
      `office PDF sweep: removed ${r.removed} (${mb(r.removedBytes)} MB), kept ${mb(r.keptBytes)} MB`,
    );
  },
});
